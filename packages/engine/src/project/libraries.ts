// The game libraries OpenStage carries, for `omg project library`, the scene editor and character previews: each a
// map of project path → package file (`<package>/<file>`). Libraries travel with the project so a game runs and ships
// without the network or a build step. A packaged engine has no node_modules: scripts/package.ts puts each file under
// libraries/<package>/<file> beside the bundle.
import { access, copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { EngineError } from "../core/errors.ts";

export const LIBRARIES: Record<string, Record<string, string>> = {
  phaser: { "vendor/phaser.js": "phaser/dist/phaser.esm.min.js" },
  three: {
    "vendor/three.module.js": "three/build/three.module.js",
    "vendor/three.core.js": "three/build/three.core.js",
    "vendor/addons/loaders/GLTFLoader.js": "three/examples/jsm/loaders/GLTFLoader.js",
    "vendor/addons/controls/OrbitControls.js": "three/examples/jsm/controls/OrbitControls.js",
    "vendor/addons/controls/TransformControls.js": "three/examples/jsm/controls/TransformControls.js",
    "vendor/addons/utils/BufferGeometryUtils.js": "three/examples/jsm/utils/BufferGeometryUtils.js",
    "vendor/addons/utils/SkeletonUtils.js": "three/examples/jsm/utils/SkeletonUtils.js",
  },
};

/** What OpenStage's own pages (model tools, sprites, the scene editor) load of three.js as "three/addons/…". */
export const PAGE_ADDONS = [
  "controls/OrbitControls.js",
  "controls/TransformControls.js",
  "environments/RoomEnvironment.js",
  "exporters/GLTFExporter.js",
  "loaders/3MFLoader.js",
  "loaders/ColladaLoader.js",
  "loaders/FBXLoader.js",
  "loaders/GLTFLoader.js",
  "loaders/MTLLoader.js",
  "loaders/OBJLoader.js",
  "loaders/PLYLoader.js",
  "loaders/STLLoader.js",
  "loaders/TGALoader.js",
];

/** Every package file a packaged engine carries: the libraries, and the pages' addons with all they import in turn. `read`: a package file's text. */
export function carriedFiles(read: (spec: string) => string): string[] {
  const carried = new Set(Object.values(LIBRARIES).flatMap((files) => Object.values(files)));
  const follow = (spec: string) => {
    carried.add(spec);
    for (const [, from] of read(spec).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const next = path.posix.join(path.posix.dirname(spec), from!);
      if (!carried.has(next)) follow(next);
    }
  };
  for (const addon of PAGE_ADDONS) follow(`three/examples/jsm/${addon}`);
  return [...carried].sort();
}

/** Where a packaged engine carries the library files. */
const CARRIED = path.join(import.meta.dirname, "libraries");

/**
 * Default `.gitignore` written for new projects. Uses an allowlist under `.tibum/*` so canvas boards and
 * generated/imported media travel with Git while local checkpoints, chats, playtests, browser shots, jobs, trash,
 * share state, and any future internal folders stay ignored.
 */
export const DEFAULT_GITIGNORE = [
  ".tibum/*",
  "!.tibum/canvas/",
  "!.tibum/media/",
  "!.tibum/assets.json",
  ".tmp/",
  "node_modules/",
  "dist/",
  ".DS_Store",
  ".env",
  ".env.*",
  "!.env.example",
  "",
].join("\n");

const exists = (file: string) => access(file).then(() => true, () => false);

/** The library file `spec` (`<package>/<file>`): installed, looked up as Node finds packages, or carried by the package. */
export async function libraryFile(spec: string): Promise<string | undefined> {
  for (let folder = import.meta.dirname; ; folder = path.dirname(folder)) {
    const candidate = path.join(folder, "node_modules", spec);
    if (await exists(candidate)) return candidate;
    if (path.dirname(folder) === folder) break;
  }
  const carried = path.join(CARRIED, spec);
  return (await exists(carried)) ? carried : undefined;
}

/**
 * Copies library `name` into the project at `root`; gives the paths it wrote there. All files are found before any is
 * copied, so a missing one leaves nothing half made.
 */
export async function copyLibrary(name: string, root: string): Promise<string[]> {
  const files: [string, string][] = [];
  for (const [target, spec] of Object.entries(LIBRARIES[name] ?? {})) {
    const source = await libraryFile(spec);
    if (!source) throw new EngineError("unavailable", `This installation came without ${name} (${spec}).`);
    files.push([target, source]);
  }
  for (const [target, source] of files) {
    await mkdir(path.dirname(path.join(root, target)), { recursive: true });
    await copyFile(source, path.join(root, target));
  }
  return files.map(([target]) => target);
}
