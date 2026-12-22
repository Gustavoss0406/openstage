// What OpenStage's three.js pages load has to travel in the package, and a file that is missing is an answer to the
// caller: it once ended the engine, for everyone who installed OpenStage and brought in a 3D model.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { IMPORT_MAP, inThree } from "../packages/engine/src/character/three.ts";
import { carriedFiles } from "../packages/engine/src/project/libraries.ts";

const engine = path.resolve(import.meta.dirname, "../packages/engine");
const read = (spec: string) => readFileSync(path.join(engine, "node_modules", spec), "utf8");

test("a package carries every three.js addon the engine's pages import, with what those import", () => {
  const carried = carriedFiles(read);
  const named = readdirSync(path.join(engine, "src"), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|js)$/.test(file))
    .flatMap((file) => [...readFileSync(path.join(engine, "src", file), "utf8").matchAll(/three\/addons\/([\w-]+(?:\/[\w-]+)*\.js)/g)].map((match) => `three/examples/jsm/${match[1]}`));
  expect(named.length).toBeGreaterThan(5);
  expect([...new Set(named)].filter((spec) => !carried.includes(spec))).toEqual([]);
  // FBXLoader needs these two, which no page names.
  expect(carried).toEqual(expect.arrayContaining(["three/examples/jsm/libs/fflate.module.js", "three/examples/jsm/curves/NURBSCurve.js"]));
  expect(carried.filter((spec) => !existsSync(path.join(engine, "node_modules", spec)))).toEqual([]);
});

test("a three.js file that isn't there fails the call at once, and nothing else", async () => {
  const unhandled: unknown[] = [];
  const note = (cause: unknown) => unhandled.push(cause);
  process.on("unhandledRejection", note);
  try {
    const page = (addon: string) => `<!doctype html>${IMPORT_MAP}<script type="module">import "three/addons/${addon}"; window.__done = {};</script>`;
    await expect(inThree(page("loaders/NoSuchLoader.js"), { what: "load it" })).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("NoSuchLoader.js") });
    await expect(inThree('<!doctype html><script type="module">await fetch("/model/a.bin")</script>', { what: "read it", file: () => Promise.reject(new Error("disk went away")) })).rejects.toMatchObject({ message: "disk went away" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", note);
  }
});
