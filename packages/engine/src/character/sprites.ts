// A 3D model as 2D sprites (docs/decisions.md, "2D games draw their sprites from 3D models"): a sprite sheet, one row per
// clip, each frame the model drawn from the side with an orthographic camera on a transparent background, all in one
// frame so it never jumps or grows between frames. A 2D game gets every model the open libraries have, animated by
// the clips OpenStage gives a prepared character, instead of drawing its own.
import { EngineError } from "../core/errors.ts";
import { IMPORT_MAP, inThree } from "./three.ts";

/** Where the camera stands, in degrees about the model from its front (+Z) toward its left (+X). */
export const SPRITE_VIEWS = { right: 270, left: 90, front: 0, back: 180, "front-right": 315, "front-left": 45 } as const;
export type SpriteView = keyof typeof SPRITE_VIEWS;

export interface SpritePlan {
  /** Clips by name and how many frames each; a row "rest" (one frame) when the model has none. */
  rows: { clip?: string; name: string; seconds: number; frames: number; loop: boolean }[];
  /** Each frame's side in pixels. */
  size: number;
  /** Draw at this many pixels a side, then scale up with sharp pixels: pixel art. */
  pixel?: number;
  view: number;
  /** From slightly above (a top-down or isometric look) rather than level. */
  tilt: number;
}

const PAGE = (plan: SpritePlan) => `<!doctype html>
<html><head><meta charset="utf-8">${IMPORT_MAP}
<script id="plan" type="application/json">${JSON.stringify(plan).replace(/</g, "\\u003c")}</script>
</head><body>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
const plan = JSON.parse(document.getElementById("plan").textContent);
const draw = plan.pixel ?? plan.size;
const columns = Math.max(...plan.rows.map((row) => row.frames));
const renderer = new THREE.WebGLRenderer({ antialias: !plan.pixel, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(draw, draw);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
// Metal shows what it reflects: a bright room, or dark armour reads as a black shape on a game's background.
scene.environmentIntensity = 1.1;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.2));
// Lit from where the camera is, as a sprite is seen: a key light from the front and above, a fill from the other
// side, a rim from behind so the outline reads on any background. Placed once the camera is.
const key = new THREE.DirectionalLight(0xffffff, 2.6);
const fill = new THREE.DirectionalLight(0xffffff, 0.9);
const rim = new THREE.DirectionalLight(0xffffff, 1.4);
scene.add(key, fill, rim, key.target, fill.target, rim.target);
const sheet = document.createElement("canvas");
sheet.width = columns * plan.size;
sheet.height = plan.rows.length * plan.size;
const out = sheet.getContext("2d");
out.imageSmoothingEnabled = !plan.pixel;
try {
  const gltf = await new GLTFLoader().loadAsync("/model.glb");
  const model = gltf.scene;
  scene.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const rest = () => model.traverse((node) => node.isSkinnedMesh && node.skeleton.pose());
  const pose = (row, frame) => {
    mixer.stopAllAction();
    rest();
    const clip = row.clip && gltf.animations.find((each) => each.name === row.clip);
    if (clip) {
      mixer.clipAction(clip).reset().play();
      // A loop's frames split it evenly, so the last leads back into the first; a one-shot ends on its last pose.
      mixer.setTime(row.loop ? (row.seconds * frame) / row.frames : (row.seconds * frame) / Math.max(row.frames - 1, 1));
    }
    model.updateMatrixWorld(true);
  };
  // One frame for every pose: the box around all of them, as the camera sees it.
  const angle = (plan.view * Math.PI) / 180;
  const tilt = (plan.tilt * Math.PI) / 180;
  const eye = new THREE.Vector3(Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), Math.cos(angle) * Math.cos(tilt));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  const box = new THREE.Box3();
  for (const row of plan.rows) for (let frame = 0; frame < row.frames; frame++) {
    pose(row, frame);
    box.union(new THREE.Box3().setFromObject(model, true));
  }
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  camera.position.copy(centre).addScaledVector(eye, radius * 4);
  camera.lookAt(centre);
  const side = new THREE.Vector3().crossVectors(eye, new THREE.Vector3(0, 1, 0)).normalize();
  const light = (lamp, direction) => {
    lamp.position.copy(centre).addScaledVector(direction.normalize(), radius * 4);
    lamp.target.position.copy(centre);
  };
  light(key, eye.clone().addScaledVector(side, 0.5).add(new THREE.Vector3(0, 0.8, 0)));
  light(fill, eye.clone().addScaledVector(side, -0.8).add(new THREE.Vector3(0, 0.2, 0)));
  light(rim, eye.clone().negate().add(new THREE.Vector3(0, 0.6, 0)));
  camera.updateMatrixWorld(true);
  // The box's corners on the screen give the frame: square, with a little room, its feet on the same line.
  const view = new THREE.Matrix4().copy(camera.matrixWorldInverse);
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const point = new THREE.Vector3(x, y, z).applyMatrix4(view);
    left = Math.min(left, point.x); right = Math.max(right, point.x); bottom = Math.min(bottom, point.y); top = Math.max(top, point.y);
  }
  const half = (Math.max(right - left, top - bottom) / 2) * 1.04;
  const middle = (left + right) / 2;
  camera.left = middle - half; camera.right = middle + half;
  camera.bottom = bottom - half * 0.02; camera.top = bottom - half * 0.02 + half * 2;
  camera.near = 0.01; camera.far = radius * 8;
  camera.updateProjectionMatrix();
  plan.rows.forEach((row, line) => {
    for (let frame = 0; frame < row.frames; frame++) {
      pose(row, frame);
      renderer.render(scene, camera);
      out.drawImage(renderer.domElement, 0, 0, draw, draw, frame * plan.size, line * plan.size, plan.size, plan.size);
    }
  });
  const blob = await new Promise((resolve) => sheet.toBlob(resolve, "image/png"));
  await fetch("/out", { method: "POST", body: blob });
  window.__done = { width: sheet.width, height: sheet.height };
} catch (cause) {
  window.__done = { error: String(cause && cause.message || cause) };
}
</script></body></html>`;

/** Draws a .glb's sprite sheet as a PNG, transparent around the model. */
export async function sprites(bytes: Uint8Array, plan: SpritePlan): Promise<{ png: Uint8Array; width: number; height: number }> {
  const { posted, done } = await inThree(PAGE(plan), {
    what: "draw the sprites",
    file: async (where) => (where === "/model.glb" ? bytes : undefined),
    timeoutMs: 180_000,
  });
  if (!posted?.byteLength) throw new EngineError("failed", "three.js drew no sprite sheet.");
  return { png: posted, width: done.width as number, height: done.height as number };
}
