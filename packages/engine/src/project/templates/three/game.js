// A starting point with three.js (vendor/three.module.js, no network needed): walk the robot with the arrow keys or
// WASD, or hold and drag on a touch screen, and collect the coins. The robot is a model, models/robot.glb, loaded with
// GLTFLoader and animated with its clips (Idle and Walk) through THREE.AnimationMixer: the real game's characters,
// enemies and props come the same way, from `omg assets search` / `omg assets get` or `omg model`, and `omg check`
// lists the project's models and where code still stands in for them. Replace it with the real game; three.js docs:
// https://threejs.org/docs
// Objects with a name can be placed in OpenStage's scene editor and keep their place by that name (scene.json); give the
// ones people may want to move a name.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const ARENA = 12;
const COINS = 5;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd8ea);
scene.fog = new THREE.Fog(0x9fd8ea, 22, 48);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);

scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6b4a, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, 12, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.name = "Sun";
Object.assign(sun.shadow.camera, { left: -ARENA, right: ARENA, top: ARENA, bottom: -ARENA });
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), new THREE.MeshStandardMaterial({ color: 0x86b86b }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
ground.name = "Ground";
const grid = new THREE.GridHelper(ARENA * 2, ARENA * 2, 0x75a75c, 0x75a75c);
grid.name = "Grid";
scene.add(ground, grid);

// The robot goes in this group when it has loaded; the group moves and turns.
const player = new THREE.Group();
player.name = "Player";
scene.add(player);
const clips = {};
let mixer = null;
let playing = null;
let moving = false;
let failed = "";
const hint = document.getElementById("hint");
new GLTFLoader().load(
  "models/robot.glb",
  (gltf) => {
    gltf.scene.traverse((part) => (part.castShadow = !!part.isMesh));
    player.add(gltf.scene);
    mixer = new THREE.AnimationMixer(gltf.scene);
    for (const clip of gltf.animations) clips[clip.name] = mixer.clipAction(clip);
    play("Idle");
  },
  undefined,
  // A missing or broken model is said on screen and in the playtest, not left as an empty field.
  (error) => {
    failed = `Couldn't load models/robot.glb: ${error.message ?? error}`;
    hint.textContent = failed;
    hint.style.display = "block";
    console.error(failed);
  },
);

/** Fades to the clip by that name, if the model has it. */
function play(name) {
  const next = clips[name];
  if (!next || next === playing) return;
  next.reset().fadeIn(0.2).play();
  playing?.fadeOut(0.2);
  playing = next;
}

// The coins: one shape shared by all, each spinning where it was put.
const coinShape = new THREE.CylinderGeometry(0.4, 0.4, 0.1, 24).rotateX(Math.PI / 2);
const gold = new THREE.MeshStandardMaterial({ color: 0xf5c542, emissive: 0x6b4500, metalness: 0.15, roughness: 0.35 });
const coins = Array.from({ length: COINS }, (_, index) => {
  const coin = new THREE.Mesh(coinShape, gold);
  coin.castShadow = true;
  coin.name = `Coin ${index + 1}`;
  scene.add(coin);
  return coin;
});

let score = 0;
const keys = new Set();
/** Where a finger (or the mouse button) is held down, on the ground; the player heads there. */
let pointer = null;
const raycaster = new THREE.Raycaster();
const scoreText = document.getElementById("score");
hint.textContent = matchMedia("(pointer: coarse)").matches ? "Hold and drag to move" : "Arrow keys or WASD to move";

/** Puts a coin 3 to 9 away from the robot, so it is near enough to see, and inside the arena. */
function place(coin) {
  const angle = Math.random() * Math.PI * 2;
  const away = 3 + Math.random() * 6;
  const limit = ARENA - 1.5;
  coin.position.set(THREE.MathUtils.clamp(player.position.x + Math.cos(angle) * away, -limit, limit), 0.6, THREE.MathUtils.clamp(player.position.z + Math.sin(angle) * away, -limit, limit));
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

function aim(event) {
  const ndc = new THREE.Vector2((event.clientX / innerWidth) * 2 - 1, -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  pointer = raycaster.intersectObject(ground)[0]?.point ?? pointer;
}

function update(seconds, now) {
  const direction = new THREE.Vector3((keys.has("ArrowRight") || keys.has("KeyD")) - (keys.has("ArrowLeft") || keys.has("KeyA")), 0, (keys.has("ArrowDown") || keys.has("KeyS")) - (keys.has("ArrowUp") || keys.has("KeyW")));
  if (pointer) {
    const toward = new THREE.Vector3(pointer.x - player.position.x, 0, pointer.z - player.position.z);
    // Stop under the finger instead of shaking around it.
    if (toward.length() > 0.15) direction.copy(toward);
  }
  moving = direction.lengthSq() > 0;
  play(moving ? "Walk" : "Idle");
  mixer?.update(seconds);
  if (moving) {
    if (!failed) hint.style.display = "none";
    direction.normalize().multiplyScalar(6 * seconds);
    player.position.add(direction);
    player.position.clamp(new THREE.Vector3(-ARENA + 0.5, 0, -ARENA + 0.5), new THREE.Vector3(ARENA - 0.5, 0, ARENA - 0.5));
    player.rotation.y = Math.atan2(direction.x, direction.z);
  }
  for (const [index, coin] of coins.entries()) {
    coin.rotation.y = (now / 400 + index) % (Math.PI * 2);
    coin.position.y = 0.6 + Math.sin(now / 300 + index) * 0.12;
    if (Math.hypot(player.position.x - coin.position.x, player.position.z - coin.position.z) > 0.8) continue;
    score += 1;
    scoreText.textContent = `Coins ${score}`;
    place(coin);
  }
  camera.position.set(player.position.x, 6, player.position.z + 7.5);
  camera.lookAt(player.position.x, 0.8, player.position.z);
}

const timer = new THREE.Timer();
renderer.setAnimationLoop((now) => {
  timer.update(now);
  update(Math.min(timer.getDelta(), 0.1), now);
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
scoreText.textContent = "Coins 0";
coins.forEach(place);

// What `omg play` reports as the game's state.
window.__TIBUM_PLAYTEST__ = () => ({ score, loaded: !!mixer, animations: Object.keys(clips), moving, player: { x: +player.position.x.toFixed(2), z: +player.position.z.toFixed(2) }, ...(failed ? { failed } : {}) });
