// Any model a person has, as the .glb the rest of OpenStage works with (docs/decisions.md, "Agents see the models they
// make"): three.js's own loaders read it in the headless browser, with what it loads beside it (an .obj's .mtl,
// textures), and its exporter writes one .glb with everything inside. What the model turned out to be is told back.
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { EngineError } from "../core/errors.ts";
import { IMPORT_MAP, inThree } from "./three.ts";

/** The formats `omg model import` reads, by extension. */
export const FORMATS = ["glb", "gltf", "fbx", "obj", "dae", "stl", "ply", "3mf"] as const;

export interface Imported {
  glb: Uint8Array;
  meshes: number;
  materials: number;
  bones: number;
  clips: string[];
  /** Width (x), height (y) and depth (z) in metres, after scaling. */
  size: [number, number, number];
  /** Files the model asked for that weren't beside it. */
  missing: string[];
}

const PAGE = (plan: { name: string; format: string; mtl?: string; scale: number }) => `<!doctype html>
<html><head><meta charset="utf-8">${IMPORT_MAP}
<script id="plan" type="application/json">${JSON.stringify(plan).replace(/</g, "\\u003c")}</script>
</head><body><script type="module">
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
const plan = JSON.parse(document.getElementById("plan").textContent);
const missing = new Set();
const manager = new THREE.LoadingManager();
const settled = new Promise((resolve) => (manager.onLoad = resolve));
manager.onError = (url) => missing.add(decodeURIComponent(new URL(url, location.href).pathname.replace(/^\\/model\\//, "")));
const url = "/model/" + encodeURIComponent(plan.name);
async function load() {
  switch (plan.format) {
    case "glb":
    case "gltf": {
      const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
      const gltf = await new GLTFLoader(manager).loadAsync(url);
      return { root: gltf.scene, animations: gltf.animations };
    }
    case "fbx": {
      const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
      const { TGALoader } = await import("three/addons/loaders/TGALoader.js");
      manager.addHandler(/\\.tga$/i, new TGALoader(manager));
      const root = await new FBXLoader(manager).loadAsync(url);
      return { root, animations: root.animations };
    }
    case "obj": {
      const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
      const loader = new OBJLoader(manager);
      if (plan.mtl) {
        const { MTLLoader } = await import("three/addons/loaders/MTLLoader.js");
        const materials = await new MTLLoader(manager).loadAsync("/model/" + encodeURIComponent(plan.mtl));
        materials.preload();
        loader.setMaterials(materials);
      }
      return { root: await loader.loadAsync(url), animations: [] };
    }
    case "dae": {
      const { ColladaLoader } = await import("three/addons/loaders/ColladaLoader.js");
      const { TGALoader } = await import("three/addons/loaders/TGALoader.js");
      manager.addHandler(/\\.tga$/i, new TGALoader(manager));
      const collada = await new ColladaLoader(manager).loadAsync(url);
      return { root: collada.scene, animations: collada.scene.animations ?? [] };
    }
    case "3mf": {
      const { ThreeMFLoader } = await import("three/addons/loaders/3MFLoader.js");
      return { root: await new ThreeMFLoader(manager).loadAsync(url), animations: [] };
    }
    default: {
      // STL and PLY are a bare surface: it is given a plain material, and its colours when it has them.
      const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
      const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js");
      const geometry = await (plan.format === "stl" ? new STLLoader(manager) : new PLYLoader(manager)).loadAsync(url);
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color: 0xbfbfbf, vertexColors: Boolean(geometry.attributes.color), roughness: 0.8 });
      const root = new THREE.Group();
      root.add(new THREE.Mesh(geometry, material));
      return { root, animations: [] };
    }
  }
}
try {
  const { root, animations } = await load();
  await settled;
  const scene = new THREE.Scene();
  root.scale.multiplyScalar(plan.scale);
  scene.add(root);
  scene.updateMatrixWorld(true);
  let meshes = 0;
  const materials = new Set();
  const bones = new Set();
  scene.traverse((node) => {
    if (node.isMesh) {
      meshes += 1;
      for (const material of [node.material].flat()) {
        materials.add(material);
        // A texture whose picture wasn't there is left off, rather than failing the whole model.
        for (const [key, value] of Object.entries(material))
          if (value && value.isTexture && !(value.image && (value.image.width || value.image.data))) material[key] = null;
      }
    }
    if (node.isSkinnedMesh) for (const bone of node.skeleton.bones) bones.add(bone);
  });
  const size = new THREE.Box3().setFromObject(scene, true).getSize(new THREE.Vector3());
  const glb = await new GLTFExporter().parseAsync(scene.children.length === 1 ? scene.children[0] : scene, { binary: true, animations, onlyVisible: false });
  await fetch("/out", { method: "POST", body: glb });
  window.__done = { meshes, materials: materials.size, bones: bones.size, clips: animations.map((clip) => clip.name), size: size.toArray(), missing: [...missing] };
} catch (cause) {
  window.__done = { error: String((cause && cause.message) || cause) };
}
</script></body></html>`;

/** Reads `file` (one of FORMATS) and what it loads from its folder, scales it by `scale`, and writes it as a .glb. */
export async function importModel(file: string, scale = 1): Promise<Imported> {
  const format = path.extname(file).slice(1).toLowerCase();
  if (!FORMATS.includes(format as (typeof FORMATS)[number])) throw new EngineError("invalid_input", `OpenStage can't read .${format} models; it reads ${FORMATS.map((each) => `.${each}`).join(", ")}.`);
  const folder = await realpath(path.dirname(file));
  const name = path.basename(file);
  await readFile(file).catch((cause: NodeJS.ErrnoException) => {
    throw cause.code === "ENOENT" ? new EngineError("not_found", `There is no ${file}.`) : cause;
  });
  // An .obj names its materials' file inside; the one beside it with its own name is what's usually meant.
  const mtl = format === "obj" ? ((await readFile(file, "utf8")).match(/^mtllib\s+(.+?)\s*$/m)?.[1] ?? undefined) : undefined;
  const run = await inThree(PAGE({ name, format, ...(mtl ? { mtl } : {}), scale }), {
    what: `read ${name}`,
    // Only files in the model's folder, or below it, are served: a model can't make the page read anything else.
    file: async (where) => {
      if (!where.startsWith("/model/")) return undefined;
      const wanted = path.resolve(folder, where.slice(7));
      const found = await realpath(wanted).catch(() => undefined);
      return found && (found === folder || found.startsWith(folder + path.sep)) ? readFile(found).catch(() => undefined) : undefined;
    },
    timeoutMs: 120_000,
  });
  if (!run.posted?.length) throw new EngineError("failed", `three.js read ${name} but wrote no .glb.`);
  const done = run.done as Omit<Imported, "glb">;
  return { ...done, size: done.size.map((each) => Math.round(each * 100) / 100) as Imported["size"], glb: run.posted };
}
