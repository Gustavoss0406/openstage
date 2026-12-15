// A starting point with three.js (vendor/three.module.js, no network needed): move the cube with the arrow keys or
// WASD, or hold and drag on a touch screen, and collect the spheres. Replace it with the real game; three.js docs:
// https://threejs.org/docs. For models (.glb), GLTFLoader is in vendor/addons:
// import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
// Objects with a name can be placed in Tibum's scene editor and keep their place by that name (scene.json); give the
// ones people may want to move a name. With a world (`omg world make`), the player walks it: tibum-world.js gives the
// ground's height, what is solid, the start and the sky.
import * as THREE from "three";

/** The world `omg world make` made, or null: then the game is a small arena. */
const world = (await window.__tibumWorld?.ready()) ?? null;
const ARENA = world ? world.size / 2 - 1 : 12;
const heightAt = (x, z) => (world ? window.__tibumWorld.heightAt(x, z) : 0);
const blocked = (x, z) => world !== null && window.__tibumWorld.blocked(x, z, 0.45);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111111);
scene.fog = new THREE.Fog(0x111111, 20, 45);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);

scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(6, 12, 4);
sun.castShadow = true;
sun.name = "Sun";
Object.assign(sun.shadow.camera, { left: -ARENA, right: ARENA, top: ARENA, bottom: -ARENA });
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), new THREE.MeshStandardMaterial({ color: 0x2a2f3a }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
ground.name = "Ground";
const grid = new THREE.GridHelper(ARENA * 2, ARENA * 2, 0x3d4454, 0x3d4454);
grid.name = "Grid";
scene.add(ground, grid);
if (world) {
  // The world brings its own land, sky and light.
  ground.visible = grid.visible = false;
  scene.children.filter((node) => node.isLight).forEach((light) => (light.visible = false));
  window.__tibumWorld.dress(scene, THREE);
}

const player = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x4fc3f7 }));
player.position.y = 0.5;
player.castShadow = true;
player.name = "Player";
const dot = new THREE.Mesh(new THREE.SphereGeometry(0.35, 24, 16), new THREE.MeshStandardMaterial({ color: 0xf5c542, emissive: 0x553300 }));
dot.castShadow = true;
dot.name = "Coin";
scene.add(player, dot);
if (world) {
  const [x, y, z] = world.spawn.position;
  player.position.set(x, y + 0.5, z);
  player.rotation.y = (world.spawn.facing * Math.PI) / 180;
}

let score = 0;
const keys = new Set();
/** Where a finger (or the mouse button) is held down, on the ground; the player heads there. */
let pointer = null;
const raycaster = new THREE.Raycaster();
const scoreText = document.getElementById("score");
const hint = document.getElementById("hint");
hint.textContent = matchMedia("(pointer: coarse)").matches ? "Hold and drag to move" : "Arrow keys or WASD to move";

function placeDot() {
  // Near the player in a world, somewhere it can be reached.
  const reach = world ? 14 : ARENA - 2;
  const centre = world ? player.position : new THREE.Vector3();
  for (let tries = 0; tries < 50; tries++) {
    const x = THREE.MathUtils.clamp(centre.x + (Math.random() * 2 - 1) * reach, -ARENA + 1, ARENA - 1);
    const z = THREE.MathUtils.clamp(centre.z + (Math.random() * 2 - 1) * reach, -ARENA + 1, ARENA - 1);
    dot.position.set(x, heightAt(x, z) + 0.5, z);
    if (!blocked(x, z)) return;
  }
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

function aim(event) {
  const ndc = new THREE.Vector2((event.clientX / innerWidth) * 2 - 1, -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  pointer = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -player.position.y + 0.5), new THREE.Vector3()) ?? pointer;
}

function update(seconds) {
  const direction = new THREE.Vector3((keys.has("ArrowRight") || keys.has("KeyD")) - (keys.has("ArrowLeft") || keys.has("KeyA")), 0, (keys.has("ArrowDown") || keys.has("KeyS")) - (keys.has("ArrowUp") || keys.has("KeyW")));
  if (pointer) {
    const toward = new THREE.Vector3(pointer.x - player.position.x, 0, pointer.z - player.position.z);
    // Stop under the finger instead of shaking around it.
    if (toward.length() > 0.15) direction.copy(toward);
  }
  if (direction.lengthSq()) {
    hint.style.display = "none";
    direction.normalize().multiplyScalar(8 * seconds);
    player.rotation.y = Math.atan2(direction.x, direction.z);
    // Slide along what is solid: each axis moves on its own if it can.
    const { x, z } = player.position;
    if (!blocked(x + direction.x, z)) player.position.x = THREE.MathUtils.clamp(x + direction.x, -ARENA + 0.5, ARENA - 0.5);
    if (!blocked(player.position.x, z + direction.z)) player.position.z = THREE.MathUtils.clamp(z + direction.z, -ARENA + 0.5, ARENA - 0.5);
  }
  // On the ground wherever it is, also where the scene editor put it.
  if (world) player.position.y = heightAt(player.position.x, player.position.z) + 0.5;
  dot.position.y = heightAt(dot.position.x, dot.position.z) + 0.5 + Math.sin(performance.now() / 300) * 0.15;
  if (player.position.distanceTo(dot.position) < 0.9) {
    score += 1;
    scoreText.textContent = `Score ${score}`;
    placeDot();
  }
  // Steeper over a world, so roofs and trees don't come between the camera and the player.
  camera.position.set(player.position.x, player.position.y + (world ? 14 : 10), player.position.z + (world ? 7 : 9));
  camera.lookAt(player.position);
}

const timer = new THREE.Timer();
renderer.setAnimationLoop((now) => {
  timer.update(now);
  update(Math.min(timer.getDelta(), 0.1));
  renderer.render(scene, camera);
});

addEventListener("keydown", (event) => keys.add(event.code));
addEventListener("keyup", (event) => keys.delete(event.code));
renderer.domElement.addEventListener("pointerdown", (event) => {
  renderer.domElement.setPointerCapture(event.pointerId);
  aim(event);
});
renderer.domElement.addEventListener("pointermove", (event) => pointer && aim(event));
for (const type of ["pointerup", "pointercancel"]) renderer.domElement.addEventListener(type, () => (pointer = null));
addEventListener("resize", resize);
resize();
placeDot();

// What `omg play` reports as the game's state.
window.__TIBUM_PLAYTEST__ = () => ({ score, player: { x: +player.position.x.toFixed(2), z: +player.position.z.toFixed(2) } });
