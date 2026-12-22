// Makes the copy of a heavy game that goes online smaller; the project's own files stay as they are. Most of a heavy
// game's weight is the PNG and JPEG textures inside its .glb models, then its large pictures. Both are drawn again as
// WebP in the headless browser playtests use, so no image library is needed (docs/decisions.md, "Published games go
// straight to R2"). Left alone: pictures with transparency (the canvas loses the colour under it, which shows as dark
// edges), grey ones (often heights or masks, read as data), and models when the game's loader may not read WebP.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { readGlb, writeGlb, type Glb } from "../character/glb.ts";
import { launchBrowser } from "../preview/browser.ts";
import type { PackFile } from "./pack.ts";

/** A game lighter than this goes online as it is. */
const HEAVY_BYTES = 20 * 1024 * 1024;
const MIN_PICTURE_BYTES = 512 * 1024;
const MIN_TEXTURE_BYTES = 64 * 1024;
/** A model's texture wider or taller than this is drawn at this. Pictures keep their size: a sheet's frames count on it. */
const MAX_TEXTURE = 2048;
const WEBP = "EXT_texture_webp";

/** The option that turns this off, on sharing and on exporting. */
export const ORIGINAL_HELP = "Keep pictures and model textures as they are. Otherwise a game over 20 MB goes with lighter copies of them (WebP, textures up to 2048 pixels); the project's files never change";

type Encode = (bytes: Uint8Array, type: string, max?: number) => Promise<Buffer | undefined>;
interface Image {
  bufferView?: number;
  mimeType?: string;
}
interface Texture {
  source?: number;
  extensions?: Record<string, unknown>;
}

/** The files of a heavy game that can be smaller, by path, with what they become. */
export async function shrinkGame(folder: string, files: PackFile[], options: { signal?: AbortSignal; progress?: (message: string) => void } = {}): Promise<Record<string, Buffer>> {
  const smaller: Record<string, Buffer> = {};
  if (files.reduce((total, file) => total + file.bytes, 0) <= HEAVY_BYTES) return smaller;
  const read = (file: PackFile) => readFile(path.join(folder, ...file.path.split("/")));
  const models = files.filter((file) => /\.glb$/i.test(file.path) && file.bytes >= MIN_TEXTURE_BYTES);
  const pictures = files.filter((file) => /\.(png|jpe?g)$/i.test(file.path) && file.bytes >= MIN_PICTURE_BYTES);
  const work = [...(models.length && (await readsWebp(files, read)) ? models : []), ...pictures];
  if (!work.length) return smaller;
  const browser = await launchBrowser().catch(() => undefined);
  if (!browser) return smaller;
  const close = () => void browser.close().catch(() => {});
  options.signal?.addEventListener("abort", close, { once: true });
  try {
    const page = await browser.newPage();
    const encode: Encode = async (bytes, type, max = 0) => {
      const args = JSON.stringify({ url: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`, max });
      // Runs in the page (the engine has no DOM types), so it's given as text. Colours stay as the file has them.
      const encoded = (await page.evaluate(`(async ({ url, max }) => {
        const blob = await (await fetch(url)).blob();
        const full = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
        const scale = max ? Math.min(1, max / Math.max(full.width, full.height)) : 1;
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(full.width * scale)), Math.max(1, Math.round(full.height * scale)));
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.imageSmoothingQuality = "high";
        context.drawImage(full, 0, 0, canvas.width, canvas.height);
        full.close();
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let coloured = !!max;
        for (let at = 0; at < data.length; at += 4) {
          if (data[at + 3] !== 255) return undefined;
          if (!coloured && (data[at] !== data[at + 1] || data[at] !== data[at + 2])) coloured = true;
        }
        if (!coloured) return undefined;
        const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.88 });
        if (webp.type !== "image/webp") return undefined;
        const reader = new FileReader();
        await new Promise((done, failed) => { reader.onload = done; reader.onerror = failed; reader.readAsDataURL(webp); });
        return reader.result.slice(reader.result.indexOf(",") + 1);
      })(${args})`)) as string | undefined;
      const webp = encoded ? Buffer.from(encoded, "base64") : undefined;
      return webp && webp.length < bytes.byteLength * 0.8 ? webp : undefined;
    };
    for (const [index, file] of work.entries()) {
      options.signal?.throwIfAborted();
      options.progress?.(`Making pictures and textures smaller (${index + 1} of ${work.length})`);
      const bytes = await read(file);
      // One that can't be read or drawn goes as it is.
      const made = await (/\.glb$/i.test(file.path) ? shrinkModel(bytes, file.path, encode) : encode(bytes, /png$/i.test(file.path) ? "image/png" : "image/jpeg")).catch(() => undefined);
      if (made && made.length < bytes.length) smaller[file.path] = made;
    }
    return smaller;
  } finally {
    options.signal?.removeEventListener("abort", close);
    close();
  }
}

/** Whether the game's model loader reads WebP textures: three.js's (named here, or loaded from elsewhere) or one that names the extension. */
async function readsWebp(files: PackFile[], read: (file: PackFile) => Promise<Buffer>): Promise<boolean> {
  for (const file of files) if (/\.(m?js|html?)$/i.test(file.path) && /GLTFLoader|EXT_texture_webp/.test((await read(file)).toString("latin1"))) return true;
  return false;
}

/** A model with its textures as WebP; undefined when none gets smaller. */
export async function shrinkModel(bytes: Uint8Array, name: string, encode: Encode): Promise<Buffer | undefined> {
  const { json, bin } = readGlb(bytes, name);
  const views = json.bufferViews ?? [];
  const images = (json.images as Image[] | undefined) ?? [];
  const textures = (json.textures as Texture[] | undefined) ?? [];
  const parts = views.map((view) => bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
  const changed = new Set<number>();
  for (const [index, image] of images.entries()) {
    const at = image.bufferView;
    if (at === undefined || (image.mimeType !== "image/png" && image.mimeType !== "image/jpeg") || parts[at]!.byteLength < MIN_TEXTURE_BYTES) continue;
    // Data two images share, or a texture that has another format too, stays.
    if (images.some((other, each) => each !== index && other.bufferView === at) || textures.some((texture) => texture.source === index && texture.extensions)) continue;
    const webp = await encode(parts[at]!, image.mimeType, MAX_TEXTURE);
    if (!webp) continue;
    parts[at] = webp;
    image.mimeType = "image/webp";
    changed.add(index);
  }
  if (!changed.size) return undefined;
  for (const texture of textures) {
    if (texture.source === undefined || !changed.has(texture.source)) continue;
    texture.extensions = { [WEBP]: { source: texture.source } };
    delete texture.source;
  }
  for (const key of ["extensionsUsed", "extensionsRequired"]) json[key] = [...new Set([...((json[key] as string[] | undefined) ?? []), WEBP])];
  // The binary chunk again, each view where it now fits, on 8 bytes as any accessor may ask.
  let length = 0;
  const starts = parts.map((part) => {
    const start = length;
    length = Math.ceil((start + part.byteLength) / 8) * 8;
    return start;
  });
  const packed = new Uint8Array(length);
  parts.forEach((part, index) => {
    packed.set(part, starts[index]);
    views[index]!.byteOffset = starts[index]!;
    views[index]!.byteLength = part.byteLength;
  });
  return Buffer.from(writeGlb({ json, bin: packed } satisfies Glb));
}
