// Tibum's world runtime, version 1. It reads world.json, which `omg world make` writes beside world.glb, and gives the
// game what it needs to walk that world: the ground's height anywhere, what is solid, where the player starts, the
// named landmarks, and the world's sky, fog and light. The world's model itself is an object of scene.json, loaded by
// tibum-scene.js. Load it as a classic script before the game's modules:
//   <script src="tibum-world.js"></script>
// then, in the game:
//   const world = await window.__tibumWorld.ready();       // world.json, or null without one
//   window.__tibumWorld.dress(scene, THREE);              // sky, fog, sun and fill light
//   player.position.y = window.__tibumWorld.heightAt(x, z);
//   if (!window.__tibumWorld.blocked(x, z, 0.4)) move();
// Free to use, change and ship with the game (MIT).
(() => {
  "use strict";
  if (window.__tibumWorld) return;
  let data = null;
  const ready = fetch(new URL("world.json", document.baseURI), { cache: "no-cache" })
    .then((response) => (response.ok ? response.json() : null))
    .then((json) => (data = json && json.version === 1 ? json : null))
    .catch(() => null);

  /** The ground's height at (x, z), between the four nearest points of the grid; 0 before the world is read. */
  const heightAt = (x, z) => {
    if (!data) return 0;
    const { cells, data: grid } = data.height;
    const half = data.size / 2;
    const step = data.size / cells;
    const fx = Math.min(cells - 1e-6, Math.max(0, (x + half) / step));
    const fz = Math.min(cells - 1e-6, Math.max(0, (z + half) / step));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const at = (a, b) => grid[b * (cells + 1) + a];
    return (at(ix, iz) * (1 - tx) + at(ix + 1, iz) * tx) * (1 - tz) + (at(ix, iz + 1) * (1 - tx) + at(ix + 1, iz + 1) * tx) * tz;
  };

  /** Whether a circle of `radius` at (x, z) hits something solid, the world's edge or deep water. */
  const blocked = (x, z, radius = 0.4) => {
    if (!data) return false;
    const half = data.size / 2;
    if (Math.abs(x) > half - radius || Math.abs(z) > half - radius) return true;
    if (data.water !== null && heightAt(x, z) < data.water - 0.6) return true;
    for (const solid of data.solid) {
      const dx = x - solid.x;
      const dz = z - solid.z;
      if (solid.radius !== undefined) {
        if (dx * dx + dz * dz < (solid.radius + radius) ** 2) return true;
        continue;
      }
      const cos = Math.cos(-(solid.yaw || 0));
      const sin = Math.sin(-(solid.yaw || 0));
      const lx = Math.abs(dx * cos - dz * sin);
      const lz = Math.abs(dx * sin + dz * cos);
      if (lx < solid.half[0] + radius && lz < solid.half[1] + radius) return true;
    }
    return false;
  };

  /** Gives `scene` the world's sky, fog, sun and fill light, made with the game's own three.js. */
  const dress = (scene, THREE) => {
    if (!data || !scene || !THREE) return;
    const { sky, fog, sun, ambient } = data.atmosphere;
    scene.background = new THREE.Color(sky);
    scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
    const fill = new THREE.HemisphereLight(sky, data.recipe.biome === "underwater" ? "#d9c590" : "#4a4038", ambient);
    fill.name = "World fill light";
    const light = new THREE.DirectionalLight(sun.color, sun.intensity);
    light.name = "World sun";
    light.position.set(sun.direction[0] * data.size, sun.direction[1] * data.size, sun.direction[2] * data.size);
    scene.add(fill, light);
  };

  window.__tibumWorld = {
    version: 1,
    /** Resolves with world.json once read: biome, size, spawn, landmarks, path, water, atmosphere; null without one. */
    ready: () => ready,
    data: () => data,
    heightAt,
    blocked,
    dress,
    /** Where the player starts: { position: [x, y, z], facing (degrees about Y, from +Z) }. */
    spawn: () => (data ? data.spawn : { position: [0, 0, 0], facing: 0 }),
    /** A landmark by name (case ignored): { name, kind, position }. */
    landmark: (name) => data?.landmarks.find((each) => each.name.toLowerCase() === String(name).toLowerCase()),
  };
})();
