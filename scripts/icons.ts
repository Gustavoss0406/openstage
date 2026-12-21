// `node scripts/icons.ts`: renders the desktop's icons from apps/desktop/icons/icon.svg (the app icon, its blue-tile
// variant and the Windows .ico files) and apps/web/src/brand/mark.svg (the macOS tray's template image), with the
// browser the engine already uses for previews. Run it after changing either drawing, and commit what it writes.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { launchBrowser } from "../packages/engine/src/index.ts";

const root = path.resolve(import.meta.dirname, "..");
const icons = path.join(root, "apps/desktop/icons");
const icon = readFileSync(path.join(icons, "icon.svg"), "utf8");
// The Azure tile: the symbol turns Stone first, then the Graphite tile turns Azure.
const blue = icon.replace('fill="#5B8CFF"', 'fill="#EDE9E4"').replace('fill="#0B0E14"', 'fill="#5B8CFF"');
// The tray image is a template: macOS keeps only its alpha, so the mark goes black on transparent.
const tray = readFileSync(path.join(root, "apps/web/src/brand/mark.svg"), "utf8").replaceAll("#FFFFFF", "#000000");

const browser = await launchBrowser();
const page = await browser.newPage();
/** `svg` drawn at `size` square pixels, on a transparent background. */
const render = async (svg: string, size: number): Promise<Buffer> => {
  await page.setViewportSize({ width: size, height: size });
  const sized = svg.replace(/<svg width="[^"]*" height="[^"]*"/, `<svg width="${size}" height="${size}"`);
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${sized}`);
  return page.screenshot({ omitBackground: true, type: "png" });
};
/** A Windows icon holding one PNG per size, as Vista and later read them. */
const ico = async (svg: string, sizes: number[]): Promise<Buffer> => {
  const images: Buffer[] = [];
  for (const size of sizes) images.push(await render(svg, size));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  images.forEach((image, index) => {
    const size = sizes[index] ?? 0;
    const entry = 6 + 16 * index;
    head.writeUInt8(size >= 256 ? 0 : size, entry);
    head.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(image.length, entry + 8);
    head.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([head, ...images]);
};

try {
  writeFileSync(path.join(icons, "icon.png"), await render(icon, 1024));
  writeFileSync(path.join(icons, "icon-blue.png"), await render(blue, 1024));
  writeFileSync(path.join(icons, "icon.ico"), await ico(icon, [16, 32, 48, 256]));
  writeFileSync(path.join(icons, "setup.ico"), await ico(icon, [16, 20, 24, 32, 40, 48, 64, 256]));
  writeFileSync(path.join(icons, "tray.png"), await render(tray, 36));
} finally {
  await browser.close();
}
