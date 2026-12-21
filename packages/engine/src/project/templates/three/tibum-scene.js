// OpenStage's scene runtime, version 1. It applies the placements made in OpenStage's scene editor, kept in scene.json beside
// this file, to the game's three.js scene: before the first frame that shows a node, after the game set it up, so the
// game's code and the placements never overwrite each other. It also loads the models put in the scene without code
// (scene.json's objects) with the game's own three.js, found through the page's import map, and plays their clips.
// Load it as a classic script before the game's modules:
//   <script src="tibum-scene.js"></script>
// It finds the game's scenes and renderers through three.js's own devtools hook, so it needs nothing from the game.
// Without scene.json it does nothing. Free to use, change and ship with the game (MIT).
(() => {
  "use strict";
  if (window.__tibumScene) return;

  const VERSION = 1;
  /** How long the first frames wait for scene.json before the game shows anyway. */
  const WAIT_MS = 1500;
  const started = performance.now();

  /** scene.json, once read: { version, nodes: { path: { position, rotation (degrees), scale, visible } } }. */
  let placements = null;
  let ready = false;
  const scenes = new Set();
  const renderers = new Set();
  /** Scenes whose nodes had the placements applied, and nodes added since, to apply at the next frame. */
  let applied = new WeakSet();
  const added = new Set();
  const listeners = new Set();
  /** What the game drew last: the renderer whose canvas is largest wins, with its scene and camera. */
  let current = null;

  /** The objects scene.json names, by name: each one's model, clip, and once loaded its group and animation. */
  const objects = new Map();
  const objectOf = new WeakMap();
  /** Objects wait for a scene to go in: the first one the game draws. */
  let objectsWaiting = false;
  let loading = 0;
  let whenLoaded = [];
  let lastTick = 0;

  // A node's place among its siblings: its name (or type, unnamed), and "[n]" from the second of the same.
  const escape = (text) => String(text).replace(/[%/[\]]/g, (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  const keyOf = (node) => escape(node.name || node.type || "Object3D");
  const segments = (parent) => {
    const counts = new Map();
    return parent.children.map((child) => {
      const key = keyOf(child);
      const count = counts.get(key) ?? 0;
      counts.set(key, count + 1);
      return count ? `${key}[${count}]` : key;
    });
  };
  const rootOf = (node) => {
    let root = node;
    while (root.parent) root = root.parent;
    return root;
  };
  /** The node's path from its scene, or undefined when it isn't in one. */
  const pathOf = (node) => {
    const parts = [];
    for (let at = node; at.parent; at = at.parent) parts.unshift(segments(at.parent)[at.parent.children.indexOf(at)]);
    return rootOf(node).isScene && parts.length ? parts.join("/") : undefined;
  };
  /** Visits `node` and what is under it with each one's path, working each parent's children out once. */
  const walk = (node, path, visit) => {
    if (path !== undefined) visit(node, path);
    const names = segments(node);
    node.children.forEach((child, index) => walk(child, path ? `${path}/${names[index]}` : names[index], visit));
  };
  const find = (path, scene) => {
    for (const each of scene ? [scene] : scenes) {
      let found;
      walk(each, "", (node, at) => {
        if (!found && at === path) found = node;
      });
      if (found) return found;
    }
    return undefined;
  };

  const DEGREES = 180 / Math.PI;
  const round = (number) => Math.round(number * 1e5) / 1e5;
  /** Where a node is, as scene.json keeps it. */
  const transformOf = (node) => ({
    position: [node.position.x, node.position.y, node.position.z].map(round),
    rotation: [node.rotation.x, node.rotation.y, node.rotation.z].map((angle) => round(angle * DEGREES)),
    scale: [node.scale.x, node.scale.y, node.scale.z].map(round),
    visible: node.visible !== false,
  });
  const triple = (value) => Array.isArray(value) && value.length === 3 && value.every((number) => typeof number === "number" && Number.isFinite(number));
  const place = (node, placement) => {
    if (!placement) return;
    if (triple(placement.position)) node.position.set(...placement.position);
    if (triple(placement.rotation)) node.rotation.set(...placement.rotation.map((angle) => angle / DEGREES));
    if (triple(placement.scale)) node.scale.set(...placement.scale);
    if (typeof placement.visible === "boolean") node.visible = placement.visible;
  };
  const nodes = () => (placements && placements.nodes) || {};
  const applyUnder = (node, path) => {
    const wanted = nodes();
    if (!Object.keys(wanted).length) return;
    walk(node, path, (each, at) => place(each, wanted[at]));
  };

  // Every add, so a node the game makes later (a level loaded, a restart) is placed too.
  const patched = new WeakSet();
  const watchAdds = (scene) => {
    const proto = Object.getPrototypeOf(Object.getPrototypeOf(scene));
    if (!proto || patched.has(proto) || typeof proto.add !== "function") return;
    patched.add(proto);
    for (const method of ["add", "attach"]) {
      const original = proto[method];
      if (typeof original !== "function") continue;
      proto[method] = function (...objects) {
        const result = original.apply(this, objects);
        for (const object of method === "attach" ? [objects[0]] : objects) if (object && object.isObject3D) added.add(object);
        return result;
      };
    }
  };

  const area = (renderer) => {
    const canvas = renderer.domElement;
    return canvas ? (canvas.clientWidth || canvas.width) * (canvas.clientHeight || canvas.height) : 0;
  };
  /** Before each frame: hold the first ones until scene.json is read and its objects loaded, then place what is new. */
  const beforeFrame = (renderer, scene, camera) => {
    if (!scene || !scene.isScene) return true;
    if (!scenes.has(scene)) observe(scene);
    if (ready && objectsWaiting) syncObjects(scene);
    if ((!ready || loading) && performance.now() - started < WAIT_MS) return false;
    animate();
    if (!applied.has(scene)) {
      applied.add(scene);
      applyUnder(scene, "");
    }
    if (added.size) {
      // Deleting while iterating a Set visits each node once.
      for (const node of added) {
        const root = rootOf(node);
        if (!root.isScene) added.delete(node);
        else if (root === scene) {
          added.delete(node);
          const path = pathOf(node);
          if (path) applyUnder(node, path);
        }
      }
    }
    if (!api.editing && camera && (!current || current.renderer === renderer || area(renderer) >= area(current.renderer))) current = { renderer, scene, camera };
    for (const listener of listeners) listener(renderer, scene, camera);
    return true;
  };

  const track = (renderer) => {
    if (!renderer || renderers.has(renderer) || typeof renderer.render !== "function") return;
    renderers.add(renderer);
    const render = renderer.render;
    renderer.render = function (scene, camera) {
      if (!beforeFrame(this, scene, camera)) return;
      return render.call(this, scene, camera);
    };
  };
  const observe = (scene) => {
    scenes.add(scene);
    watchAdds(scene);
  };

  // three.js tells the devtools about each scene and renderer it makes; a devtools extension may be listening too.
  const hook = window.__THREE_DEVTOOLS__ ?? (window.__THREE_DEVTOOLS__ = new EventTarget());
  hook.addEventListener("observe", (event) => {
    const made = event.detail;
    if (!made) return;
    if (made.isScene) observe(made);
    else if (typeof made.render === "function" && made.domElement) track(made);
  });

  const valid = (data) => (data && typeof data === "object" && data.nodes && typeof data.nodes === "object" ? data : { version: VERSION, nodes: {} });
  const read = (data) => {
    placements = valid(data);
    ready = true;
    applied = new WeakSet();
    syncObjects();
  };
  const here = document.currentScript && document.currentScript.src;

  // The objects: each model loaded once per name, added to the scene as the group glTF makes, named as scene.json says;
  // the placements reach it as they reach any node the game adds.
  let three;
  const loadModel = async (url) => {
    three ??= Promise.all([import("three"), import("three/addons/loaders/GLTFLoader.js")]);
    const [THREE, { GLTFLoader }] = await three;
    const gltf = await new GLTFLoader().loadAsync(url);
    return { scene: gltf.scene, animations: gltf.animations, three: THREE };
  };
  const settle = () => {
    if (loading) return;
    const waiting = whenLoaded;
    whenLoaded = [];
    for (const resolve of waiting) resolve();
  };
  const play = (entry) => {
    if (!entry.mixer) return;
    if (entry.action) entry.action.stop();
    const clip = entry.clip && entry.animations.find((each) => each.name === entry.clip);
    entry.action = clip ? entry.mixer.clipAction(clip).play() : null;
  };
  const animate = () => {
    const now = api.now();
    const delta = lastTick ? Math.min((now - lastTick) / 1000, 0.1) : 0;
    lastTick = now;
    if (delta > 0) for (const entry of objects.values()) if (entry.action) entry.mixer.update(delta);
  };
  function syncObjects(scene) {
    const wanted = (placements && placements.objects && typeof placements.objects === "object" && placements.objects) || {};
    for (const [name, entry] of objects)
      if (!wanted[name] || wanted[name].model !== entry.model) {
        entry.gone = true;
        if (entry.group) entry.group.removeFromParent();
        objects.delete(name);
      }
    const target = scene ?? (current && current.scene) ?? [...scenes][0];
    const base = here && !here.startsWith("file:") ? here : undefined;
    objectsWaiting = !target && Object.keys(wanted).length > 0;
    if (!target || !base) return settle();
    for (const [name, spec] of Object.entries(wanted)) {
      if (!spec || typeof spec.model !== "string") continue;
      const had = objects.get(name);
      if (had) {
        if ((had.clip || "") !== (spec.clip || "")) {
          had.clip = spec.clip;
          play(had);
        }
        continue;
      }
      const entry = { model: spec.model, clip: spec.clip, group: null, animations: [], mixer: null, action: null, gone: false, failed: "" };
      objects.set(name, entry);
      loading++;
      Promise.resolve()
        .then(() => api.loadModel(new URL(spec.model, base).href))
        .then((loaded) => {
          if (entry.gone) return;
          const group = loaded.scene;
          group.name = name;
          entry.group = group;
          entry.animations = loaded.animations || [];
          if (entry.animations.length && loaded.three && loaded.three.AnimationMixer) entry.mixer = new loaded.three.AnimationMixer(group);
          play(entry);
          objectOf.set(group, entry);
          target.add(group);
          // Placed now rather than at the next frame, so it is where scene.json says once objectsReady() resolves.
          added.delete(group);
          const at = pathOf(group);
          if (at) applyUnder(group, at);
        })
        .catch((error) => {
          entry.failed = String((error && error.message) || error);
          console.warn(`[tibum-scene] ${spec.model} couldn't be loaded for ${name}: ${entry.failed}`);
        })
        .finally(() => {
          loading--;
          settle();
        });
    }
    settle();
  }
  if (here && !here.startsWith("file:"))
    fetch(new URL("scene.json", here), { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then(read, () => read(null));
  else read(null);

  const tree = (scene) => {
    const root = scene ?? (current && current.scene) ?? [...scenes][0];
    if (!root) return [];
    const build = (node, path) =>
      segments(node).map((name, index) => {
        const child = node.children[index];
        const at = path ? `${path}/${name}` : name;
        const entry = objectOf.get(child);
        const object = entry && { model: entry.model, clip: entry.clip || "", clips: entry.animations.map((clip) => clip.name) };
        return { path: at, name: child.name || "", type: child.type, ...transformOf(child), ...(object ? { object } : {}), children: build(child, at) };
      });
    return build(root, "");
  };

  const api = {
    version: VERSION,
    /** True while OpenStage's editor shows the scene: the camera it renders with isn't the game's. */
    editing: false,
    scenes: () => [...scenes],
    current: () => current,
    pathOf,
    find,
    tree,
    transformOf,
    place,
    /** Replaces the placements (what scene.json says) and places every node again at the next frame. */
    setPlacements: read,
    /** Replaces what scene.json says without placing the game's nodes again: objects come and go, new ones placed. */
    update: (data) => {
      placements = valid(data);
      syncObjects();
    },
    placements: () => placements,
    /** Resolves once the objects scene.json names are loaded and in the scene (or failed to load, said in the console). */
    objectsReady: () => (loading || objectsWaiting || !ready ? new Promise((resolve) => whenLoaded.push(resolve)) : Promise.resolve()),
    /** The object's info for a node scene.json put in, else undefined. */
    objectInfo: (node) => {
      const entry = node && objectOf.get(node);
      return entry ? { model: entry.model, clip: entry.clip || "", clips: entry.animations.map((clip) => clip.name) } : undefined;
    },
    /** The clock objects' clips play by: the game's, unless OpenStage's editor shows its clips while the game stands still. */
    now: () => performance.now(),
    /** Loads a model: { scene, animations, three }. A game that bundles three.js sets its own, with its GLTFLoader. */
    loadModel,
    /** Tracks a renderer three.js didn't announce (WebGPURenderer). */
    track,
    /** Called before each frame the game draws, with (renderer, scene, camera); returns the way to stop. */
    onFrame: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  window.__tibumScene = api;
})();
