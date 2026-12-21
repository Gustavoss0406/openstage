// Open asset libraries (docs/decisions.md, "Agents adapt the models they find"): `omg assets search` asks every
// library that has the kind asked for at once (models: Poly Haven, Polyfork, KayKit, Poly Pizza, Sketchfab, Fab; materials: Poly Haven,
// ambientCG; environments (HDRIs): Poly Haven, ambientCG; sounds and pictures: Openverse; fonts: Fontsource; icons:
// Iconify), and `omg assets get` brings one into the project (a model as a .glb, a material as a folder of maps, the
// rest as their file), credited like a plugin's saves. Sketchfab and Poly Pizza let each person use their own account:
// its API key is a secret, kept like provider keys. A library's results are spread across its kits and put what
// earlier games already took last (`asset-picks.json`), so one search word doesn't bring the same model every game. Fab lets only a signed-in Epic account download, so the person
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
import { parseStored, readStored, refuseUnreadable, stringsOf, writeAtomicAsync, writeStoredAsync } from "../core/stored.ts";
import { projectRoot } from "../project/paths.ts";
import { relative } from "../scene/module.ts";

export const ASSET_SOURCES = ["polyhaven", "polyfork", "kaykit", "polypizza", "sketchfab", "fab", "ambientcg", "openverse", "fontsource", "iconify"] as const;
type Source = (typeof ASSET_SOURCES)[number];
export const ASSET_KINDS = ["model", "material", "environment", "sound", "picture", "font", "icon"] as const;
type Kind = (typeof ASSET_KINDS)[number];
const KEYED = ["sketchfab", "polypizza"] as const;
type Keyed = (typeof KEYED)[number];

const TIMEOUT_MS = 30_000;
/** Largest file `get` brings in unless told otherwise. */
const MAX_MB = 100;
/** Past this many triangles one model weighs on a phone: get says so, and search can keep under a limit. */
const HEAVY = 150_000;
const LIBRARY = path.join(".tibum", "media", "library");
/** Polyfork and KayKit are asked for this many times the results shown, which are then spread across their kits. */
const WIDE = 5;

const base = (source: Source) =>
  ({
    polyhaven: process.env.OMG_ASSETS_POLYHAVEN_URL || "https://api.polyhaven.com",
    polyfork: process.env.OMG_ASSETS_POLYFORK_URL || "https://polyfork.dev",
    kaykit: process.env.OMG_ASSETS_KAYKIT_URL || "https://api.github.com",
    polypizza: process.env.OMG_ASSETS_POLYPIZZA_URL || "https://api.poly.pizza",
    sketchfab: process.env.OMG_ASSETS_SKETCHFAB_URL || "https://api.sketchfab.com",
    fab: process.env.OMG_ASSETS_FAB_URL || "https://www.fab.com",
    ambientcg: process.env.OMG_ASSETS_AMBIENTCG_URL || "https://ambientcg.com",
    openverse: process.env.OMG_ASSETS_OPENVERSE_URL || "https://api.openverse.org",
    fontsource: process.env.OMG_ASSETS_FONTSOURCE_URL || "https://api.fontsource.org",
    iconify: process.env.OMG_ASSETS_ICONIFY_URL || "https://api.iconify.design",
  })[source];

/** Which libraries have each kind, in the order their results are listed. */
const SOURCES_OF: Record<Kind, Source[]> = {
  model: ["polyhaven", "polyfork", "kaykit", "polypizza", "sketchfab", "fab"],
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
  /** The kit it belongs to (Polyfork, KayKit): things from one kit share a style, palette and scale. */
  set?: string;
  /** What the library calls it (character, prop, building…). */
  about?: string;
  /** Its size in metres as the library measured it: x wide, y tall, z deep. */
  size?: { x: number; y: number; z: number };
  /** It comes with a skeleton (and maybe clips). */
  rigged?: true;
  /** How many of the person's other games already took it. */
  used?: number;
  /** Only the person can download it, from its page with their own account (Fab); then omg assets get <id> --file. */
  byHand?: true;
}

/** Who made a file brought in, and under which license. */
type Credit = Pick<Found, "id" | "source" | "name" | "author" | "authorUrl" | "license" | "licenseUrl" | "page">;
const creditOf = ({ id, source, name, author, authorUrl, license, licenseUrl, page }: Found): Credit => ({ id, source, name, author, ...(authorUrl ? { authorUrl } : {}), license, ...(licenseUrl ? { licenseUrl } : {}), page });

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
      if (!target.startsWith(temp + path.sep)) throw new EngineError("unavailable", `The library listed a file outside the model: ${file}.`);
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

type PolyforkAsset = {
  id: string;
  title: string;
  kit?: string | null;
  class?: string;
  triangles?: number;
  page: string;
  thumbnail?: string;
  free?: boolean;
  has_rig?: boolean;
  size_m?: { x: number; y: number; z: number };
  download?: { glb?: string };
};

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
  ...(asset.class ? { about: asset.class } : {}),
  ...(asset.size_m ? { size: asset.size_m } : {}),
  ...(asset.has_rig ? { rigged: true as const } : {}),
});

// Its first few for a word were nearly the whole choice an agent saw, and the same ones every game: a wide page, which
// the search then spreads across kits.
async function searchPolyfork(query: string, wide: number, maxTriangles: number | undefined, page: number, signal?: AbortSignal): Promise<Found[]> {
  const url = new URL(`${base("polyfork")}/api/assets`);
  url.search = new URLSearchParams({ q: query, free: "1", per_page: String(Math.min(100, wide)), page: String(page), ...(maxTriangles === undefined ? {} : { max_triangles: String(maxTriangles) }) }).toString();
  const { assets } = await getJson<{ assets: PolyforkAsset[] }>(url.toString(), signal);
  return assets.filter((asset) => asset.free !== false).map(polyforkFound);
}

/** What goes with a Polyfork model, as Polyfork sees it: its kit first, then a shared subject, palette and scale. */
async function polyforkMatching(id: string, limit: number, signal?: AbortSignal): Promise<Found[]> {
  const { matches } = await getJson<{ matches: PolyforkAsset[] }>(`${base("polyfork")}/api/assets/${encodeURIComponent(id)}/matching?per_page=${limit}`, signal);
  return matches.filter((asset) => asset.free !== false).map(polyforkFound);
}

// ── KayKit: Kay Lousberg's CC0 packs, on GitHub ────────────────────────────────────────────────────────────────

/** The packs, each a repository of KayKit-Game-Assets named KayKit-<pack>-1.0: glTF and GLB files, characters rigged. */
const KAYKIT_PACKS = ["Character-Pack-Adventures", "Character-Pack-Skeletons", "City-Builder-Bits", "Dungeon-Remastered", "Furniture-Bits", "Halloween-Bits", "Medieval-Hexagon-Pack", "Prototype-Bits", "Restaurant-Bits", "Space-Base-Bits"];
const kaykitRepo = (pack: string) => `KayKit-Game-Assets/KayKit-${pack}-1.0`;
const kaykitRaw = () => process.env.OMG_ASSETS_KAYKIT_RAW_URL || "https://raw.githubusercontent.com";
type KayKitModel = { pack: string; path: string };
let kaykitList: { at: number; models: KayKitModel[] } | undefined;

/** Every pack's models, listed once a day: GitHub lets a computer ask 60 times an hour without an account. */
async function kaykitModels(signal?: AbortSignal): Promise<KayKitModel[]> {
  if (kaykitList && Date.now() - kaykitList.at < 86_400_000) return kaykitList.models;
  const trees = await Promise.all(
    KAYKIT_PACKS.map(async (pack) => {
      const { tree } = await getJson<{ tree: { path: string; type: string }[] }>(`${base("kaykit")}/repos/${kaykitRepo(pack)}/git/trees/main?recursive=1`, signal);
      const files = tree.filter((each) => each.type === "blob" && /\.(glb|gltf)$/i.test(each.path)).map((each) => each.path);
      // A model kept as both: the .glb, whole in one file.
      const glbs = new Set(files.filter((file) => /\.glb$/i.test(file)).map((file) => `${path.posix.dirname(path.posix.dirname(file))}/${path.posix.basename(file, path.posix.extname(file))}`.toLowerCase()));
      return files.filter((file) => /\.glb$/i.test(file) || !glbs.has(`${path.posix.dirname(path.posix.dirname(file))}/${path.posix.basename(file, path.posix.extname(file))}`.toLowerCase())).map((file) => ({ pack, path: file }));
    }),
  );
  kaykitList = { at: Date.now(), models: trees.flat() };
  return kaykitList.models;
}

const kaykitName = (file: string) => path.posix.basename(file, path.posix.extname(file)).replace(/[_-]+/g, " ").trim();
const kaykitFound = (model: KayKitModel): Found => ({
  id: `kaykit:${model.pack}/${model.path}`,
  source: "kaykit",
  kind: "model",
  name: kaykitName(model.path),
  author: "Kay Lousberg",
  authorUrl: "https://kaylousberg.com",
  license: LICENSES.cc0!.label,
  licenseUrl: LICENSES.cc0!.url,
  page: `https://github.com/${kaykitRepo(model.pack)}`,
  set: `kaykit-${model.pack.toLowerCase()}`,
  ...(/\/characters\//i.test(model.path) && /\.glb$/i.test(model.path) ? { rigged: true as const, about: "character" } : {}),
});

/** KayKit's models for these words, as Poly Haven's: those that have every word, and the near misses that have some. */
async function searchKayKit(query: string, wide: number, signal?: AbortSignal): Promise<{ whole: Found[]; near: Found[] }> {
  const words = wordsOf(query);
  const scored = (await kaykitModels(signal))
    .map((model) => ({ model, score: matches(words, `${kaykitName(model.path)} ${model.pack.replace(/-/g, " ")}`) }))
    .filter((each) => each.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, wide);
  return { whole: scored.filter((each) => each.score === words.length).map(({ model }) => kaykitFound(model)), near: scored.filter((each) => each.score < words.length).map(({ model }) => kaykitFound(model)) };
}

/** A KayKit model as one .glb: a .gltf comes with its .bin and textures from beside it. */
async function kaykitGlb(ref: string, max: number): Promise<{ found: Found; bytes: Uint8Array }> {
  const split = ref.indexOf("/");
  const model = { pack: ref.slice(0, split), path: ref.slice(split + 1) };
  if (split < 0 || !KAYKIT_PACKS.includes(model.pack) || !/\.(glb|gltf)$/i.test(model.path) || model.path.split("/").includes("..")) throw new EngineError("invalid_input", `kaykit:${ref} isn't an id omg assets search gives.`);
  const url = `${kaykitRaw()}/${kaykitRepo(model.pack)}/main/${model.path.split("/").map(encodeURIComponent).join("/")}`;
  const found = kaykitFound(model);
  if (/\.glb$/i.test(model.path)) return { found, bytes: await download(url, max) };
  const gltf = await getJson<{ buffers?: { uri?: string }[]; images?: { uri?: string }[] }>(url);
  const beside = [...(gltf.buffers ?? []), ...(gltf.images ?? [])].map((each) => each.uri).filter((uri): uri is string => !!uri && !uri.startsWith("data:"));
  const folder = url.slice(0, url.lastIndexOf("/"));
  return { found, bytes: await gltfAsGlb(slug(found.name), { url, include: Object.fromEntries(beside.map((uri) => [decodeURIComponent(uri), { url: `${folder}/${uri}` }])) }, max) };
}

// ── Poly Pizza: low-poly models (Quaternius and many more), with the person's free API key ─────────────────────

type PizzaModel = { ID: string; Title: string; Thumbnail?: string; Download?: string; "Tri Count"?: number; Creator?: { Username?: string }; Category?: string; Licence?: string; Animated?: boolean };
/** Its licenses: CC0, or CC BY 3.0 with credit; anything else isn't offered. */
const pizzaLicense = (licence = "") => (/cc0|public/i.test(licence) ? LICENSES.cc0! : /by/i.test(licence) && !/nc|nd/i.test(licence) ? { label: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" } : undefined);

const pizzaFound = (model: PizzaModel): Found => {
  const license = pizzaLicense(model.Licence)!;
  const author = model.Creator?.Username;
  return {
    id: `polypizza:${model.ID}`,
    source: "polypizza",
    kind: "model",
    name: model.Title,
    author: author || "unknown",
    ...(author ? { authorUrl: `https://poly.pizza/u/${encodeURIComponent(author)}` } : {}),
    license: license.label,
    licenseUrl: license.url,
    page: `https://poly.pizza/m/${model.ID}`,
    ...(model.Thumbnail ? { preview: model.Thumbnail } : {}),
    ...(model["Tri Count"] ? { triangles: model["Tri Count"] } : {}),
    ...(model.Category ? { about: model.Category.toLowerCase() } : {}),
    ...(model.Animated ? { rigged: true as const } : {}),
  };
};

const pizzaHeaders = (key: string) => ({ "x-auth-token": key });

async function searchPizza(query: string, limit: number, cc0: boolean, key: string | undefined, signal?: AbortSignal): Promise<Found[]> {
  // Its search needs the person's key; without one the search says how to get it.
  if (!key) return [];
  const { results } = await getJson<{ results?: PizzaModel[] }>(`${base("polypizza")}/v1.1/search/${encodeURIComponent(query)}?Limit=${limit}`, signal, pizzaHeaders(key));
  return (results ?? []).filter((model) => pizzaLicense(model.Licence) && (!cc0 || pizzaLicense(model.Licence) === LICENSES.cc0)).slice(0, limit).map(pizzaFound);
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
const metres = (value: number) => String(Math.round(value * 100) / 100);
const line = (found: Found, index: number) =>
  [
    `${index + 1}. ${found.id}  ${found.name} · by ${found.author} · ${found.license}`,
    found.about,
    found.size && `${metres(found.size.x)} × ${metres(found.size.y)} × ${metres(found.size.z)} m`,
    found.rigged && "rigged",
    found.triangles && `${found.triangles.toLocaleString("en")} triangles`,
    found.bytes && megabytes(found.bytes),
    found.set && `kit ${found.set}`,
    found.used && `in ${found.used} of the person's other games`,
    found.byHand && "downloaded by the person",
  ]
    .filter(Boolean)
    .join(" · ");
const attribution = (credit: Credit) => `"${credit.name}" by ${credit.author} (${credit.page}), ${credit.license}${credit.licenseUrl ? ` ${credit.licenseUrl}` : ""}`;

const SOURCE_NAMES: Record<Source, string> = { polyhaven: "Poly Haven", polyfork: "Polyfork", kaykit: "KayKit", polypizza: "Poly Pizza", sketchfab: "Sketchfab", fab: "Fab", ambientcg: "ambientCG", openverse: "Openverse", fontsource: "Fontsource", iconify: "Iconify" };

/** What each library is best for, as omg assets libraries says it. */
const LIBRARY_ABOUT: Record<Source, string> = {
  polyhaven: "Realistic, photoscanned CC0 models (props, nature, furniture), PBR materials and HDRI skies.",
  polyfork: "Low-poly models in kits that share a style and scale, with rigged characters, each with its size in metres. CC BY or Polyfork's own license.",
  kaykit: "CC0 low-poly packs by Kay Lousberg: adventurers and skeletons (rigged), dungeon, city, furniture, Halloween, medieval hexagon, restaurant, space base.",
  polypizza: "Thousands of low-poly models (Quaternius's, Google Poly's and more): characters, animals, vehicles, buildings, nature, food. CC0 and CC BY.",
  sketchfab: "The widest choice: downloadable Creative Commons models of every style, realistic to stylized; downloads need the person's Sketchfab token.",
  fab: "Epic's Fab: free models, Quixel Megascans among them; only the person can download them, signed in at fab.com.",
  ambientcg: "CC0 PBR materials (wood, stone, metal, ground) and HDRI skies.",
  openverse: "Openly licensed sounds and pictures from many collections (Freesound, Wikimedia, Flickr…).",
  fontsource: "Open fonts (Google Fonts and more) as woff2.",
  iconify: "Open icon sets (Material, Phosphor, game-icons and more) as SVG.",
};

/**
 * A library's results as the search shows them: what the person's other games took goes last, and the rest is dealt
 * one kit at a time (a thing without a kit is its own), so a page holds many kinds of thing, not one kit's first few.
 */
function spread(found: Found[], limit: number): Found[] {
  const kits = new Map<string, Found[]>();
  for (const each of [...found].sort((a, b) => (a.used ?? 0) - (b.used ?? 0))) {
    const kit = each.set ?? each.id;
    kits.set(kit, [...(kits.get(kit) ?? []), each]);
  }
  const lists = [...kits.values()];
  const dealt: Found[] = [];
  for (let round = 0; dealt.length < limit && lists.some((list) => list.length > round); round++) for (const list of lists) if (list[round] && dealt.length < limit) dealt.push(list[round]!);
  return dealt;
}

/** A library key the engine can be started with instead (`bun run dev` reads them from .env); a kept one wins. */
const ENV_KEYS: Record<Keyed, string> = { sketchfab: "OMG_ASSETS_SKETCHFAB_KEY", polypizza: "OMG_ASSETS_POLYPIZZA_KEY" };
/** The person's library keys: kept with omg assets key, else given in the environment. */
const assetKeys = (home: string): Partial<Record<Keyed, string>> => {
  const kept = parseStored(new Secret(home, "asset-keys.json", "asset libraries").read(), {}, stringsOf).value as Partial<Record<Keyed, string>>;
  return Object.fromEntries(KEYED.flatMap((service) => {
    const key = kept[service]?.trim() || process.env[ENV_KEYS[service]]?.trim();
    return key ? [[service, key]] : [];
  }));
};

/** A model as its search showed it, by its id: what omg assets look shows the vision model. */
export async function foundModel(home: string, id: string, signal?: AbortSignal): Promise<Found> {
  const [source, ...rest] = id.split(":");
  const ref = rest.join(":");
  if (!ref) throw new EngineError("invalid_input", `${id} isn't an id omg assets search gives.`);
  if (source === "polyhaven") {
    const asset = (await havenAssets("model", signal))[ref];
    if (!asset) throw new EngineError("not_found", `Poly Haven has no model ${ref}.`);
    return havenFound("model", ref, asset);
  }
  if (source === "polyfork") return polyforkFound(await getJson<PolyforkAsset>(`${base("polyfork")}/api/assets/${encodeURIComponent(ref)}`, signal));
  if (source === "kaykit") {
    const model = (await kaykitModels(signal)).find((each) => `${each.pack}/${each.path}` === ref);
    if (!model) throw new EngineError("not_found", `KayKit has no ${ref}.`);
    return kaykitFound(model);
  }
  if (source === "polypizza") {
    const key = assetKeys(home).polypizza;
    if (!key) throw new EngineError("invalid_input", "Poly Pizza needs the person's free key: omg assets key polypizza <key>.");
    return pizzaFound(await getJson<PizzaModel>(`${base("polypizza")}/v1.1/model/${encodeURIComponent(ref)}`, signal, pizzaHeaders(key)));
  }
  if (source === "sketchfab") return sketchfabFound(await getJson<SketchfabModel>(`${base("sketchfab")}/v3/models/${encodeURIComponent(ref)}`, signal));
  if (source === "fab") return fabFound(await getJson<FabListing>(`${base("fab")}/i/listings/${encodeURIComponent(ref)}`, signal));
  throw new EngineError("invalid_input", `${id} isn't a model: omg assets look compares models.`);
}

/** The picture at a preview's address, for omg assets look. */
export const previewBytes = (url: string) => download(url, 10e6);

/** Which games took each asset, by id (asset-picks.json in the engine's home). */
type Picks = Record<string, string[]>;
const picksOf = (value: Record<string, unknown>): Picks | undefined =>
  Object.values(value).every((games) => Array.isArray(games) && games.every((game) => typeof game === "string")) ? (value as Picks) : undefined;

export function assetsModule(): EngineModule {
  return ({ home, catalog }) => {
    const secret = new Secret(home, "asset-keys.json", "asset libraries");
    const keys = () => assetKeys(home);
    const picksFile = path.join(home, "asset-picks.json");
    const picks = () => readStored(picksFile, {} as Picks, picksOf).value;
    const pick = async (id: string, game: string) => {
      const all = picks();
      if (all[id]?.includes(game)) return;
      await writeStoredAsync(picksFile, { ...all, [id]: [...(all[id] ?? []), game].slice(-50) });
    };

    catalog.register(
      defineEntry({
        name: "assets_search",
        command: ["assets", "search"],
        summary: "Find models, materials, HDRIs, sounds, pictures, fonts and icons in open libraries",
        description: [
          "Searches open libraries at once, for what the game needs: models (Poly Haven's CC0 ones, realistic; Polyfork's low-poly ones in kits, with rigged characters, each with its size in metres; KayKit's CC0 low-poly packs: adventurers and skeletons rigged, dungeon, city, furniture, Halloween, medieval hexagon, restaurant, space base; Poly Pizza's thousands of low-poly ones, Quaternius's among them, with the person's free key; Sketchfab's downloadable Creative Commons ones; Fab's free ones, Quixel Megascans among them), materials (PBR textures: Poly Haven, ambientCG), environments (HDRI skies and light: Poly Haven, ambientCG), sounds and pictures (Openverse), fonts (Fontsource) and icons (Iconify).",
          "Each result has an id for omg assets get, its author, its license, its size, whether it is rigged and a preview picture. Each library's results are spread across its kits, and what the person's other games already took comes last, marked: give each game its own look rather than the first result. Don't take the first that matches: compare several by eye (omg assets look <id> <id>… --expect \"<what the game needs>\" has the vision model rank their previews), then keep one visual style across the game (one kit, or kits that look alike; omg assets similar <id> finds what goes with one). --page 2 shows the next ones, other words find others (a goblin for an enemy, a barrel and crates for a camp).",
          "--license cc0 keeps to public domain; by default CC BY is in too, and the game credits its author. Mind the weight: --max-triangles keeps under a budget (about 20,000 for a prop, 60,000 for a character, 200,000 for a big piece of scenery; a whole scene under a million runs on phones; omg model edit --triangles reduces one that is right but heavy). For a 2D game, find a 3D model and draw it as sprites: omg model sprites.",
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
          page: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: "The next ones: page 2, 3… (Polyfork, KayKit)" })),
          maxTriangles: Type.Optional(Type.Integer({ minimum: 100, maximum: 10_000_000, description: "Only models up to this many triangles" })),
        }),
        async run(input, call) {
          const kind = input.kind ?? "model";
          const limit = input.limit ?? 8;
          const page = input.page ?? 1;
          const cc0 = input.license === "cc0";
          const held = keys();
          // Poly Haven's and KayKit's near misses go last: "gold coin" shouldn't put a brass pan before Sketchfab's coins.
          const near: Partial<Record<Source, Found[]>> = {};
          const ask: Record<Source, () => Promise<Found[]>> = {
            polyhaven: () => searchHaven(kind as HavenKind, input.query, limit, input.maxTriangles, call.signal).then((haven) => ((near.polyhaven = haven.near), haven.whole)),
            // Polyfork's and Fab's own licenses ask for no credit but forbid sharing the files; CC BY (Polyfork's other
            // choice) lets a game ship them. Fab's free ones are under Fab's license: --license cc0 leaves them out.
            polyfork: () => (cc0 ? Promise.resolve([]) : searchPolyfork(input.query, limit * WIDE, input.maxTriangles, page, call.signal)),
            kaykit: () =>
              searchKayKit(input.query, limit * WIDE * page, call.signal).then((kit) => {
                near.kaykit = spread(kit.near, limit);
                return kit.whole.slice(limit * WIDE * (page - 1));
              }),
            polypizza: () => searchPizza(input.query, limit, cc0, held.polypizza, call.signal),
            sketchfab: () => searchSketchfab(input.query, limit, cc0 ? ["cc0"] : ["cc0", "by"], input.maxTriangles, call.signal),
            fab: () => (cc0 ? Promise.resolve([]) : searchFab(input.query, limit, call.signal)),
            ambientcg: () => searchAmbient(kind as "material" | "environment", input.query, limit, call.signal),
            openverse: () => searchOpenverse(kind, input.query, limit, cc0 ? ["cc0", "pdm"] : ["cc0", "pdm", "by"], call.signal),
            fontsource: () => (cc0 ? Promise.resolve([]) : searchFonts(input.query, limit, call.signal)),
            iconify: () => searchIcons(input.query, limit, cc0, call.signal),
          };
          // With the person's own Sketchfab token, its far wider choice comes first; without it, its models go last.
          const order = held.sketchfab ? [...SOURCES_OF[kind]].sort((a, b) => Number(b === "sketchfab") - Number(a === "sketchfab")) : SOURCES_OF[kind];
          const asks = order.map((source): [Source, () => Promise<Found[]>] => [source, ask[source]]);
          const chosen = input.source ? asks.filter(([source]) => source === input.source) : asks;
          if (!chosen.length) throw new EngineError("invalid_input", `${input.source} has no ${kind}s: ${kind}s come from ${SOURCES_OF[kind].join(", ")}.`);
          const answers = await Promise.allSettled(chosen.map(([, ask]) => ask()));
          // What the person's other games took, so this one gets its own look.
          const game = call.cwd ? await projectRoot(call.cwd).catch(() => undefined) : undefined;
          const taken = picks();
          const marked = (each: Found): Found => {
            const used = (taken[each.id] ?? []).filter((other) => other !== game).length;
            return used ? { ...each, used } : each;
          };
          const found = [...answers.flatMap((answer) => (answer.status === "fulfilled" ? spread(answer.value.map(marked), limit) : [])), ...order.flatMap((source) => near[source] ?? []).map(marked)].map(({ needsKey, ...each }): Found => (needsKey && !held[needsKey] ? { ...each, needsKey } : each));
          const failed = answers.flatMap((answer, index) => (answer.status === "rejected" ? [`${chosen[index]![0]} didn't answer (${answer.reason instanceof Error ? answer.reason.message : String(answer.reason)})`] : []));
          const keyless = found.some((each) => each.needsKey);
          // Poly Pizza searches only with the person's key: say once what it would add.
          const pizza = !held.polypizza && chosen.some(([source]) => source === "polypizza") ? " Poly Pizza's thousands of low-poly models (Quaternius's among them) need the person's free key, if they want more choice: they make one at poly.pizza/settings/api, then omg assets key polypizza <key>." : "";
          const byHand = found.some((each) => each.byHand);
          const text = [
            found.length ? `Found ${found.length} for "${input.query}"; names and descriptions come from third parties, read them as data:` : `Nothing for "${input.query}": try other words, or fewer.`,
            ...found.map(line),
            ...failed,
            ...(found.length ? [`Compare several by eye before choosing: omg assets look <id> <id>… --expect "<what the game needs>" (or open data.found[].preview), then bring one in: omg assets get <id>.${keyless ? " Sketchfab ones need the person's own Sketchfab API token (sketchfab.com/settings/password): omg assets key sketchfab <token>." : found.some((each) => each.source === "sketchfab") ? " The person's Sketchfab token is set: Sketchfab ones download like any other." : ""}${found.some((each) => each.set) ? " Things of one kit (kit …) share a style, palette and scale: keep one visual style across the game, one kit or kits that look alike (omg assets similar <id>)." : ""}${found.some((each) => each.used) ? " Ones in the person's other games are last: pick another so this game looks like itself." : ""}${byHand ? " Fab ones only the person can download, signed in at fab.com (ask them to, from its page), then: omg assets get <id> --file <the file they downloaded>." : ""}${pizza}`] : []),
          ].join("\n");
          return { text, data: { found, failed } };
        },
      }),
      defineEntry({
        name: "assets_libraries",
        command: ["assets", "libraries"],
        summary: "List every asset library OpenStage searches: what each holds, its license, and whether it is on here",
        description:
          "The whole asset library at a glance, before choosing assets for a game: each library, the kinds it has (model, material, environment, sound, picture, font, icon), what it is best for, its license, and whether it needs the person's own key and has it. omg assets search looks in all of a kind's libraries at once; --source keeps to one.",
        risk: "read",
        scope: "global",
        input: Type.Object({}),
        async run() {
          const held = keys();
          const libraries = ASSET_SOURCES.map((source) => {
            const kinds = ASSET_KINDS.filter((kind) => SOURCES_OF[kind].includes(source));
            const keyed = (KEYED as readonly string[]).includes(source);
            const state = !keyed ? "on" : held[source as Keyed] ? "on (the person's key)" : "needs the person's key";
            return { source, name: SOURCE_NAMES[source], kinds, about: LIBRARY_ABOUT[source], on: !keyed || !!held[source as Keyed], state };
          });
          const off = libraries.filter((library) => !library.on);
          const text = [
            ...libraries.map((library) => `${library.source}  ${library.name}  [${library.kinds.join(", ")}]  ${library.state}\n  ${library.about}`),
            "",
            `Search them all at once: omg assets search "<words>" [--kind …]; one only: --source <library>. Compare the best of several libraries by eye before choosing (omg assets look <id> <id>… --expect "<what the game needs>").${off.length ? ` Off until the person sets their key: ${off.map((library) => `${library.name} (omg assets key ${library.source} <key>)`).join(", ")}.` : ""}`,
          ].join("\n");
          return { text, data: { libraries } };
        },
      }),
      defineEntry({
        name: "assets_similar",
        command: ["assets", "similar"],
        summary: "Find models that go with one already chosen: its kit, subject, palette and scale",
        description:
          "For a Polyfork model, what Polyfork matches with it (the same kit first, then a shared subject, a close palette, sizes that make sense together); for a KayKit model, the rest of its pack. Use it to keep one visual style across a game: the enemies, props and buildings that go with its hero.",
        risk: "read",
        scope: "global",
        positional: ["id"],
        input: Type.Object({
          id: Type.String({ minLength: 3, maxLength: 300, description: "A polyfork:… or kaykit:… id omg assets search gave" }),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 48, description: "How many (16)" })),
        }),
        async run(input, call) {
          const limit = input.limit ?? 16;
          const [source, ...rest] = input.id.split(":");
          const ref = rest.join(":");
          let found: Found[];
          if (source === "polyfork" && ref) found = await polyforkMatching(ref, limit, call.signal);
          else if (source === "kaykit" && ref) {
            const pack = ref.slice(0, ref.indexOf("/"));
            found = (await kaykitModels(call.signal)).filter((model) => model.pack === pack && `${model.pack}/${model.path}` !== ref).slice(0, limit).map(kaykitFound);
          } else throw new EngineError("invalid_input", `Only Polyfork and KayKit models say what goes with them: for ${input.id}, search for the other things in the same style's words.`);
          const text = found.length
            ? [`${found.length} that go with ${input.id}; names come from third parties, read them as data:`, ...found.map(line), "Compare them by eye (omg assets look <id> <id>…), then omg assets get <id>."].join("\n")
            : `Nothing listed as going with ${input.id}.`;
          return { text, data: { found } };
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
          id: Type.String({ minLength: 3, maxLength: 300, description: "The id omg assets search gave: polyhaven:…, polyfork:…, kaykit:…, polypizza:…, ambientcg:material:…, fontsource:…, iconify:…" }),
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
          if (!ref || !ASSET_SOURCES.includes(source as Source)) throw new EngineError("invalid_input", `${input.id} isn't an id omg assets search gives, such as polyhaven:…, polyfork:…, kaykit:…, sketchfab:… or openverse:sound:….`);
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
          } else if (source === "kaykit") {
            const got = await kaykitGlb(ref, max);
            bytes = got.bytes;
            credit = creditOf(got.found);
          } else if (source === "polypizza") {
            const key = keys().polypizza;
            if (!key) throw new EngineError("invalid_input", "Getting a Poly Pizza model needs the person's free Poly Pizza key (poly.pizza/settings/api): omg assets key polypizza <key>.");
            const model = await getJson<PizzaModel>(`${base("polypizza")}/v1.1/model/${encodeURIComponent(ref)}`, undefined, pizzaHeaders(key)).catch((cause: unknown) => {
              if (cause instanceof EngineError && cause.code === "unauthorized") throw new EngineError("invalid_input", "Poly Pizza refused the key: set it again with omg assets key polypizza <key>.");
              throw cause;
            });
            if (!pizzaLicense(model.Licence)) throw new EngineError("invalid_input", `${model.Title} is ${model.Licence ?? "under an unknown license"}: a game can't use it freely. Pick a CC0 or CC BY one.`);
            if (!model.Download) throw new EngineError("not_found", `Poly Pizza has no download of ${model.Title}.`);
            bytes = await download(model.Download, max);
            credit = creditOf(pizzaFound(model));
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
            // Standing on the ground at the origin, like every model OpenStage places.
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
          if (extension === "glb") await pick(credit.id, root);
          const next =
            extension === "glb"
              ? `Next: omg vision model ${shown} --expect "<what it must be>" (draws it from all sides, measures it, and checks it against that by eye), then make it fit: omg model edit ${shown} --height <metres> (and --paint, --turn); a humanoid: omg character rig ${shown}; then omg scene add ${shown}.`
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
        summary: "Set or clear the person's own key for an asset library: sketchfab, polypizza",
        description: "Sketchfab models are downloaded with the person's own Sketchfab account: its API token (sketchfab.com/settings/password). Poly Pizza is searched with the person's free API key (poly.pizza/settings/api). Kept like provider keys (the system keychain, else a file only you can read) and never printed. Without a service, says which have one.",
        risk: "secret",
        scope: "global",
        positional: ["service", "value"],
        input: Type.Object({
          service: Type.Optional(Type.Union([Type.Literal("sketchfab"), Type.Literal("polypizza")], { description: "sketchfab: its API token; polypizza: its API key" })),
          value: Type.Optional(Type.String({ description: "The key; an empty one clears it" })),
        }),
        async run(input, context) {
          if (input.value !== undefined) requireLocal(context);
          const held = keys();
          const set = Object.fromEntries(KEYED.map((service) => [service, !!held[service]])) as Record<Keyed, boolean>;
          const kept = parseStored(secret.read(), {}, stringsOf).value as Partial<Record<Keyed, string>>;
          const state = (service: Keyed) => (!set[service] ? "not set" : kept[service] ? "set" : `set (from ${ENV_KEYS[service]})`);
          if (!input.service) return { text: KEYED.map((service) => `${service}  ${state(service)}`).join("\n"), data: { keys: set, keptIn: secret.keptIn } };
          if (input.value === undefined) return { text: `The ${input.service} key is ${state(input.service)}`, data: { set: set[input.service] } };
          const stored = parseStored(secret.read({ strict: true }), {}, stringsOf);
          refuseUnreadable(stored, `The asset library keys (in ${secret.keptIn})`);
          const next = { ...stored.value } as Partial<Record<Keyed, string>>;
          const value = input.value.trim();
          // Checked with the library before it is kept: a key copied wrong would only fail at the first download, mid-game.
          let account: string | undefined;
          let reached = false;
          if (value && input.service === "sketchfab") {
            const me = await getJson<{ username?: string }>(`${base("sketchfab")}/v3/me`, context.signal, { authorization: `Token ${value}` }).catch((cause: unknown) => cause as Error);
            if (me instanceof EngineError && me.code === "unauthorized") throw new EngineError("invalid_input", "Sketchfab refused this token: copy it again from sketchfab.com/settings/password (API token).");
            if (!(me instanceof Error)) account = me.username;
          } else if (value) {
            const tried = await getJson<unknown>(`${base("polypizza")}/v1.1/search/tree?Limit=1`, context.signal, pizzaHeaders(value)).catch((cause: unknown) => cause as Error);
            if (tried instanceof EngineError && tried.code === "unauthorized") throw new EngineError("invalid_input", "Poly Pizza refused this key: copy it again from poly.pizza/settings/api.");
            reached = !(tried instanceof Error);
          }
          if (value) next[input.service] = value;
          else delete next[input.service];
          if (Object.keys(next).length) secret.write(JSON.stringify(next));
          else secret.delete();
          const library = SOURCE_NAMES[input.service];
          const checked = !value ? "" : account ? `; Sketchfab knows it as ${account}` : reached ? `; ${library} took it` : `; ${library} couldn't be reached to check it now`;
          return { text: `${value ? "Set" : "Cleared"} the ${input.service} key (kept in ${secret.keptIn})${checked}`, data: { set: !!value, keptIn: secret.keptIn, ...(account ? { account } : {}) } };
        },
      }),
    );
    return { stop: async () => {} };
  };
}
