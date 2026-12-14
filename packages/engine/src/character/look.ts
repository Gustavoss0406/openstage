// A model drawn for an agent to look at (docs/decisions.md, "Agents see the models they make"): one picture, the model
// at rest from four sides and each clip at four moments, on a ground grid, drawn by three.js in the headless browser
// playtests use. Agents that read pictures check a rig, a facing or a clip by eye, as a person would.
import { readFile } from "node:fs/promises";
import { EngineError } from "../core/errors.ts";
import { closeBrowser, launchBrowser } from "../preview/browser.ts";
import { libraryFile } from "../project/templates.ts";

const ORIGIN = "http://look.tibum";
const CELL = 256;
const LABEL = 22;
/** Where the camera stands for each view, in degrees about the model from its front (+Z), toward its left (+X). */
export const VIEWS = { front: 0, "front-left": 40, left: 90, back: 180 } as const;
// Off the quarters, so a short cycle inside a clip (a wave's hand) isn't caught at the same point each time.
export const MOMENTS = [0, 0.2, 0.45, 0.7];

export interface LookRow {
  clip?: string;
  cells: { label: string; view: number; time?: number }[];
}

const PAGE = (plan: unknown) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
  body { margin: 0; background: #e9ecef; font: 13px/1 system-ui, sans-serif; color: #212529; }
  .label { position: absolute; height: ${LABEL}px; display: flex; align-items: center; justify-content: center; width: ${CELL}px; }
  canvas { position: absolute; left: 0; }
</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/addons/"}}</script>
<script id="plan" type="application/json">${JSON.stringify(plan).replace(/</g, "\\u003c")}</script>
</head><body>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const plan = JSON.parse(document.getElementById("plan").textContent);
const columns = 4;
const width = columns * ${CELL};
const height = plan.rows.length * (${CELL} + ${LABEL});
const canvas = document.createElement("canvas");
document.body.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(width, height);
renderer.setClearColor(0xe9ecef);
renderer.setScissorTest(true);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(2, 4, 3);
scene.add(sun);
const back = new THREE.DirectionalLight(0xffffff, 1.2);
back.position.set(-2, 3, -4);
scene.add(back);
try {
  const gltf = await new GLTFLoader().loadAsync("/model.glb");
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const tall = Math.max(size.y, size.x, size.z, 1e-3);
  const grid = new THREE.GridHelper(tall * 2, 8, 0x495057, 0xadb5bd);
  grid.position.y = box.min.y;
  scene.add(grid);
  const camera = new THREE.PerspectiveCamera(35, 1, tall / 100, tall * 20);
  const distance = (tall * 0.75) / Math.tan((35 * Math.PI) / 360);
  const mixer = new THREE.AnimationMixer(model);
  const rest = () => model.traverse((node) => node.isSkinnedMesh && node.skeleton.pose());
  plan.rows.forEach((row, line) => {
    const clip = row.clip && gltf.animations.find((each) => each.name === row.clip);
    row.cells.forEach((cell, column) => {
      mixer.stopAllAction();
      rest();
      if (clip) {
        mixer.clipAction(clip).reset().play();
        mixer.setTime(cell.time);
      }
      model.updateMatrixWorld(true);
      const angle = (cell.view * Math.PI) / 180;
      camera.position.set(centre.x + Math.sin(angle) * distance, centre.y + tall * 0.12, centre.z + Math.cos(angle) * distance);
      camera.lookAt(centre.x, centre.y, centre.z);
      const top = line * (${CELL} + ${LABEL}) + ${LABEL};
      const y = height - top - ${CELL};
      renderer.setViewport(column * ${CELL}, y, ${CELL}, ${CELL});
      renderer.setScissor(column * ${CELL}, y, ${CELL}, ${CELL});
      renderer.render(scene, camera);
      const label = document.createElement("div");
      label.className = "label";
      label.style.left = column * ${CELL} + "px";
      label.style.top = line * (${CELL} + ${LABEL}) + "px";
      label.textContent = cell.label;
      document.body.appendChild(label);
    });
  });
  window.__looked = { width, height };
} catch (cause) {
  window.__looked = { error: String(cause && cause.message || cause) };
}
</script></body></html>`;

/** Which rows a look draws: the model at rest, then each clip asked for (all of them, eight at most, by default). */
export function lookRows(clips: { name: string; seconds: number; loop?: boolean }[], wanted?: string[]): LookRow[] {
  const chosen = wanted?.length ? wanted.map((name) => clips.find((clip) => clip.name === name) ?? missing(name)) : clips.slice(0, 8);
  function missing(name: string): never {
    throw new EngineError("not_found", `The model has no clip ${name}; it has ${clips.map((clip) => clip.name).join(", ") || "none"}.`);
  }
  return [
    { cells: Object.entries(VIEWS).map(([label, view]) => ({ label: `rest, ${label}`, view })) },
    ...chosen.map((clip) => ({
      clip: clip.name,
      cells: MOMENTS.map((share) => {
        const time = Math.round(clip.seconds * share * 100) / 100;
        return { label: `${clip.name} ${time}s`, view: VIEWS["front-left"], time };
      }),
    })),
  ];
}

/** Draws the rows of a .glb's look as a PNG. */
export async function look(bytes: Uint8Array, rows: LookRow[]): Promise<Uint8Array> {
  const files: Record<string, string> = {
    "/three/three.module.js": "three/build/three.module.js",
    "/three/three.core.js": "three/build/three.core.js",
    "/three/addons/loaders/GLTFLoader.js": "three/examples/jsm/loaders/GLTFLoader.js",
    "/three/addons/utils/BufferGeometryUtils.js": "three/examples/jsm/utils/BufferGeometryUtils.js",
    "/three/addons/utils/SkeletonUtils.js": "three/examples/jsm/utils/SkeletonUtils.js",
  };
  const served = new Map<string, Uint8Array>();
  for (const [route, spec] of Object.entries(files)) {
    const file = await libraryFile(spec);
    if (!file) throw new EngineError("unavailable", `This installation has no ${spec} to draw models with.`);
    served.set(route, await readFile(file));
  }
  const browser = await launchBrowser();
  try {
    const problems: string[] = [];
    const page = await browser.newPage({ viewport: { width: 4 * CELL, height: rows.length * (CELL + LABEL) }, deviceScaleFactor: 1 });
    await page.route(`${ORIGIN}/**`, async (route) => {
      const where = new URL(route.request().url()).pathname;
      if (where === "/") return route.fulfill({ contentType: "text/html", body: PAGE({ rows }) });
      if (where === "/model.glb") return route.fulfill({ contentType: "model/gltf-binary", body: Buffer.from(bytes) });
      const file = served.get(where);
      if (file) return route.fulfill({ contentType: "text/javascript", body: Buffer.from(file) });
      if (where !== "/favicon.ico") problems.push(`${where} isn't there`);
      return route.fulfill({ status: 404, body: "" });
    });
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && !message.text().startsWith("Failed to load resource") && problems.push(message.text()));
    await page.goto(`${ORIGIN}/`);
    const done = (await (await page.waitForFunction("window.__looked", undefined, { timeout: 30_000 }).catch(() => {
      throw new EngineError("failed", `three.js didn't draw the model${problems.length ? `: ${problems.join("; ")}` : ""}.`);
    })).jsonValue()) as { error?: string };
    if (done.error) throw new EngineError("failed", `three.js couldn't draw the model: ${done.error}`);
    return new Uint8Array(await page.screenshot({ type: "png" }));
  } finally {
    await closeBrowser(browser);
  }
}
