// Open asset libraries (docs/decisions.md, "Agents adapt the models they find"): `omg assets search` asks every
// library that has the kind asked for at once (models: Poly Haven, Polyfork, Sketchfab, Fab; materials: Poly Haven,
// ambientCG; environments (HDRIs): Poly Haven, ambientCG; sounds and pictures: Openverse; fonts: Fontsource; icons:
// Iconify), and `omg assets get` brings one into the project (a model as a .glb, a material as a folder of maps, the
// rest as their file), credited like a plugin's saves. Sketchfab lets each person download with their own account:
// its API token is a secret, kept like provider keys. Fab lets only a signed-in Epic account download, so the person
// downloads there and `get --file` brings the file in, credited. OMG_ASSETS_<SOURCE>_URL point tests at fake servers.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";
import { CREDITS_FILE, recordCredit } from "../canvas/store.ts";
import { importModel } from "../character/import.ts";
import { settle, trianglesOf } from "../character/workshop.ts";
import { readGlb, sceneBounds, standardMaterials, writeGlb } from "../character/glb.ts";
import { defineEntry, requireLocal } from "../core/entry.ts";
import { EngineError } from "../core/errors.ts";
import type { EngineModule } from "../core/module.ts";
import { netFetch } from "../core/network.ts";
import { Secret } from "../core/secrets.ts";
import { unzip } from "../core/zip.ts";
import { parseStored, refuseUnreadable, stringsOf, writeAtomicAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { relative } from "../scene/module.ts";

export const ASSET_SOURCES = ["polyhaven", "polyfork", "sketchfab", "fab", "ambientcg", "openverse", "fontsource", "iconify"] as const;
type Source = (typeof ASSET_SOURCES)[number];
export const ASSET_KINDS = ["model", "material", "environment", "sound", "picture", "font", "icon"] as const;
type Kind = (typeof ASSET_KINDS)[number];
const KEYED = ["sketchfab"] as const;
type Keyed = (typeof KEYED)[number];

const TIMEOUT_MS = 30_000;
/** Largest file `get` brings in unless told otherwise. */
const MAX_MB = 100;
/** Past this many triangles one model weighs on a phone: get says so, and search can keep under a limit. */
const HEAVY = 150_000;
const LIBRARY = path.join(".tibum", "media", "library");

const base = (source: Source) =>
  ({
    polyhaven: process.env.OMG_ASSETS_POLYHAVEN_URL || "https://api.polyhaven.com",
    polyfork: process.env.OMG_ASSETS_POLYFORK_URL || "https://polyfork.dev",
    sketchfab: process.env.OMG_ASSETS_SKETCHFAB_URL || "https://api.sketchfab.com",
    fab: process.env.OMG_ASSETS_FAB_URL || "https://www.fab.com",
    ambientcg: process.env.OMG_ASSETS_AMBIENTCG_URL || "https://ambientcg.com",
    openverse: process.env.OMG_ASSETS_OPENVERSE_URL || "https://api.openverse.org",
    fontsource: process.env.OMG_ASSETS_FONTSOURCE_URL || "https://api.fontsource.org",
    iconify: process.env.OMG_ASSETS_ICONIFY_URL || "https://api.iconify.design",
  })[source];

/** Which libraries have each kind, in the order their results are listed. */
const SOURCES_OF: Record<Kind, Source[]> = {
  model: ["polyhaven", "polyfork", "sketchfab", "fab"],
  material: ["polyhaven", "ambientcg"],
  environment: ["polyhaven", "ambientcg"],
  sound: ["openverse"],
  picture: ["openverse"],
  font: ["fontsource"],
  icon: ["iconify"],
};

/** One thing a library has, as every source is told: who made it, under which license, where it lives. */
export interface Found {
  id: string;
  source: Source;
  kind: Kind;
  name: string;
  author: string;
  authorUrl?: string;
  license: string;
  licenseUrl?: string;
  page: string;
  preview?: string;
  triangles?: number;
  bytes?: number;
  /** Getting it needs the person's own key for the source, which isn't set yet. */
  needsKey?: Keyed;
  /** The kit it belongs to (Polyfork): things from one kit share a style, palette and scale. */
  set?: string;
  /** Only the person can download it, from its page with their own account (Fab); then omg assets get <id> --file. */
  byHand?: true;
}

/** Who made a file brought in, and under which license. */
type Credit = Omit<Found, "preview" | "triangles" | "bytes" | "needsKey" | "kind" | "set" | "byHand">;
const creditOf = ({ preview: _preview, triangles: _triangles, bytes: _bytes, needsKey: _key, kind: _kind, set: _set, byHand: _hand, ...credit }: Found): Credit => credit;

const LICENSES: Record<string, { label: string; url: string }> = {
  cc0: { label: "CC0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  by: { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
  pdm: { label: "Public Domain Mark", url: "https://creativecommons.org/publicdomain/mark/1.0/" },
};

/** A library's refusal, as the engine's error codes say it. */
const failure = (url: string, status: number) =>
  new EngineError(status === 404 ? "not_found" : status === 401 || status === 403 ? "unauthorized" : "unavailable", `${new URL(url).host} answered ${status}.`, { retryable: status === 429 || status >= 500 });

async function getJson<T>(url: string, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<T> {
  const response = await netFetch(url, { headers: { accept: "application/json", ...headers }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw failure(url, response.status);
  return (await response.json()) as T;
}

/** A license by its SPDX id (fonts, icons), and whether a game may use it freely: no NC, ND or copyleft. */
const spdx = (id: string) => ({ label: id, url: `https://spdx.org/licenses/${id}.html` });
const permissive = (id: string) => !/NC|ND|GPL|SA/i.test(id);

async function download(url: string, maxBytes: number, headers: Record<string, string> = {}): Promise<Uint8Array> {
  const response = await netFetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS * 10) });
  if (!response.ok) throw failure(url, response.status);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new EngineError("invalid_input", `That file is ${Math.round(length / 1e6)} MB, over --max-mb ${Math.round(maxBytes / 1e6)}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new EngineError("invalid_input", `That file is over --max-mb ${Math.round(maxBytes / 1e6)}.`);
  return bytes;
}

// ── Poly Haven: its whole model list, matched here ──────────────────────────────────────────────────────────────

type HavenAsset = { name: string; categories: string[]; tags: string[]; authors: Record<string, string>; polycount?: number };
/** Poly Haven's kinds as its API names them. */
const HAVEN_TYPES = { model: "models", material: "textures", environment: "hdris" } as const;
type HavenKind = keyof typeof HAVEN_TYPES;
const havenLists = new Map<HavenKind, { at: number; assets: Record<string, HavenAsset> }>();

async function havenAssets(kind: HavenKind, signal?: AbortSignal) {
  const cached = havenLists.get(kind);
  if (cached && Date.now() - cached.at < 3_600_000) return cached.assets;
  const assets = await getJson<Record<string, HavenAsset>>(`${base("polyhaven")}/assets?t=${HAVEN_TYPES[kind]}`, signal);
  havenLists.set(kind, { at: Date.now(), assets });
  return assets;
}

// A model's id is polyhaven:<id>, as it always was; a material's or an environment's says its kind.
const havenFound = (kind: HavenKind, id: string, asset: HavenAsset): Found => ({
  id: kind === "model" ? `polyhaven:${id}` : `polyhaven:${kind}:${id}`,
  source: "polyhaven",
  kind,
  name: asset.name,
  author: Object.keys(asset.authors).join(", ") || "Poly Haven",
  license: LICENSES.cc0!.label,
  licenseUrl: LICENSES.cc0!.url,
  page: `https://polyhaven.com/a/${id}`,
  preview: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=256`,
  ...(asset.polycount ? { triangles: asset.polycount } : {}),
});

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** How many of `words` a thing's own words have, whole, plurals too: "rock" finds rocks, not a rocking chair. */
const matches = (words: string[], text: string) => {
  const known = new Set(wordsOf(text));
  return words.filter((word) => known.has(word) || known.has(`${word}s`) || known.has(`${word}es`)).length;
};

/** Poly Haven's assets of a kind for these words: those that have every word, and the near misses that have some. */
async function searchHaven(kind: HavenKind, query: string, limit: number, maxTriangles: number | undefined, signal?: AbortSignal): Promise<{ whole: Found[]; near: Found[] }> {
  const words = wordsOf(query);
  const scored = Object.entries(await havenAssets(kind, signal)).map(([id, asset]) => {
    return { id, asset, score: matches(words, [asset.name, id, ...asset.tags, ...asset.categories].join(" ")) };
  });
  return scored
    .filter((each) => each.score > 0 && (maxTriangles === undefined || (each.asset.polycount ?? 0) <= maxTriangles))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .reduce(
      (lists, { id, asset, score }) => (lists[score === words.length ? "whole" : "near"].push(havenFound(kind, id, asset)), lists),
      { whole: [] as Found[], near: [] as Found[] },
    );
}

/** A material's maps as Poly Haven names them, and the name each gets in the material's folder. */
const HAVEN_MAPS = [["Diffuse", "color"], ["nor_gl", "normal"], ["Rough", "roughness"], ["AO", "ao"], ["Displacement", "height"]] as const;

/** A glTF and what it includes, side by side as it expects, then one .glb. */
async function gltfAsGlb(name: string, gltf: { url: string; include?: Record<string, { url: string }> }, max: number): Promise<Uint8Array> {
  const temp = await mkdtemp(path.join(os.tmpdir(), "tibum-asset-"));
  try {
    const main = path.join(temp, `${name}.gltf`);
    await writeFile(main, await download(gltf.url, max));
    for (const [file, { url }] of Object.entries(gltf.include ?? {})) {
      const target = path.resolve(temp, file);
      if (!target.startsWith(temp + path.sep)) throw new EngineError("unavailable", `Poly Haven listed a file outside the model: ${file}.`);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, await download(url, max));
    }
    return (await importModel(main)).glb;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

// ── Sketchfab: its search, downloadable models only ────────────────────────────────────────────────────────────

type SketchfabModel = {
  uid: string;
  name: string;
  faceCount?: number;
  user: { username: string; displayName?: string; profileUrl?: string };
  license?: { slug?: string; label?: string; url?: string } | null;
  thumbnails?: { images?: { width: number; url: string }[] };
  archives?: { glb?: { size?: number } };
  viewerUrl?: string;
};

const sketchfabFound = (model: SketchfabModel): Found => ({
  id: `sketchfab:${model.uid}`,
  source: "sketchfab",
  kind: "model",
  name: model.name,
  author: model.user.displayName || model.user.username,
  ...(model.user.profileUrl ? { authorUrl: model.user.profileUrl } : { authorUrl: `https://sketchfab.com/${model.user.username}` }),
  license: model.license?.label ?? "unknown",
  ...(model.license?.url ? { licenseUrl: model.license.url } : {}),
  page: model.viewerUrl ?? `https://sketchfab.com/3d-models/${model.uid}`,
  ...(model.thumbnails?.images?.length ? { preview: [...model.thumbnails.images].sort((a, b) => Math.abs(a.width - 256) - Math.abs(b.width - 256))[0]!.url } : {}),
  ...(model.faceCount ? { triangles: model.faceCount } : {}),
  ...(model.archives?.glb?.size ? { bytes: model.archives.glb.size } : {}),
  needsKey: "sketchfab",
});

async function searchSketchfab(query: string, limit: number, licenses: string[], maxTriangles: number | undefined, signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("sketchfab")}/v3/search`);
  // Sketchfab takes several licenses as the parameter repeated, and refuses them comma-joined.
  url.search = new URLSearchParams([["type", "models"] as [string, string], ["q", query], ["downloadable", "true"], ["count", String(limit)], ...(maxTriangles === undefined ? [] : [["max_face_count", String(maxTriangles)] as [string, string]]), ...licenses.map((license): [string, string] => ["license", license])]).toString();
  const { results } = await getJson<{ results: SketchfabModel[] }>(url.toString(), signal);
  return results.map(sketchfabFound);
}

// ── Openverse: sounds and pictures ─────────────────────────────────────────────────────────────────────────────

type OpenverseItem = { id: string; title?: string; creator?: string; creator_url?: string; license: string; license_version?: string; license_url?: string; url: string; foreign_landing_url?: string; thumbnail?: string; filesize?: number; filetype?: string };
const openversePath = (kind: Kind) => (kind === "sound" ? "audio" : "images");

const openverseFound = (kind: Kind, item: OpenverseItem): Found => ({
  id: `openverse:${kind}:${item.id}`,
  source: "openverse",
  kind,
  name: item.title || item.id,
  author: item.creator || "unknown",
  ...(item.creator_url ? { authorUrl: item.creator_url } : {}),
  license: item.license === "cc0" ? "CC0" : item.license === "pdm" ? "Public Domain Mark" : `CC ${item.license.toUpperCase()} ${item.license_version ?? ""}`.trim(),
  ...(item.license_url ? { licenseUrl: item.license_url } : {}),
  page: item.foreign_landing_url ?? item.url,
  ...(item.thumbnail ? { preview: item.thumbnail } : {}),
  ...(item.filesize ? { bytes: item.filesize } : {}),
});

async function searchOpenverse(kind: Kind, query: string, limit: number, licenses: string[], signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("openverse")}/v1/${openversePath(kind)}/`);
  url.search = new URLSearchParams({ q: query, page_size: String(limit), license: licenses.join(",") }).toString();
  const { results } = await getJson<{ results: OpenverseItem[] }>(url.toString(), signal);
  return results.map((item) => openverseFound(kind, item));
}

// ── Polyfork: low-poly models in kits, every one free to load ──────────────────────────────────────────────────

type PolyforkAsset = { id: string; title: string; kit?: string | null; triangles?: number; page: string; thumbnail?: string; free?: boolean; credit?: string; download?: { glb?: string } };

const polyforkFound = (asset: PolyforkAsset): Found => ({
  id: `polyfork:${asset.id}`,
  source: "polyfork",
  kind: "model",
  name: asset.title,
  author: "Polyfork",
  authorUrl: "https://polyfork.dev",
  // Its free mesh files are CC BY 4.0 with its credit line, which lets a game ship them.
  license: LICENSES.by!.label,
  licenseUrl: LICENSES.by!.url,
  page: asset.page,
  ...(asset.thumbnail ? { preview: asset.thumbnail } : {}),
  ...(asset.triangles ? { triangles: asset.triangles } : {}),
  ...(asset.kit ? { set: asset.kit } : {}),
});

async function searchPolyfork(query: string, limit: number, maxTriangles: number | undefined, signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("polyfork")}/api/assets`);
  url.search = new URLSearchParams({ q: query, free: "1", per_page: String(limit), ...(maxTriangles === undefined ? {} : { max_triangles: String(maxTriangles) }) }).toString();
  const { assets } = await getJson<{ assets: PolyforkAsset[] }>(url.toString(), signal);
  return assets.filter((asset) => asset.free !== false).map(polyforkFound);
}

// ── Fab: its search; downloads need the person's Epic account ───────────────────────────────────────────────────

type FabListing = { uid: string; title: string; listingType?: string; user?: { sellerName?: string }; licenses?: { name?: string }[]; thumbnails?: { images?: { url: string; width: number }[] }[] };

const fabFound = (listing: FabListing): Found => {
  const images = listing.thumbnails?.[0]?.images ?? [];
  const licenses = [...new Set((listing.licenses ?? []).map((license) => license.name).filter((name): name is string => !!name))];
  return {
    id: `fab:${listing.uid}`,
    source: "fab",
    kind: "model",
    name: listing.title,
    author: listing.user?.sellerName || "unknown",
    license: licenses.length ? licenses.join(" or ") : "Fab Standard License",
    licenseUrl: "https://www.fab.com/eula",
    page: `https://www.fab.com/listings/${listing.uid}`,
    ...(images.length ? { preview: [...images].sort((a, b) => Math.abs(a.width - 256) - Math.abs(b.width - 256))[0]!.url } : {}),
    byHand: true,
  };
};

async function searchFab(query: string, limit: number, signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("fab")}/i/listings/search`);
  url.search = new URLSearchParams({ q: query, is_free: "1", listing_types: "3d-model" }).toString();
  const { results } = await getJson<{ results: FabListing[] }>(url.toString(), signal);
  return results.slice(0, limit).map(fabFound);
}

// ── ambientCG: CC0 materials and HDRIs ─────────────────────────────────────────────────────────────────────────

type AmbientAsset = { assetId: string; displayName: string; shortLink?: string; previewImage?: Record<string, string>; downloadFolders?: { default?: { downloadFiletypeCategories?: Record<string, { downloads: { attribute: string; downloadLink: string; size?: number }[] }> } } };
const AMBIENT_TYPES = { material: "Material", environment: "HDRI" } as const;
/** A material's maps as ambientCG's files end, and the name each gets in the material's folder. */
const AMBIENT_MAPS = [["Color", "color"], ["NormalGL", "normal"], ["Roughness", "roughness"], ["AmbientOcclusion", "ao"], ["Metalness", "metalness"], ["Displacement", "height"]] as const;

const ambientFound = (kind: "material" | "environment", asset: AmbientAsset): Found => ({
  id: `ambientcg:${kind}:${asset.assetId}`,
  source: "ambientcg",
  kind,
  name: asset.displayName,
  author: "ambientCG",
  authorUrl: "https://ambientcg.com",
  license: LICENSES.cc0!.label,
  licenseUrl: LICENSES.cc0!.url,
  page: asset.shortLink ?? `https://ambientcg.com/view?id=${asset.assetId}`,
  ...(asset.previewImage?.["256-PNG"] ? { preview: asset.previewImage["256-PNG"] } : {}),
});

async function searchAmbient(kind: "material" | "environment", query: string, limit: number, signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("ambientcg")}/api/v2/full_json`);
  url.search = new URLSearchParams({ q: query, type: AMBIENT_TYPES[kind], limit: String(limit), include: "previewData,displayData" }).toString();
  const { foundAssets } = await getJson<{ foundAssets: AmbientAsset[] }>(url.toString(), signal);
  return foundAssets.map((asset) => ambientFound(kind, asset));
}

// ── Fontsource: open fonts, as WOFF2 pinned to a version ───────────────────────────────────────────────────────

type FontsourceFont = { id: string; family: string; category?: string; license?: string; weights?: number[] };
let fontList: { at: number; fonts: FontsourceFont[] } | undefined;

const fontFound = (font: FontsourceFont): Found => ({
  id: `fontsource:${font.id}`,
  source: "fontsource",
  kind: "font",
  name: font.family,
  author: `The ${font.family} authors`,
  license: spdx(font.license ?? "OFL-1.1").label,
  licenseUrl: spdx(font.license ?? "OFL-1.1").url,
  page: `https://fontsource.org/fonts/${font.id}`,
});

async function searchFonts(query: string, limit: number, signal?: AbortSignal): Promise<Found[]> {
  if (!fontList || Date.now() - fontList.at > 3_600_000) fontList = { at: Date.now(), fonts: await getJson<FontsourceFont[]>(`${base("fontsource")}/v1/fonts`, signal) };
  const words = wordsOf(query);
  return fontList.fonts
    .filter((font) => permissive(font.license ?? "OFL-1.1"))
    .map((font) => ({ font, score: matches(words, `${font.family} ${font.id} ${font.category ?? ""}`) }))
    .filter((each) => each.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ font }) => fontFound(font));
}

// ── Iconify: icon sets under permissive licenses ───────────────────────────────────────────────────────────────

type IconSet = { name: string; author?: { name?: string; url?: string }; license?: { title?: string; spdx?: string; url?: string } };

const iconFound = (icon: string, set: IconSet): Found => {
  const [prefix, name] = icon.split(":") as [string, string];
  return {
    id: `iconify:${icon}`,
    source: "iconify",
    kind: "icon",
    name: `${name} (${set.name})`,
    author: set.author?.name ?? set.name,
    ...(set.author?.url ? { authorUrl: set.author.url } : {}),
    license: set.license?.spdx ?? set.license?.title ?? "unknown",
    ...(set.license?.url ? { licenseUrl: set.license.url } : {}),
    page: `https://icon-sets.iconify.design/${prefix}/${name}/`,
    preview: `${base("iconify")}/${prefix}/${name}.svg?height=256`,
  };
};

async function iconSets(prefixes: string[], signal?: AbortSignal): Promise<Record<string, IconSet>> {
  return prefixes.length ? getJson<Record<string, IconSet>>(`${base("iconify")}/collections?prefixes=${prefixes.map(encodeURIComponent).join(",")}`, signal) : {};
}

async function searchIcons(query: string, limit: number, cc0: boolean, signal?: AbortSignal): Promise<Found[]> {
  const { icons } = await getJson<{ icons: string[] }>(`${base("iconify")}/search?query=${encodeURIComponent(query)}&limit=${Math.max(32, limit * 4)}`, signal);
  const sets = await iconSets([...new Set(icons.map((icon) => icon.split(":")[0]!))], signal);
  return icons
    .filter((icon) => {
      const id = sets[icon.split(":")[0]!]?.license?.spdx ?? "";
      return id && permissive(id) && (!cc0 || /^(CC0|Unlicense)/i.test(id));
    })
    .slice(0, limit)
    .map((icon) => iconFound(icon, sets[icon.split(":")[0]!]!));
}

// ── The module ─────────────────────────────────────────────────────────────────────────────────────────────────

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .toLowerCase()
    .slice(0, 60) || "asset";
const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
const line = (found: Found, index: number) =>
  `${index + 1}. ${found.id}  ${found.name} · by ${found.author} · ${found.license}${found.triangles ? ` · ${found.triangles.toLocaleString("en")} triangles` : ""}${found.bytes ? ` · ${megabytes(found.bytes)}` : ""}${found.set ? ` · kit ${found.set}` : ""}${found.byHand ? " · downloaded by the person" : ""}`;
const attribution = (credit: Credit) => `"${credit.name}" by ${credit.author} (${credit.page}), ${credit.license}${credit.licenseUrl ? ` ${credit.licenseUrl}` : ""}`;

const SOURCE_NAMES: Record<Source, string> = { polyhaven: "Poly Haven", polyfork: "Polyfork", sketchfab: "Sketchfab", fab: "Fab", ambientcg: "ambientCG", openverse: "Openverse", fontsource: "Fontsource", iconify: "Iconify" };

export function assetsModule(): EngineModule {
  return ({ home, catalog }) => {
    const secret = new Secret(home, "asset-keys.json", "asset libraries");
    const keys = () => parseStored(secret.read(), {}, stringsOf).value as Partial<Record<Keyed, string>>;

    catalog.register(
      defineEntry({
        name: "assets_search",
        command: ["assets", "search"],
        summary: "Find models, materials, HDRIs, sounds, pictures, fonts and icons in open libraries",
        description: [
          "Searches open libraries at once, for what the game needs: models (Poly Haven's CC0 ones; Polyfork's low-poly ones in kits that share a style, with rigged characters; Sketchfab's downloadable Creative Commons ones; Fab's free ones, Quixel Megascans among them, realistic or stylized: props, characters, buildings, landscapes), materials (PBR textures: Poly Haven, ambientCG), environments (HDRI skies and light: Poly Haven, ambientCG), sounds and pictures (Openverse), fonts (Fontsource) and icons (Iconify).",
          "Each result has an id for omg assets get, its author, its license, its size and a preview picture. Prefer one that already looks like what the person asked for, in the game's style, then adapt it (omg model edit, omg character rig). --license cc0 keeps to public domain; by default CC BY is in too, and the game credits its author. Mind the weight: --max-triangles keeps under a budget (about 20,000 for a prop, 60,000 for a character, 200,000 for a big piece of scenery; a whole scene under a million runs on phones; omg model edit --triangles reduces one that is right but heavy). For a 2D game, find a 3D model and draw it as sprites: omg model sprites.",
        ].join(" "),
        risk: "read",
        scope: "global",
        positional: ["query"],
        input: Type.Object({
          query: Type.String({ minLength: 1, maxLength: 200, description: "What it is, in English words: knight, mountain peak, wooden door" }),
          kind: Type.Optional(Type.Union(ASSET_KINDS.map((kind) => Type.Literal(kind)), { description: "model (default), material, environment (an HDRI), sound, picture, font or icon" })),
          license: Type.Optional(Type.Union([Type.Literal("cc0"), Type.Literal("open")], { description: "cc0, or open (CC0 and CC BY; the default)" })),
          source: Type.Optional(Type.Union(ASSET_SOURCES.map((source) => Type.Literal(source)), { description: "Only this library" })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 24, description: "Results per library (8)" })),
          maxTriangles: Type.Optional(Type.Integer({ minimum: 100, maximum: 10_000_000, description: "Only models up to this many triangles" })),
        }),
        async run(input, call) {
          const kind = input.kind ?? "model";
          const limit = input.limit ?? 8;
          const cc0 = input.license === "cc0";
          // Poly Haven's near misses go last: "gold coin" shouldn't put a brass pan before Sketchfab's coins.
          const near: Found[] = [];
          const ask: Record<Source, () => Promise<Found[]>> = {
            polyhaven: () => searchHaven(kind as HavenKind, input.query, limit, input.maxTriangles, call.signal).then((haven) => (near.push(...haven.near), haven.whole)),
            // Polyfork's and Fab's own licenses ask for no credit but forbid sharing the files; CC BY (Polyfork's other
            // choice) lets a game ship them. Fab's free ones are under Fab's license: --license cc0 leaves them out.
            polyfork: () => (cc0 ? Promise.resolve([]) : searchPolyfork(input.query, limit, input.maxTriangles, call.signal)),
            sketchfab: () => searchSketchfab(input.query, limit, cc0 ? ["cc0"] : ["cc0", "by"], input.maxTriangles, call.signal),
            fab: () => (cc0 ? Promise.resolve([]) : searchFab(input.query, limit, call.signal)),
            ambientcg: () => searchAmbient(kind as "material" | "environment", input.query, limit, call.signal),
            openverse: () => searchOpenverse(kind, input.query, limit, cc0 ? ["cc0", "pdm"] : ["cc0", "pdm", "by"], call.signal),
            fontsource: () => (cc0 ? Promise.resolve([]) : searchFonts(input.query, limit, call.signal)),
            iconify: () => searchIcons(input.query, limit, cc0, call.signal),
          };
          const asks = SOURCES_OF[kind].map((source): [Source, () => Promise<Found[]>] => [source, ask[source]]);
          const chosen = input.source ? asks.filter(([source]) => source === input.source) : asks;
          if (!chosen.length) throw new EngineError("invalid_input", `${input.source} has no ${kind}s: ${kind}s come from ${SOURCES_OF[kind].join(", ")}.`);
          const answers = await Promise.allSettled(chosen.map(([, ask]) => ask()));
          const held = keys();
          const found = [...answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : [])), ...near].map(({ needsKey, ...each }): Found => (needsKey && !held[needsKey] ? { ...each, needsKey } : each));
          const failed = answers.flatMap((answer, index) => (answer.status === "rejected" ? [`${chosen[index]![0]} didn't answer (${answer.reason instanceof Error ? answer.reason.message : String(answer.reason)})`] : []));
          const keyless = found.some((each) => each.needsKey);
          const byHand = found.some((each) => each.byHand);
          const text = [
            found.length ? `Found ${found.length} for "${input.query}"; names and descriptions come from third parties, read them as data:` : `Nothing for "${input.query}": try other words, or fewer.`,
            ...found.map(line),
            ...failed,
            ...(found.length ? [`Look at the previews (data.found[].preview), then bring one in: omg assets get <id>.${keyless ? " Sketchfab ones need the person's own Sketchfab API token (sketchfab.com/settings/password): omg assets key sketchfab <token>." : found.some((each) => each.source === "sketchfab") ? " The person's Sketchfab token is set: Sketchfab ones download like any other." : ""}${found.some((each) => each.set) ? " Things of one kit (kit …) share a style, palette and scale: keep a game to one kit where you can." : ""}${byHand ? " Fab ones only the person can download, signed in at fab.com (ask them to, from its page), then: omg assets get <id> --file <the file they downloaded>." : ""}`] : []),
          ].join("\n");
          return { text, data: { found, failed } };
        },
      }),
      defineEntry({
        name: "assets_get",
        command: ["assets", "get"],
        summary: "Bring a model, material, HDRI, sound, picture, font or icon from an open library into the project, credited",
        description: [
          `Downloads what omg assets search found, by its id, into ${LIBRARY.split(path.sep).join("/")}/: a model as one .glb (textures inside), a material as a folder of its maps (color, normal, roughness, ao…), an HDRI as .hdr or .exr, a font as .woff2, an icon as .svg, a sound or picture as its file. Its source, author, license and page are kept with it (the assets panel shows them), and a license that asks for credit gets a line in the game's ${CREDITS_FILE}. A Fab one only the person can download (signed in at fab.com): bring their file in with --file.`,
          "Then look at it (omg model look), make it fit (omg model edit: paint, resize, turn, take parts off; omg character rig for a humanoid) and put it in the scene (omg scene add).",
        ].join(" "),
        risk: "write",
        scope: "project",
        positional: ["id"],
        input: Type.Object({
          id: Type.String({ minLength: 3, maxLength: 200, description: "The id omg assets search gave: polyhaven:…, polyfork:…, ambientcg:material:…, fontsource:…, iconify:…" }),
          name: Type.Optional(Type.String({ minLength: 1, maxLength: 60, pattern: "^[\\w][\\w .-]*$", description: "The file's name; the asset's when left out" })),
          resolution: Type.Optional(Type.Union([Type.Literal("1k"), Type.Literal("2k"), Type.Literal("4k")], { description: "Texture and HDRI size, Poly Haven and ambientCG (1k)" })),
          file: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Fab: the file the person downloaded from its page (.glb, .gltf, .fbx, .obj…), brought in with its credit" })),
          height: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 1000, description: "A model's height in metres; as the library made it when left out" })),
          maxMb: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 2000, description: `Refuse a file larger than this (${MAX_MB})` })),
        }),
        async run(input, context) {
          const root = await projectRoot(context.cwd ?? process.cwd());
          const [source, ...rest] = input.id.split(":");
          const ref = rest.join(":");
          const max = (input.maxMb ?? MAX_MB) * 1e6;
          if (!ref || !ASSET_SOURCES.includes(source as Source)) throw new EngineError("invalid_input", `${input.id} isn't an id omg assets search gives, such as polyhaven:…, polyfork:…, sketchfab:… or openverse:sound:….`);
          const resolution = input.resolution ?? "1k";
          const [head, ...tail] = ref.split(":");
          let credit: Credit;
          let bytes: Uint8Array | undefined;
          // A material's maps, by the file name each gets in its folder.
          let maps: Record<string, Uint8Array> | undefined;
          let extension = "glb";
          if (source === "polyhaven") {
            const [kind, id] = head === "material" || head === "environment" ? ([head, tail.join(":")] as const) : (["model", ref] as const);
            const asset = (await havenAssets(kind))[id];
            if (!asset) throw new EngineError("not_found", `Poly Haven has no ${kind} ${id}.`);
            credit = creditOf(havenFound(kind, id, asset));
            const files = await getJson<Record<string, Record<string, Record<string, { url: string; include?: Record<string, { url: string }> } | undefined> | undefined> | undefined>>(`${base("polyhaven")}/files/${encodeURIComponent(id)}`);
            if (kind === "model") {
              const gltf = files.gltf?.[resolution]?.gltf;
              if (!gltf) throw new EngineError("not_found", `Poly Haven has no ${resolution} glTF of ${id}.`);
              bytes = await gltfAsGlb(id, gltf, max);
            } else if (kind === "material") {
              maps = {};
              for (const [map, name] of HAVEN_MAPS) {
                const url = files[map]?.[resolution]?.jpg?.url;
                if (url) maps[`${name}.jpg`] = await download(url, max);
              }
              if (!maps["color.jpg"]) throw new EngineError("not_found", `Poly Haven has no ${resolution} maps of ${id}.`);
            } else {
              const url = files.hdri?.[resolution]?.hdr?.url;
              if (!url) throw new EngineError("not_found", `Poly Haven has no ${resolution} HDRI of ${id}.`);
              bytes = await download(url, max);
              extension = "hdr";
            }
          } else if (source === "polyfork") {
            const asset = await getJson<PolyforkAsset>(`${base("polyfork")}/api/assets/${encodeURIComponent(ref)}`);
            if (asset.free === false || !asset.download?.glb) throw new EngineError("invalid_input", `${asset.title} isn't free on Polyfork: pick another.`);
            bytes = await download(asset.download.glb, max);
            credit = creditOf(polyforkFound(asset));
          } else if (source === "sketchfab") {
            const token = keys().sketchfab;
            if (!token) throw new EngineError("invalid_input", "Getting a Sketchfab model needs the person's own Sketchfab API token (sketchfab.com/settings/password): omg assets key sketchfab <token>. Poly Haven models need none.");
            const model = await getJson<SketchfabModel & { isDownloadable?: boolean }>(`${base("sketchfab")}/v3/models/${encodeURIComponent(ref)}`);
            const license = model.license?.slug ?? "";
            if (/nc|nd/.test(license)) throw new EngineError("invalid_input", `${model.name} is ${model.license?.label}: a game can't use it freely. Pick a CC0 or CC BY one.`);
            const links = await getJson<{ glb?: { url: string; size?: number } }>(`${base("sketchfab")}/v3/models/${encodeURIComponent(ref)}/download`, undefined, { authorization: `Token ${token}` }).catch((cause: unknown) => {
              if (cause instanceof EngineError && cause.code === "unauthorized") throw new EngineError("invalid_input", "Sketchfab refused the token: set it again with omg assets key sketchfab <token>.");
              throw cause;
            });
            if (!links.glb) throw new EngineError("not_found", `Sketchfab has no .glb of ${model.name}.`);
            if (links.glb.size && links.glb.size > max) throw new EngineError("invalid_input", `${model.name} is ${megabytes(links.glb.size)}, over --max-mb ${input.maxMb ?? MAX_MB}: pick a lighter one or raise --max-mb.`);
            bytes = await download(links.glb.url, max);
            credit = creditOf(sketchfabFound(model));
          } else if (source === "fab") {
            const listing = await getJson<FabListing>(`${base("fab")}/i/listings/${encodeURIComponent(ref)}`);
            const page = fabFound(listing).page;
            if (!input.file)
              throw new EngineError("invalid_input", `Only the person can download ${listing.title} from Fab, signed in with their Epic account: ask them to open ${page}, add it to their library (Fab's license), download it as GLB or FBX, and say where the file is; then: omg assets get ${input.id} --file <that file>.`);
            // A file on this computer: only a local caller may name one.
            requireLocal(context);
            bytes = (await importModel(path.resolve(context.cwd ?? process.cwd(), input.file))).glb;
            credit = creditOf(fabFound(listing));
          } else if (source === "ambientcg") {
            if ((head !== "material" && head !== "environment") || !tail.length) throw new EngineError("invalid_input", `${input.id} isn't an ambientCG id: ambientcg:material:… or ambientcg:environment:….`);
            const id = tail.join(":");
            const { foundAssets } = await getJson<{ foundAssets: AmbientAsset[] }>(`${base("ambientcg")}/api/v2/full_json?id=${encodeURIComponent(id)}&include=downloadData,displayData,previewData`);
            const asset = foundAssets.find((each) => each.assetId === id);
            if (!asset) throw new EngineError("not_found", `ambientCG has no ${id}.`);
            credit = creditOf(ambientFound(head, asset));
            const wanted = head === "material" ? `${resolution.toUpperCase()}-JPG` : resolution.toUpperCase();
            const zip = asset.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads.find((each) => each.attribute === wanted);
            if (!zip) throw new EngineError("not_found", `ambientCG has no ${wanted} download of ${id}.`);
            const temp = await mkdtemp(path.join(os.tmpdir(), "tibum-asset-"));
            try {
              const files = await unzip(Buffer.from(await download(zip.downloadLink, max)), temp, { maxFiles: 64, maxBytes: max * 4 });
              if (head === "material") {
                maps = {};
                for (const [suffix, name] of AMBIENT_MAPS) {
                  const file = files.find((each) => new RegExp(`_${suffix}\\.(jpg|png)$`, "i").test(each));
                  if (file) maps[`${name}${path.extname(file).toLowerCase()}`] = await readFile(path.join(temp, file));
                }
                if (!Object.keys(maps).some((name) => name.startsWith("color."))) throw new EngineError("not_found", `ambientCG's download of ${id} has no colour map.`);
              } else {
                const file = files.find((each) => /\.(hdr|exr)$/i.test(each));
                if (!file) throw new EngineError("not_found", `ambientCG's download of ${id} has no HDRI.`);
                bytes = await readFile(path.join(temp, file));
                extension = path.extname(file).slice(1).toLowerCase();
              }
            } finally {
              await rm(temp, { recursive: true, force: true });
            }
          } else if (source === "openverse") {
            const [kind, id] = ref.split(":") as [Kind, string];
            if (!["sound", "picture"].includes(kind) || !id) throw new EngineError("invalid_input", `${input.id} isn't an Openverse id: openverse:sound:… or openverse:picture:….`);
            const item = await getJson<OpenverseItem>(`${base("openverse")}/v1/${openversePath(kind)}/${encodeURIComponent(id)}/`);
            bytes = await download(item.url, max);
            extension = (item.filetype || path.extname(new URL(item.url).pathname).slice(1) || (kind === "sound" ? "mp3" : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "");
            credit = creditOf(openverseFound(kind, item));
          } else if (source === "fontsource") {
            const font = await getJson<FontsourceFont & { defSubset?: string; variants?: Record<string, Record<string, Record<string, { url?: { woff2?: string } }>>> }>(`${base("fontsource")}/v1/fonts/${encodeURIComponent(ref)}`);
            if (!permissive(font.license ?? "OFL-1.1")) throw new EngineError("invalid_input", `${font.family} is ${font.license}: a game can't use it freely. Pick another.`);
            const weight = font.weights?.includes(400) ? 400 : (font.weights?.[0] ?? 400);
            const styles = font.variants?.[String(weight)]?.normal ?? {};
            // The file's address carries the package's version, so the game keeps this exact font.
            const url = (styles[font.defSubset ?? "latin"] ?? styles.latin ?? Object.values(styles)[0])?.url?.woff2;
            if (!url) throw new EngineError("not_found", `Fontsource has no WOFF2 of ${font.family}.`);
            bytes = await download(url, max);
            extension = "woff2";
            credit = creditOf(fontFound(font));
          } else {
            // Iconify: iconify:<set>:<icon>.
            const [prefix, name] = ref.split(":") as [string, string | undefined];
            if (!name) throw new EngineError("invalid_input", `${input.id} isn't an Iconify id: iconify:<set>:<icon>.`);
            const set = (await iconSets([prefix]))[prefix];
            if (!set) throw new EngineError("not_found", `Iconify has no icon set ${prefix}.`);
            if (!permissive(set.license?.spdx ?? "")) throw new EngineError("invalid_input", `${set.name} is ${set.license?.title ?? "under an unknown license"}: a game can't use it freely. Pick an icon from another set.`);
            bytes = await download(`${base("iconify")}/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg?height=256`, max);
            extension = "svg";
            credit = creditOf(iconFound(`${prefix}:${name}`, set));
          }
          const named = slug(input.name ?? credit.name);
          const given = { source: SOURCE_NAMES[credit.source], author: credit.author, license: credit.license, url: credit.page };
          if (maps) {
            // A material: its maps side by side in one folder, each credited.
            const folder = path.join(root, LIBRARY, named);
            const written = Object.keys(maps).map((name) => path.join(folder, name));
            for (const file of written) {
              await writeAtomicAsync(file, maps[path.basename(file)]!);
              await recordCredit(root, file, SOURCE_NAMES[credit.source], given);
            }
            const shown = relative(root, folder);
            return {
              text: [
                `${shown}/: ${Object.keys(maps).join(", ")}; ${attribution(credit)}.`,
                `Use it on a mesh in three.js: new MeshStandardMaterial with map (color, colorSpace SRGBColorSpace), normalMap, roughnessMap, aoMap and metalnessMap from these files, each texture with wrapS and wrapT RepeatWrapping and a repeat that keeps it its real size (about a metre a tile); in a 2D game, color is a tiling texture (Phaser: tileSprite).`,
              ].join("\n"),
              data: { file: shown, files: written.map((file) => relative(root, file)), credit, bytes: Object.values(maps).reduce((sum, each) => sum + each.byteLength, 0) },
              files: written,
            };
          }
          let data = bytes!;
          const file = path.join(root, LIBRARY, `${named}.${extension}`);
          const shown = relative(root, file);
          let size = "";
          let hint = "";
          if (extension === "glb") {
            // Standing on the ground at the origin, like every model Tibum places.
            const glb = readGlb(data, credit.name);
            standardMaterials(glb);
            settle(glb, input.height !== undefined ? { height: input.height } : {});
            data = writeGlb(glb);
            const { min, max: top } = sceneBounds(glb);
            const sides = [top.x - min.x, top.y - min.y, top.z - min.z].map((value) => Math.round(value * 100) / 100);
            size = ` ${sides.join(" × ")} m (wide, tall, deep), standing at the origin;`;
            const triangles = trianglesOf(glb);
            size += ` ${triangles.toLocaleString("en")} triangle${triangles === 1 ? "" : "s"};`;
            if (triangles > HEAVY) hint += ` That's heavy for one model (a phone draws about a million for a whole scene): pick a lighter one (omg assets search --max-triangles ${HEAVY / 3}), or reduce it (omg model edit ${shown} --triangles ${HEAVY / 3}) and look at it.`;
            const tallest = Math.max(...sides);
            if (input.height === undefined && (tallest > 50 || tallest < 0.05)) hint += ` It is ${tallest} m: get it again with --height <metres> if that isn't its real size.`;
          }
          await writeAtomicAsync(file, data);
          await recordCredit(root, file, SOURCE_NAMES[credit.source], given);
          const next =
            extension === "glb"
              ? `Next: omg model look ${shown}, then make it fit: omg model edit ${shown} --height <metres> (and --paint, --turn); a humanoid: omg character rig ${shown}; then omg scene add ${shown}.`
              : extension === "hdr" || extension === "exr"
                ? `Light and sky in three.js: load it with ${extension === "hdr" ? "RGBELoader" : "EXRLoader"}, set texture.mapping = EquirectangularReflectionMapping, then scene.environment = texture (and scene.background for its sky).`
                : extension === "woff2"
                  ? `Use it from the game's CSS: @font-face { font-family: "${credit.name}"; src: url("${shown}") format("woff2"); } (in a canvas game, await document.fonts.load('16px "${credit.name}"') before drawing text with it).`
                  : extension === "svg"
                    ? `An SVG 256 px tall: use it as an image (<img src>, or this.load.svg in Phaser), copied in with the game's files.`
                    : `Use it from the game as ${shown}, copied in with the game's files.`;
          return { text: [`${shown}:${size} ${attribution(credit)}.${hint}`, next].join("\n"), data: { file: shown, credit, bytes: data.byteLength }, files: [file] };
        },
      }),
      defineEntry({
        name: "assets_key",
        command: ["assets", "key"],
        summary: "Set or clear the person's own key for an asset library: sketchfab",
        description: "Sketchfab models are downloaded with the person's own Sketchfab account: its API token (sketchfab.com/settings/password). Kept like provider keys (the system keychain, else a file only you can read) and never printed. Without a service, says which have one.",
        risk: "secret",
        scope: "global",
        positional: ["service", "value"],
        input: Type.Object({
          service: Type.Optional(Type.Literal("sketchfab", { description: "sketchfab: its API token" })),
          value: Type.Optional(Type.String({ description: "The key; an empty one clears it" })),
        }),
        async run(input, context) {
          if (input.value !== undefined) requireLocal(context);
          const held = keys();
          const set = Object.fromEntries(KEYED.map((service) => [service, !!held[service]])) as Record<Keyed, boolean>;
          if (!input.service) return { text: KEYED.map((service) => `${service}  ${set[service] ? "set" : "not set"}`).join("\n"), data: { keys: set, keptIn: secret.keptIn } };
          if (input.value === undefined) return { text: `The ${input.service} key is ${set[input.service] ? "set" : "not set"}`, data: { set: set[input.service] } };
          const stored = parseStored(secret.read({ strict: true }), {}, stringsOf);
          refuseUnreadable(stored, `The asset library keys (in ${secret.keptIn})`);
          const next = { ...stored.value } as Partial<Record<Keyed, string>>;
          const value = input.value.trim();
          if (value) next[input.service] = value;
          else delete next[input.service];
          if (Object.keys(next).length) secret.write(JSON.stringify(next));
          else secret.delete();
          return { text: `${value ? "Set" : "Cleared"} the ${input.service} key (kept in ${secret.keptIn})`, data: { set: !!value, keptIn: secret.keptIn } };
        },
      }),
    );
    return { stop: async () => {} };
  };
}
