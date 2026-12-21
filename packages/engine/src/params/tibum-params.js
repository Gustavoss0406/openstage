// OpenStage's game parameters, version 1: the numbers, switches, choices and colours a game is tuned by, kept in
// params.json beside this file, so the person tunes the game in OpenStage's Parameters panel without touching its code.
// Load it as a classic script before the game's scripts:
//   <script src="tibum-params.js"></script>
// and read the values once they are in:
//   await tibumParams.ready;
//   let speed = tibumParams.get("speed", 4);
//   tibumParams.on("speed", (value) => (speed = value)); // a parameter marked live changes while the game runs
// Without params.json each get() gives its fallback. Free to use, change and ship with the game (MIT).
(() => {
  "use strict";
  if (window.tibumParams) return;

  const values = {};
  const listeners = new Map();
  let done;
  const ready = new Promise((resolve) => (done = resolve));

  const take = (data) => {
    const params = data && typeof data === "object" && data.params && typeof data.params === "object" ? data.params : {};
    for (const [name, spec] of Object.entries(params)) if (spec && typeof spec === "object" && "value" in spec) values[name] = spec.value;
    done(api);
  };
  const here = document.currentScript && document.currentScript.src;
  if (here && !here.startsWith("file:"))
    fetch(new URL("params.json", here), { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then(take, () => take(null));
  else take(null);

  const tell = (name, value) => {
    for (const key of [name, "*"])
      for (const listener of listeners.get(key) ?? []) {
        try {
          listener(value, name);
        } catch (error) {
          console.error(error);
        }
      }
  };

  const api = {
    version: 1,
    /** Resolves once params.json is read (or found missing). */
    ready,
    /** A parameter's value, or `fallback` before it is read or when params.json doesn't have it. */
    get: (name, fallback) => (Object.prototype.hasOwnProperty.call(values, name) ? values[name] : fallback),
    /** Every value read. */
    all: () => ({ ...values }),
    /** Calls `listener(value, name)` when the parameter (or any, with "*") changes while the game runs; returns the way to stop. */
    on: (name, listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
      return () => listeners.get(name).delete(listener);
    },
    /** Changes values while the game runs: OpenStage's panel does it for parameters marked live. */
    set: (changes) => {
      if (!changes || typeof changes !== "object") return;
      for (const [name, value] of Object.entries(changes)) {
        if (values[name] === value) continue;
        values[name] = value;
        tell(name, value);
      }
    },
  };
  window.tibumParams = api;
})();
