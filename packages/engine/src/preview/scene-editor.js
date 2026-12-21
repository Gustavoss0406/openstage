// OpenStage's scene editor, inside the game's page in the preview (docs/decisions.md, "The scene editor edits the running
// game"). The bridge (bridge.ts) loads it when the page showing the game asks, and passes it the page's messages.
// It pauses the game's frames and clock, draws the game's own scene with an orbit camera, picks what is clicked, and
// draws the selection and the move, rotate and scale handles on a canvas of its own, with the engine's three.js, so
// the game's renderer and its three.js version are never touched. Edits go to the page, which keeps them through the
// engine (omg scene set); the page owns undo. The scene runtime (tibum-scene.js) finds the game's scene for it.
import * as THREE from "/__tibum/three/three.module.js";
import { OrbitControls } from "/__tibum/three/addons/controls/OrbitControls.js";
import { TransformControls } from "/__tibum/three/addons/controls/TransformControls.js";

const ACCENT = 0x5b8cff;
const HOVER = 0x23e6d9;
/** How far a press may move and still be a click, in pixels. */
const CLICK_SLOP = 4;
/** How often, at most, the page hears where a dragged node is, in milliseconds. */
const MOVING_EVERY_MS = 80;
const POINTER_EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel", "mousedown", "mousemove", "mouseup", "click", "dblclick", "contextmenu", "wheel", "touchstart", "touchmove", "touchend"];
const KEY_EVENTS = ["keydown", "keyup", "keypress"];

// The game's time stands still while the editor shows: its frames wait, and its clock and frame timestamps skip the
// time spent editing, so it resumes where it stopped instead of jumping.
const clock = (() => {
  const realNow = performance.now.bind(performance);
  const realFrame = window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame.bind(window);
  let paused = 0;
  let since;
  let held = new Map();
  let next = 1;
  const now = () => (since === undefined ? realNow() : since) - paused;
  performance.now = now;
  window.requestAnimationFrame = (callback) => {
    if (since !== undefined) {
      const id = -next++;
      held.set(id, callback);
      return id;
    }
    return realFrame((time) => callback(time - paused));
  };
  window.cancelAnimationFrame = (id) => (id < 0 ? held.delete(id) : realCancel(id));
  return {
    realFrame,
    realCancel,
    realNow,
    pause() {
      if (since === undefined) since = realNow();
    },
    resume() {
      if (since === undefined) return;
      paused += realNow() - since;
      since = undefined;
      const waiting = held;
      held = new Map();
      for (const callback of waiting.values()) window.requestAnimationFrame(callback);
    },
  };
})();

/** The badge's words, in English unless the page gives its own. */
const WORDS = { editing: "Editing the scene · game paused", locked: "Agent at work: editing paused", translate: "Move", rotate: "Rotate", scale: "Scale" };

/**
 * The editor for the scene the game drew last; returns what the bridge talks to, or a reason it can't start.
 * `words`: the badge's text in the page's language.
 */
export function start(tell, runtime, words = {}) {
  const text = { ...WORDS, ...Object.fromEntries(Object.entries(words).filter(([, value]) => typeof value === "string")) };
  const current = runtime && runtime.current();
  if (!current || !current.camera) return { failed: runtime ? "no-frame" : "no-runtime" };
  const { renderer: gameRenderer, scene } = current;
  const gameCanvas = gameRenderer.domElement;
  if (document.pointerLockElement) document.exitPointerLock();
  runtime.editing = true;
  clock.pause();
  // Objects' clips keep playing while the game stands still, so a clip picked shows.
  const gameNow = runtime.now;
  if (gameNow) runtime.now = clock.realNow;

  // What the game's renderer draws with: a camera of the game's own three.js, following the editor's.
  const gameCamera = current.camera.clone();
  const orthographic = Boolean(gameCamera.isOrthographicCamera);
  const camera = orthographic
    ? new THREE.OrthographicCamera(gameCamera.left, gameCamera.right, gameCamera.top, gameCamera.bottom, gameCamera.near, gameCamera.far)
    : new THREE.PerspectiveCamera(gameCamera.fov ?? 50, 1, gameCamera.near ?? 0.1, Math.max(gameCamera.far ?? 1000, 1000));
  if (orthographic) camera.zoom = gameCamera.zoom ?? 1;
  current.camera.updateMatrixWorld();
  new THREE.Matrix4().fromArray(current.camera.matrixWorld.elements).decompose(camera.position, camera.quaternion, new THREE.Vector3());

  // The overlay: a canvas of its own over the game's, for the handles and outlines, and to take the pointer.
  const overlay = document.createElement("canvas");
  overlay.setAttribute("data-tibum-editor", "");
  overlay.style.cssText = "position:fixed;z-index:2147483646;touch-action:none;outline:2px solid rgba(91,140,255,.55);outline-offset:-2px;cursor:default";
  document.documentElement.append(overlay);
  const badge = document.createElement("div");
  badge.setAttribute("data-tibum-editor", "");
  badge.style.cssText =
    "position:fixed;z-index:2147483647;pointer-events:none;padding:3px 9px;border-radius:999px;background:rgba(11,16,22,.82);color:#e9f0f6;font:500 11px/16px system-ui,sans-serif;letter-spacing:.01em;white-space:nowrap";
  document.documentElement.append(badge);
  const overlayRenderer = new THREE.WebGLRenderer({ canvas: overlay, alpha: true, antialias: true });
  overlayRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  overlayRenderer.setClearColor(0x000000, 0);
  const overlayScene = new THREE.Scene();

  const orbit = new OrbitControls(camera, overlay);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.12;
  orbit.screenSpacePanning = true;
  orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };

  const proxy = new THREE.Object3D();
  overlayScene.add(proxy);
  const handles = new TransformControls(camera, overlay);
  handles.setSize(0.9);
  overlayScene.add(handles.getHelper());
  const selectionBox = new THREE.Box3Helper(new THREE.Box3(), ACCENT);
  const hoverBox = new THREE.Box3Helper(new THREE.Box3(), HOVER);
  for (const helper of [selectionBox, hoverBox]) {
    helper.visible = false;
    helper.material.depthTest = false;
    helper.material.transparent = true;
    helper.renderOrder = 1;
    overlayScene.add(helper);
  }
  hoverBox.material.opacity = 0.7;

  const box = new THREE.Box3();
  const measure = (node) => {
    box.makeEmpty();
    try {
      node.updateWorldMatrix(true, true);
      box.setFromObject(node);
    } catch {
      box.makeEmpty();
    }
    return box;
  };
  const sceneSize = (() => {
    const whole = measure(scene);
    return whole.isEmpty() ? 0 : whole.getSize(new THREE.Vector3()).length();
  })();
  // Orbit around what is in front of the camera: as far as the scene's middle, along where it looks.
  {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const middle = sceneSize ? measure(scene).getCenter(new THREE.Vector3()) : undefined;
    const distance = middle ? Math.max(1, middle.clone().sub(camera.position).dot(forward)) : 10;
    orbit.target.copy(camera.position).addScaledVector(forward, distance);
    orbit.update();
  }

  let selected;
  let hovered;
  let locked = false;
  let dragging = false;
  let before;
  let lastMoving = 0;
  let mode = "translate";

  const say = (type, data) => tell({ type, ...data });
  const nodeInfo = (node) => {
    if (!node) return null;
    const object = runtime.objectInfo && runtime.objectInfo(node);
    return { path: runtime.pathOf(node), name: node.name || "", type: node.type, ...runtime.transformOf(node), ...(object ? { object } : {}) };
  };
  const updateBadge = () => {
    badge.textContent = locked ? text.locked : selected ? `${selected.name || selected.type}  ·  ${text[mode]}` : text.editing;
  };

  const select = (node, tellPage = true) => {
    selected = node && node !== scene ? node : undefined;
    if (selected && !locked) handles.attach(proxy);
    else handles.detach();
    updateBadge();
    if (tellPage) say("scene-selected", { node: nodeInfo(selected) });
  };

  // What a click picks: the outermost thing under the scene that isn't a container holding much of the level; a
  // click inside the selection goes one level deeper; with Alt, exactly what is under the pointer.
  const isContainer = (node) => node.children.length >= 2 && sceneSize > 0 && measure(node).getSize(new THREE.Vector3()).length() >= sceneSize * 0.5;
  const chainOf = (node) => {
    const chain = [];
    for (let at = node; at && at.parent; at = at.parent) chain.unshift(at);
    return chain;
  };
  const choose = (hit, exact) => {
    if (exact) return hit;
    const chain = chainOf(hit);
    const inside = selected ? chain.indexOf(selected) : -1;
    if (inside >= 0) return chain[Math.min(inside + 1, chain.length - 1)];
    return chain.find((node) => !isContainer(node)) ?? hit;
  };
  const shown = (node) => {
    for (let at = node; at; at = at.parent) if (at.visible === false) return false;
    return true;
  };
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  /** What is under the pointer: the nearest shown mesh or sprite, else the nearest line or point (a grid). */
  const hitAt = (event) => {
    const bounds = overlay.getBoundingClientRect();
    ndc.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -((event.clientY - bounds.top) / bounds.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    let hits = [];
    try {
      hits = raycaster.intersectObject(scene, true).filter((hit) => shown(hit.object));
    } catch {
      return undefined;
    }
    const solid = hits.find((hit) => !hit.object.isLine && !hit.object.isPoints);
    return (solid ?? hits[0])?.object;
  };

  // Where a model put in goes: what the middle of the view looks at (a floor, a wall), else where the orbit turns.
  const center = new THREE.Vector2(0, 0);
  const dropPoint = () => {
    camera.updateMatrixWorld();
    raycaster.setFromCamera(center, camera);
    let point = orbit.target.clone();
    try {
      const hit = raycaster.intersectObject(scene, true).find((each) => shown(each.object) && !each.object.isLine && !each.object.isPoints && !each.object.isSprite);
      if (hit && hit.distance < Math.max(sceneSize * 2, 50)) point = hit.point;
    } catch {
      // A scene that can't be cast against: the orbit's middle.
    }
    const step = snapping ? 0.5 : 0.01;
    return [point.x, point.y, point.z].map((value) => Math.round(value / step) * step).map((value) => Math.round(value * 1e5) / 1e5 || 0);
  };
  const tellView = () => say("scene-view", { drop: dropPoint() });
  orbit.addEventListener("end", tellView);

  // Where the handles are: the selected node's place in the world, each frame it isn't being dragged.
  const parentWorld = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const followSelection = () => {
    if (!selected) return;
    selected.updateWorldMatrix(true, false);
    new THREE.Matrix4().fromArray(selected.matrixWorld.elements).decompose(proxy.position, proxy.quaternion, proxy.scale);
  };
  /** Puts the selected node where the handles moved it, in its parent's space. */
  const followHandles = () => {
    if (!selected) return;
    proxy.updateMatrix();
    if (selected.parent) {
      selected.parent.updateWorldMatrix(true, false);
      parentWorld.fromArray(selected.parent.matrixWorld.elements).invert();
    } else parentWorld.identity();
    local.multiplyMatrices(parentWorld, proxy.matrix).decompose(position, quaternion, scale);
    if (mode === "translate") selected.position.set(position.x, position.y, position.z);
    if (mode === "rotate") selected.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
    if (mode === "scale") selected.scale.set(scale.x, scale.y, scale.z);
    selected.updateMatrixWorld(true);
    const time = clock.realNow();
    if (time - lastMoving > MOVING_EVERY_MS) {
      lastMoving = time;
      say("scene-moving", { node: nodeInfo(selected) });
    }
  };
  handles.addEventListener("dragging-changed", (event) => {
    dragging = event.value;
    orbit.enabled = !dragging;
  });
  handles.addEventListener("mouseDown", () => {
    before = selected && runtime.transformOf(selected);
  });
  handles.addEventListener("objectChange", followHandles);
  handles.addEventListener("mouseUp", () => {
    if (!selected || !before) return;
    const after = runtime.transformOf(selected);
    const path = runtime.pathOf(selected);
    if (path && JSON.stringify(after) !== JSON.stringify(before)) say("scene-edit", { path, before, after });
    before = undefined;
  });

  const setMode = (next) => {
    if (!["translate", "rotate", "scale"].includes(next)) return;
    mode = next;
    handles.setMode(next);
    updateBadge();
    say("scene-mode", { mode });
  };
  /** Snapping as the page set it; Shift, held, does the opposite. */
  let snapping = false;
  const setSnap = (on) => {
    handles.setTranslationSnap(on ? 0.5 : null);
    handles.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
    handles.setScaleSnap(on ? 0.1 : null);
  };
  const frame = () => {
    const target = selected ?? scene;
    const bounds = measure(target);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const direction = camera.position.clone().sub(orbit.target).normalize();
    orbit.target.copy(sphere.center);
    if (orthographic) {
      camera.zoom = Math.min(Math.abs(camera.right - camera.left), Math.abs(camera.top - camera.bottom)) / Math.max(sphere.radius * 2.4, 0.01);
      camera.updateProjectionMatrix();
      camera.position.copy(sphere.center).addScaledVector(direction, Math.max(sphere.radius * 4, 10));
    } else {
      const distance = Math.max(sphere.radius, 0.05) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
      camera.position.copy(sphere.center).addScaledVector(direction, distance);
    }
    orbit.update();
    tellView();
  };

  // A click picks; a drag orbits (OrbitControls) or moves the handles (TransformControls).
  let pressed;
  let hoverQueued = false;
  let lastPointer;
  const onDown = (event) => {
    pressed = event.button === 0 ? { x: event.clientX, y: event.clientY, onHandle: handles.axis !== null && Boolean(selected) } : undefined;
  };
  const onUp = (event) => {
    const press = pressed;
    pressed = undefined;
    if (!press || press.onHandle || event.button !== 0 || Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP) return;
    const hit = hitAt(event);
    select(hit ? choose(hit, event.altKey) : undefined);
  };
  const onHover = (event) => {
    lastPointer = event;
    if (hoverQueued) return;
    hoverQueued = true;
    clock.realFrame(() => {
      hoverQueued = false;
      if (dragging || pressed || !lastPointer) return (hovered = undefined);
      const hit = hitAt(lastPointer);
      hovered = hit ? choose(hit, lastPointer.altKey) : undefined;
      overlay.style.cursor = handles.axis !== null && selected ? "move" : hovered && hovered !== selected ? "pointer" : "default";
    });
  };
  const onLeave = () => {
    lastPointer = undefined;
    hovered = undefined;
  };
  overlay.addEventListener("pointerdown", onDown);
  overlay.addEventListener("pointerup", onUp);
  overlay.addEventListener("pointermove", onHover);
  overlay.addEventListener("pointerleave", onLeave);

  // The game hears none of it: keys stop before they reach it, and the pointer's events stop between the document
  // (where the orbit follows a drag) and the window. Its canvas, under the overlay, gets none.
  const keep = (event) => event.stopPropagation();
  for (const type of POINTER_EVENTS) document.addEventListener(type, keep);
  const onKey = (event) => {
    event.stopImmediatePropagation();
    if (event.type !== "keydown" || event.repeat) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === "z") {
      event.preventDefault();
      return say(event.shiftKey ? "scene-redo" : "scene-undo", {});
    }
    if (mod && key === "y") {
      event.preventDefault();
      return say("scene-redo", {});
    }
    if (mod || event.altKey) return;
    if (key === "w") setMode("translate");
    else if (key === "e") setMode("rotate");
    else if (key === "r") setMode("scale");
    else if (key === "f") frame();
    else if (key === "escape") select(undefined);
    else if ((key === "delete" || key === "backspace") && selected && runtime.objectInfo && runtime.objectInfo(selected)) say("scene-delete", { path: runtime.pathOf(selected) });
    else if (key === "shift") setSnap(!snapping);
    else return;
    event.preventDefault();
  };
  const onKeyUp = (event) => {
    event.stopImmediatePropagation();
    if (event.type === "keyup" && event.key === "Shift") setSnap(snapping);
  };
  for (const type of KEY_EVENTS) window.addEventListener(type, type === "keyup" ? onKeyUp : onKey, true);

  // Where the overlay sits: over the game's canvas, at its size.
  let width = 0;
  let height = 0;
  const place = () => {
    const bounds = gameCanvas.getBoundingClientRect();
    Object.assign(overlay.style, { left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
    Object.assign(badge.style, { left: `${bounds.left + bounds.width / 2}px`, top: `${bounds.top + 10}px`, transform: "translateX(-50%)" });
    if (bounds.width === width && bounds.height === height) return;
    width = bounds.width;
    height = bounds.height;
    overlayRenderer.setSize(Math.max(1, width), Math.max(1, height), false);
    if (!orthographic) {
      camera.aspect = Math.max(1, width) / Math.max(1, height);
      camera.updateProjectionMatrix();
    }
  };

  /** The game's camera where the editor's is, so the game's renderer draws what the editor shows. */
  const lead = () => {
    camera.updateMatrixWorld();
    gameCamera.position.set(camera.position.x, camera.position.y, camera.position.z);
    gameCamera.quaternion.set(camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w);
    if (orthographic) gameCamera.zoom = camera.zoom;
    else {
      gameCamera.fov = camera.fov;
      gameCamera.aspect = camera.aspect;
    }
    gameCamera.near = camera.near;
    gameCamera.far = camera.far;
    gameCamera.updateProjectionMatrix();
    gameCamera.updateMatrixWorld(true);
  };

  let looping = true;
  let frameId;
  const draw = () => {
    if (!looping) return;
    frameId = clock.realFrame(draw);
    place();
    orbit.update();
    if (!dragging) followSelection();
    lead();
    try {
      gameRenderer.render(scene, gameCamera);
    } catch (error) {
      say("scene-failed", { reason: String((error && error.message) || error) });
    }
    for (const [helper, node] of [
      [selectionBox, selected],
      [hoverBox, hovered && hovered !== selected ? hovered : undefined],
    ]) {
      helper.visible = Boolean(node) && !measure(node).isEmpty();
      if (helper.visible) helper.box.copy(box);
    }
    overlayRenderer.render(overlayScene, camera);
  };
  setMode("translate");
  updateBadge();
  draw();

  say("scene-started", { tree: runtime.tree(scene), mode });
  tellView();

  return {
    handle(message) {
      const action = message.action;
      if (action === "select") {
        const node = message.path ? runtime.find(message.path, scene) : undefined;
        // An object may still be loading (the game just came back): selected once it is there.
        if (!node && message.path && runtime.objectsReady)
          runtime.objectsReady().then(() => {
            const loaded = looping && runtime.find(message.path, scene);
            if (loaded) select(loaded);
          });
        else select(node);
      }
      else if (action === "mode") setMode(message.mode);
      else if (action === "space") handles.setSpace(message.space === "local" ? "local" : "world");
      else if (action === "snap") {
        snapping = message.on === true;
        setSnap(snapping);
      }
      else if (action === "frame") frame();
      else if (action === "objects" && message.scene && runtime.update) {
        // Objects put in or taken out: the scene shows them once loaded, and the one put in is selected.
        runtime.update(message.scene);
        runtime.objectsReady().then(() => {
          if (!looping) return;
          if (selected && !selected.parent) select(undefined);
          const added = typeof message.select === "string" ? runtime.find(message.select, scene) : undefined;
          if (added && Array.isArray(message.ground)) {
            // A model's origin is often its middle: it goes up until its bottom stands where it was dropped.
            const bottom = measure(added);
            if (!bottom.isEmpty()) {
              added.position.y += message.ground[1] - bottom.min.y;
              added.updateMatrixWorld(true);
              say("scene-placed", { path: runtime.pathOf(added), after: runtime.transformOf(added) });
            }
          }
          if (added) select(added);
          say("scene-tree", { tree: runtime.tree(scene) });
        });
      }
      else if (action === "tree") say("scene-tree", { tree: runtime.tree(scene) });
      else if (action === "lock") {
        locked = message.locked === true;
        select(selected, false);
      } else if (action === "apply") {
        // Undo, redo, or a number typed in the page: the node goes there at once.
        const node = message.path ? runtime.find(message.path, scene) : undefined;
        if (!node || !message.transform) return;
        runtime.place(node, message.transform);
        node.updateMatrixWorld(true);
        if (node === selected) say("scene-selected", { node: nodeInfo(node) });
      }
    },
    stop() {
      looping = false;
      clock.realCancel(frameId);
      handles.detach();
      handles.dispose();
      orbit.dispose();
      overlayRenderer.dispose();
      overlay.remove();
      badge.remove();
      for (const type of POINTER_EVENTS) document.removeEventListener(type, keep);
      for (const type of KEY_EVENTS) window.removeEventListener(type, type === "keyup" ? onKeyUp : onKey, true);
      runtime.editing = false;
      if (gameNow) runtime.now = gameNow;
      clock.resume();
      say("scene-stopped", {});
    },
  };
}
