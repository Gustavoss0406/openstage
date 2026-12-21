// A starting point drawn with the browser's canvas, no library: walk the field with the arrow keys or WASD (or hold
// and drag on a touch screen) and collect the coins around the stones. The art is in assets/ (hero.png: three 32×32
// frames, idle and two steps; field.png: two grass tiles; tiles.png: grass, dirt, stone and coin). Replace it with the
// real game, and its art with pictures from `omg assets search` or `omg model sprites` (the OpenStage Skill says how).
const canvas = document.getElementById("game");
const context = canvas.getContext("2d");
const TILE = 32;
const COINS = 8;
const keys = new Set();
/** Where a finger (or the mouse button) is held down; the player heads there. */
let pointer = null;
let moved = false;
const player = { x: 0, y: 0, size: 32, speed: 220, facing: 1, walking: 0 };
let coins = [];
let stones = [];
let score = 0;
let failed = "";

/** Loads every picture before the game starts; a missing one is said on screen, not left as an empty field. */
function loadImages(files) {
  return Promise.all(
    Object.entries(files).map(
      ([name, file]) =>
        new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve([name, image]);
          image.onerror = () => reject(new Error(`Couldn't load ${file}`));
          image.src = file;
        }),
    ),
  ).then(Object.fromEntries);
}

const touches = (a, b, gap = 0) => Math.abs(a.x - b.x) < TILE - gap && Math.abs(a.y - b.y) < TILE - gap;

/** A free place on the field, away from the player and the stones; `clear`: off the player's row and column too. */
function freeSpot(clear = false) {
  for (let tries = 0; tries < 50; tries++) {
    const spot = { x: TILE + Math.floor(Math.random() * (canvas.width / TILE - 2)) * TILE, y: TILE * 2 + Math.floor(Math.random() * (canvas.height / TILE - 3)) * TILE };
    const inLine = Math.abs(spot.x - player.x) < TILE || Math.abs(spot.y - player.y) < TILE;
    if (!stones.some((stone) => touches(stone, spot)) && !touches(player, spot, -TILE) && !(clear && inLine)) return spot;
  }
  return { x: TILE, y: TILE * 2 };
}

function layOut() {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  player.x = Math.min(player.x || canvas.width / 2 - TILE / 2, canvas.width - TILE);
  player.y = Math.min(player.y || canvas.height / 2 - TILE / 2, canvas.height - TILE);
  // The stones leave the player's row and column open, so the first steps in any direction go somewhere.
  stones = [];
  stones = Array.from({ length: Math.max(4, Math.round((canvas.width * canvas.height) / 90000)) }, () => freeSpot(true));
  coins = Array.from({ length: COINS }, () => freeSpot());
}

function update(seconds) {
  let dx = (keys.has("ArrowRight") || keys.has("KeyD")) - (keys.has("ArrowLeft") || keys.has("KeyA"));
  let dy = (keys.has("ArrowDown") || keys.has("KeyS")) - (keys.has("ArrowUp") || keys.has("KeyW"));
  if (pointer) {
    const towardX = pointer.x - (player.x + TILE / 2);
    const towardY = pointer.y - (player.y + TILE / 2);
    const distance = Math.hypot(towardX, towardY);
    // Stop under the finger instead of shaking around it.
    if (distance > 4) [dx, dy] = [towardX / distance, towardY / distance];
  }
  const length = Math.hypot(dx, dy) || 1;
  if (dx || dy) moved = true;
  if (dx) player.facing = Math.sign(dx);
  player.walking = dx || dy ? player.walking + seconds : 0;
  // Each axis on its own, so the player slides along a stone instead of sticking to it.
  for (const axis of ["x", "y"]) {
    const before = player[axis];
    const limit = axis === "x" ? canvas.width - TILE : canvas.height - TILE;
    player[axis] = Math.min(Math.max(before + ((axis === "x" ? dx : dy) / length) * player.speed * seconds, 0), limit);
    if (stones.some((stone) => touches(stone, player, 6))) player[axis] = before;
  }
  for (const coin of coins) {
    if (!touches(coin, player, 8)) continue;
    score += 1;
    Object.assign(coin, freeSpot());
  }
}

function draw(images, now) {
  // The field, in grass tiles with a flower here and there.
  for (let y = 0; y < canvas.height; y += TILE)
    for (let x = 0; x < canvas.width; x += TILE) context.drawImage(images.field, (Math.imul(x / TILE, 73856093) ^ Math.imul(y / TILE, 19349663)) % 13 === 0 ? TILE : 0, 0, TILE, TILE, x, y, TILE, TILE);
  for (const stone of stones) context.drawImage(images.tiles, TILE * 2, 0, TILE, TILE, stone.x, stone.y, TILE, TILE);
  for (const [index, coin] of coins.entries()) {
    const bob = Math.sin(now / 250 + index) * 3;
    context.drawImage(images.tiles, TILE * 3, 0, TILE, TILE, coin.x, coin.y + bob, TILE, TILE);
  }
  // Idle, or the two steps in turn while walking; turned to face where it goes.
  const step = player.walking ? 1 + (Math.floor(player.walking * 8) % 2) : 0;
  context.save();
  context.translate(player.x + (player.facing < 0 ? TILE : 0), player.y);
  context.scale(player.facing, 1);
  context.drawImage(images.hero, step * TILE, 0, TILE, TILE, 0, 0, TILE, TILE);
  context.restore();
  hud(`Coins ${score}`, moved ? "" : matchMedia("(pointer: coarse)").matches ? "Hold and drag to move" : "Arrow keys or WASD to move");
}

function hud(title, hint) {
  context.font = "bold 20px system-ui, sans-serif";
  context.lineWidth = 4;
  context.strokeStyle = "rgba(0, 0, 0, 0.45)";
  context.fillStyle = "#ffffff";
  context.strokeText(title, 16, 32);
  context.fillText(title, 16, 32);
  if (!hint) return;
  context.font = "15px system-ui, sans-serif";
  context.strokeText(hint, 16, 56);
  context.fillText(hint, 16, 56);
}

addEventListener("keydown", (event) => keys.add(event.code));
addEventListener("keyup", (event) => keys.delete(event.code));
canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  pointer = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener("pointermove", (event) => {
  if (pointer) pointer = { x: event.clientX, y: event.clientY };
});
for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => (pointer = null));

loadImages({ hero: "assets/hero.png", field: "assets/field.png", tiles: "assets/tiles.png" }).then(
  (images) => {
    layOut();
    addEventListener("resize", layOut);
    let last = performance.now();
    const frame = (now) => {
      update(Math.min((now - last) / 1000, 0.1));
      last = now;
      draw(images, now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },
  (error) => {
    failed = error.message;
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    context.fillStyle = "#2b2b2b";
    context.fillRect(0, 0, canvas.width, canvas.height);
    hud(failed, "Put the file back in assets/ or change its name in game.js.");
    throw error;
  },
);

// What `omg play` reports as the game's state.
window.__TIBUM_PLAYTEST__ = () => ({ score, coins: coins.length, player: { x: Math.round(player.x), y: Math.round(player.y) }, ...(failed ? { failed } : {}) });
