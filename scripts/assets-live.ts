// omg assets against the real libraries, end to end: Poly Haven, Openverse and, with your own token, Sketchfab.
// Searches, downloads, adapts, places in a three.js game and playtests it, in a temporary folder with its own engine
// (OMG_HOME, OMG_KEYCHAIN=file), then stops the engine and deletes the folder. It downloads real files (tens of MB),
// so it is not part of `bun run check`, which never reaches real services.
//
//   node --env-file=.env scripts/assets-live.ts [screenshot-folder]
//
// SKETCHFAB_TOKEN (.env, never committed) is your own Sketchfab API token; without it the Sketchfab steps are skipped.
// The token reaches the engine on stdin, never on a command line.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { addGame } from "../test/fakes.ts";

const root = path.resolve(import.meta.dirname, "..");
const binary = path.join(root, `crates/omg/target/debug/omg${process.platform === "win32" ? ".exe" : ""}`);
if (!existsSync(binary)) throw new Error("Build the CLI first: cargo build --manifest-path crates/omg/Cargo.toml");
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const token = process.env.SKETCHFAB_TOKEN?.trim();

const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tibum-assets-live-")));
const env = { ...process.env, OMG_HOME: path.join(work, "home"), OMG_VISION_SOURCE: "off", OMG_KEYCHAIN: "file", OMG_LAN_ADDRESS: "127.0.0.1", SKETCHFAB_TOKEN: "" };
const game = path.join(work, "quest");
const omg = (args: string[], input?: string) => execFileSync(binary, args, { cwd: existsSync(game) ? game : work, env, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], timeout: 600_000 });
const json = (args: string[], input?: string) => JSON.parse(omg([...args, "--json"], input)).result as { text: string; data: Record<string, unknown> };

let failures = 0;
const step = (name: string, run: () => void) => {
  const started = Date.now();
  try {
    run();
    console.log(`ok    ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (cause) {
    failures++;
    // A --json run puts its error on stdout.
    const error = cause as { stderr?: string; stdout?: string; message?: string };
    console.log(`FAIL  ${name}: ${(error.stderr || error.stdout || error.message || String(cause)).trim().split("\n").slice(0, 4).join(" | ")}`);
  }
};
const check = (what: boolean, message: string) => {
  if (!what) throw new Error(message);
};
type Found = { id: string; source: string; name: string; license: string; bytes?: number; needsKey?: string };
const sizeOf = (card: string) => card.match(/: ([\d.]+) × ([\d.]+) × ([\d.]+) m/)?.slice(1).map(Number);

try {
  omg(["new", "quest"]);
  addGame(path.join(work, "quest"), "three");
  const placed: string[] = [];

  step("Poly Haven: search finds a boulder", () => {
    const found = json(["assets", "search", "boulder", "--source", "polyhaven"]).data.found as Found[];
    check(found.some((each) => each.id === "polyhaven:boulder_01"), `no polyhaven:boulder_01 in ${found.map((each) => each.id).join(", ")}`);
  });
  step("Poly Haven: get stands it on the ground, 1.2 m tall, credited", () => {
    const got = json(["assets", "get", "polyhaven:boulder_01", "--height", "1.2"]);
    check(got.text.includes("standing at the origin") && sizeOf(got.text)?.[1] === 1.2, got.text);
    const card = omg(["model", "check", ".tibum/media/library/boulder-01.glb"]);
    check(card.includes("its bottom at y 0.") && card.includes("textured"), card.split("\n").slice(0, 3).join(" | "));
    const assets = JSON.parse(readFileSync(path.join(game, ".tibum/assets.json"), "utf8")).assets as Record<string, { path: string; sourcedFrom?: { source: string; license: string } }>;
    check(Object.values(assets).some((asset) => asset.path === ".tibum/media/library/boulder-01.glb" && asset.sourcedFrom?.source === "Poly Haven" && asset.sourcedFrom.license === "CC0"), "not credited in .tibum/assets.json");
    placed.push(".tibum/media/library/boulder-01.glb");
  });

  step("Openverse: a CC0 sound, kept as its file", () => {
    const found = json(["assets", "search", "forest birds", "--kind", "sound", "--license", "cc0"]).data.found as Found[];
    const small = found.filter((each) => (each.bytes ?? Infinity) < 5e6)[0];
    check(!!small, "no CC0 sound under 5 MB");
    const got = json(["assets", "get", small!.id, "--name", "birds"]);
    const file = got.data.file as string;
    check(existsSync(path.join(game, file)) && readFileSync(path.join(game, file)).byteLength > 1000, `${file} missing or empty`);
  });

  if (!token) console.log("skip  Sketchfab: no SKETCHFAB_TOKEN in .env");
  else {
    step("Sketchfab: the token is kept, never printed", () => {
      const set = omg(["assets", "key", "--input", "-"], JSON.stringify({ service: "sketchfab", value: token }));
      check(set.startsWith("Set the sketchfab key") && !set.includes(token), set);
      check(!omg(["config", "list", "--json"]).includes(token), "the token shows in omg config list");
    });
    let knight: Found | undefined;
    step("Sketchfab: search finds a downloadable knight, CC0 or CC BY", () => {
      const found = json(["assets", "search", "knight character", "--source", "sketchfab", "--limit", "24"]).data.found as Found[];
      check(found.length > 0, "no results");
      check(found.every((each) => /CC0|CC Attribution$/.test(each.license)), `a license outside CC0/CC BY: ${found.map((each) => each.license).join(", ")}`);
      check(found.every((each) => !each.needsKey), "results still say they need a token");
      // The lightest one, so the run stays quick.
      knight = found.filter((each) => each.bytes && each.bytes < 25e6).sort((a, b) => a.bytes! - b.bytes!)[0];
      check(!!knight, "no knight under 25 MB");
      console.log(`      picked ${knight!.id} "${knight!.name}", ${knight!.license}, ${(knight!.bytes! / 1e6).toFixed(1)} MB`);
    });
    if (knight) {
      step("Sketchfab: get downloads it with the token, 1.8 m tall, credited in CREDITS.md when CC BY", () => {
        const got = json(["assets", "get", knight!.id, "--name", "knight", "--height", "1.8"]);
        check(sizeOf(got.text)?.[1] === 1.8, got.text);
        if (/Attribution/.test(knight!.license)) check(readFileSync(path.join(game, "CREDITS.md"), "utf8").includes(".tibum/media/library/knight.glb"), "no CREDITS.md line");
        placed.push(".tibum/media/library/knight.glb");
      });
      step("Sketchfab: a wrong token is refused clearly", () => {
        omg(["assets", "key", "--input", "-"], JSON.stringify({ service: "sketchfab", value: "not-a-real-token" }));
        try {
          omg(["assets", "get", knight!.id, "--name", "knight-again"]);
          throw new Error("a wrong token downloaded");
        } catch (cause) {
          check(String((cause as { stderr?: string }).stderr).includes("Sketchfab refused the token"), String((cause as { stderr?: string }).stderr));
        }
        omg(["assets", "key", "--input", "-"], JSON.stringify({ service: "sketchfab", value: token }));
      });
    }
  }

  step("The game: what came in is placed and plays without errors", () => {
    check(placed.length > 0, "nothing to place");
    placed.forEach((model, index) => omg(["scene", "add", model, "--position", `${index * 3 - 1.5},0,-3`]));
    const played = omg(["play", "--settle", "4000", "--width", "1280", "--height", "720"]);
    check(played.includes("No errors."), played.split("\n").slice(0, 6).join(" | "));
    if (shots) {
      const runs = readdirSync(path.join(game, ".tibum/playtest")).sort();
      mkdirSync(shots, { recursive: true });
      copyFileSync(path.join(game, ".tibum/playtest", runs.at(-1)!, "1.png"), path.join(shots, "assets-live-game.png"));
      for (const model of placed) omg(["model", "look", model, "--to", path.join(shots, `assets-live-${path.basename(model, ".glb")}.png`)]);
      console.log(`      pictures in ${shots}`);
    }
  });
} finally {
  try {
    omg(["stop", "--no-start"]);
  } catch {
    // Not started, or already stopped.
  }
  rmSync(work, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed.` : "\nAll steps passed.");
process.exitCode = failures ? 1 : 0;
