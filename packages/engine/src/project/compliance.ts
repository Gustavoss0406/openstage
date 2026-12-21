// Runtime compliance: whether a game's code uses what OpenStage gives it (models from the libraries, the vendored
// three.js, the game SDK) instead of standing in for them with shapes drawn in code, a second three.js from a CDN or a
// server of its own. Read from the files alone, with no model, so every agent is held to the same measure whatever it
// knows. A finding names the OpenStage way and its command; a choice made on purpose is written in GAME_PLAN.md as
// `Deliberate: <rule> — why`, and that rule is then left alone. A new rule is a row in RULES.
import { open, readFile } from "node:fs/promises";
import path from "node:path";
import { projectFiles } from "./contents.ts";

/** What the game is built with, as its files say. */
export type GameKind = "three" | "phaser" | "canvas" | "godot" | "other";

export interface ProjectModel {
  path: string;
  size: number;
  /** Its animation clips, read from the model's own JSON. */
  clips: string[];
  /** Some code names it (by its file name). */
  used: boolean;
}

export interface ComplianceFinding {
  rule: string;
  text: string;
  /** How OpenStage does it instead. */
  fix: string;
  /** Where it was seen, `file:line`, a few at most. */
  at: string[];
}

export interface ComplianceReport {
  kind: GameKind;
  models: ProjectModel[];
  /** Pictures and sprite sheets in the project, by path. */
  images: string[];
  findings: ComplianceFinding[];
  /** Rules GAME_PLAN.md says are deliberate here, with the reason given. */
  deliberate: { rule: string; why: string }[];
}

interface Source {
  path: string;
  text: string;
}

interface Facts {
  kind: GameKind;
  sources: Source[];
  models: ProjectModel[];
  images: string[];
  /** Whether the project's three.js is OpenStage's vendored copy. */
  vendoredThree: boolean;
}

/** Where `pattern` matches in the sources: `file:line` for each, and how many. */
function find(sources: Source[], pattern: RegExp): { count: number; at: string[] } {
  const at: string[] = [];
  let count = 0;
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (const source of sources) {
    for (const match of source.text.matchAll(global)) {
      count++;
      if (at.length < 4) at.push(`${source.path}:${source.text.slice(0, match.index).split("\n").length}`);
    }
  }
  return { count, at };
}

interface Rule {
  id: string;
  check(facts: Facts): Omit<ComplianceFinding, "rule"> | undefined;
}

/** Shapes a scene stands in for a model with; planes and rings are floors, water and effects, so they're left out. */
const PRIMITIVES = /new\s+(?:THREE\.)?(Box|Sphere|Capsule|Cylinder|Cone|Torus|TorusKnot|Dodecahedron|Icosahedron|Octahedron|Tetrahedron)Geometry\s*\(/;
const LOADS_MODEL = /GLTFLoader|loadAsync\s*\(\s*["'`][^"'`]*\.glb|\.glb["'`]|tibum-scene/;
/** 2D drawing calls a game draws a thing with, and the ways it loads a picture instead. */
const SHAPES_2D = /\.(fillRect|strokeRect|arc|ellipse|roundRect)\s*\(|\.add\.(rectangle|circle|ellipse|triangle|star|polygon)\s*\(|\.add\.graphics\s*\(/;
const LOADS_IMAGE = /drawImage\s*\(|new\s+Image\s*\(|\.load\.(image|spritesheet|atlas|aseprite|multiatlas)\s*\(|\.add\.(sprite|image)\s*\(/;

const RULES: Rule[] = [
  {
    id: "three-from-cdn",
    check({ kind, sources, vendoredThree }) {
      if (kind !== "three" || !vendoredThree) return undefined;
      const seen = find(sources, /["'`]https?:\/\/[^"'`]*(?:unpkg|jsdelivr|esm\.sh|skypack|cdnjs|esm\.run)[^"'`]*three[^"'`]*["'`]/);
      return seen.count
        ? {
            text: "imports three.js from a CDN while the project has OpenStage's copy: two three.js run at once (models loaded by one don't show in the other's scene), and the game breaks offline and when shared.",
            fix: 'Import "three" and "three/addons/…" as the index.html import map gives them (vendor/three.module.js, vendor/addons/).',
            at: seen.at,
          }
        : undefined;
    },
  },
  {
    id: "models-unused",
    check({ kind, models }) {
      const unused = models.filter((model) => !model.used);
      if (kind !== "three" || !unused.length) return undefined;
      return {
        text: `has models no code loads: ${unused.map((model) => `${model.path}${model.clips.length ? ` (clips: ${model.clips.slice(0, 6).join(", ")})` : ""}`).slice(0, 8).join("; ")}.`,
        fix: "Load them with GLTFLoader and play their clips with THREE.AnimationMixer (omg model check <file> lists parts and clips), or delete the ones the game doesn't need.",
        at: [],
      };
    },
  },
  {
    id: "shapes-for-models",
    check({ kind, sources, models }) {
      if (kind !== "three") return undefined;
      const shapes = find(sources, PRIMITIVES);
      if (shapes.count < 4 || find(sources, LOADS_MODEL).count) return undefined;
      return {
        text: `builds its things from ${shapes.count} primitive shapes (box, sphere, capsule…) and loads no model, so characters, enemies and props are stand-ins, not the ones asked for.`,
        fix: models.length
          ? `Use the project's models (${models.map((model) => model.path).slice(0, 5).join(", ")}) with GLTFLoader.`
          : 'Find models in the open libraries: omg assets search "<thing>", compare several by eye (omg assets look <id> <id>… --expect "<what it must be>"), then omg assets get <id>; characters come rigged with clips (the OpenStage Skill\'s Characters). Shapes stay fine for floors, walls and effects.',
        at: shapes.at,
      };
    },
  },
  {
    id: "shapes-for-sprites",
    check({ kind, sources, images }) {
      if (kind !== "phaser" && kind !== "canvas") return undefined;
      const shapes = find(sources, SHAPES_2D);
      if (shapes.count < 8 || find(sources, LOADS_IMAGE).count) return undefined;
      return {
        text: `draws everything with ${shapes.count} shape calls (rectangles, circles…) and loads no picture, so the player, enemies and items are placeholders.`,
        fix: images.length
          ? `Draw the project's pictures (${images.slice(0, 5).join(", ")}) as sprites.`
          : 'Draw sprites from a 3D model: omg assets search "<thing>", omg assets get <id>, then omg model sprites (the OpenStage Skill says how); generate a picture only for what the libraries lack.',
        at: shapes.at,
      };
    },
  },
  {
    id: "own-networking",
    check({ sources }) {
      const seen = find(sources, /new\s+WebSocket\s*\(|socket\.io|new\s+RTCPeerConnection\s*\(|new\s+Peer\s*\(|from\s+["'`]peerjs["'`]/);
      if (!seen.count || find(sources, /tibum\/client\.js|@tibum\/game-sdk/).count) return undefined;
      return {
        text: "writes its own networking (WebSocket, WebRTC or socket.io), which has no server when the game is shared.",
        fix: "omg multiplayer setup <rules> gives rooms that work on this computer and online with the same code (saves and leaderboards: omg sdk setup).",
        at: seen.at,
      };
    },
  },
  {
    id: "remote-assets",
    check({ sources }) {
      const seen = find(sources, /["'`]https?:\/\/[^"'`\s]+\.(?:glb|gltf|png|jpe?g|webp|mp3|ogg|wav)(?:\?[^"'`\s]*)?["'`]/i);
      return seen.count
        ? {
            text: "loads art or sound from other sites, which can vanish, block the game's origin, or fail offline.",
            fix: "Keep assets in the project: omg assets get <id> downloads library assets with their credits; omg gen makes the rest.",
            at: seen.at,
          }
        : undefined;
    },
  },
];

export const COMPLIANCE_RULES = RULES.map((rule) => rule.id);

const CODE = /\.(?:m?js|jsx|tsx?|html)$/i;
/** Not the game's own code: libraries, the SDK's copies, builds and OpenStage's records. */
const NOT_GAME = /(?:^|\/)(?:vendor|node_modules|dist|build|\.tibum|\.agents|tibum)\/|\.min\.js$|(?:^|\/)tibum-scene\.js$/;
const MAX_SOURCE = 400_000;

/** A .glb's animation names, read from its JSON chunk only (no geometry). */
async function clipsOf(file: string): Promise<string[]> {
  const handle = await open(file, "r").catch(() => undefined);
  if (!handle) return [];
  try {
    const head = Buffer.alloc(20);
    await handle.read(head, 0, 20, 0);
    if (head.readUInt32LE(0) !== 0x46546c67 || head.readUInt32LE(16) !== 0x4e4f534a) return [];
    const length = head.readUInt32LE(12);
    if (length > 32 * 1024 * 1024) return [];
    const json = Buffer.alloc(length);
    await handle.read(json, 0, length, 20);
    const parsed = JSON.parse(json.toString("utf8")) as { animations?: { name?: string }[] };
    return (parsed.animations ?? []).map((animation, index) => animation.name || `clip ${index}`);
  } catch {
    return [];
  } finally {
    await handle.close();
  }
}

/** The Deliberate lines in GAME_PLAN.md: `Deliberate: shapes-for-models — a toy-blocks look the person asked for`. */
export function deliberateIn(plan: string): { rule: string; why: string }[] {
  return [...plan.matchAll(/^\s*(?:[-*]\s*)?Deliberate:\s*([\w-]+)\s*(?:[—–:-]+\s*(.*))?$/gim)].map((match) => ({ rule: match[1]!.toLowerCase(), why: (match[2] ?? "").trim() }));
}

/** Reads the project at `root` and says where its code stands in for what OpenStage provides. */
export async function checkCompliance(root: string): Promise<ComplianceReport> {
  const { files } = await projectFiles(root, 3000);
  const sources: Source[] = [];
  for (const file of files) {
    if (!CODE.test(file.path) || NOT_GAME.test(file.path) || file.size > MAX_SOURCE) continue;
    sources.push({ path: file.path, text: await readFile(path.join(root, file.path), "utf8").catch(() => "") });
  }
  const all = sources.map((source) => source.text).join("\n");
  const vendoredThree = files.some((file) => /(?:^|\/)vendor\/three\.module(?:\.min)?\.js$/.test(file.path));
  // A Godot project is named as one, not as unknown: the rules below are for web games; omg godot run checks a Godot game.
  const kind: GameKind = files.some((file) => file.path === "project.godot") ? "godot" : /from\s+["'`]three["'`]|["'`]three["'`]\s*:|THREE\./.test(all) || vendoredThree ? "three" : /Phaser\.|from\s+["'`]phaser["'`]/.test(all) ? "phaser" : /getContext\(\s*["'`]2d/.test(all) ? "canvas" : "other";
  const inGame = (file: string) => !NOT_GAME.test(file) && !file.startsWith(".tibum/");
  const mentioned = (file: string) => all.includes(path.posix.basename(file)) || all.includes(path.posix.basename(file, path.posix.extname(file)));
  const models = await Promise.all(
    files
      .filter((file) => /\.(glb|gltf)$/i.test(file.path) && inGame(file.path))
      .slice(0, 60)
      .map(async (file): Promise<ProjectModel> => ({ path: file.path, size: file.size, clips: /\.glb$/i.test(file.path) ? await clipsOf(path.join(root, file.path)) : [], used: mentioned(file.path) })),
  );
  const images = files.filter((file) => /\.(png|webp|jpe?g|gif)$/i.test(file.path) && inGame(file.path) && !/(?:^|\/)(?:icon|favicon|cover|screenshot)/i.test(file.path)).map((file) => file.path).slice(0, 60);
  const deliberate = deliberateIn(await readFile(path.join(root, "GAME_PLAN.md"), "utf8").catch(() => ""));
  const skipped = new Set(deliberate.map((each) => each.rule));
  const facts: Facts = { kind, sources, models, images, vendoredThree };
  const findings = RULES.flatMap((rule) => {
    if (skipped.has(rule.id)) return [];
    const found = rule.check(facts);
    return found ? [{ rule: rule.id, ...found }] : [];
  });
  return { kind, models, images, findings, deliberate };
}

/** The report as an agent reads it: findings with their fixes, then what the project has to use. */
export function complianceText(report: ComplianceReport): string {
  const lines = report.findings.length
    ? [
        `The game's code bypasses ${report.findings.length === 1 ? "something" : `${report.findings.length} things`} OpenStage provides:`,
        ...report.findings.flatMap((finding) => [`- [${finding.rule}] It ${finding.text}${finding.at.length ? ` (${finding.at.join(", ")})` : ""}`, `  Instead: ${finding.fix}`]),
        "If one is a choice made on purpose (a look the person asked for), write `Deliberate: <rule> — why` in GAME_PLAN.md and it is left alone.",
      ]
    : ["The game's code uses what OpenStage provides: nothing to fix."];
  const models = report.models.map((model) => `${model.path}${model.clips.length ? ` [clips: ${model.clips.slice(0, 8).join(", ")}]` : ""}${model.used ? "" : " (unused)"}`);
  return [
    ...lines,
    "",
    `Built with: ${report.kind === "other" ? "no engine OpenStage recognizes" : report.kind}.`,
    `Models here: ${models.length ? models.join("; ") : "none yet (omg assets search)"}.`,
    `Pictures here: ${report.images.length ? report.images.slice(0, 12).join(", ") + (report.images.length > 12 ? ", …" : "") : "none yet"}.`,
    ...(report.deliberate.length ? [`Deliberate here: ${report.deliberate.map((each) => `${each.rule}${each.why ? ` (${each.why})` : ""}`).join("; ")}.`] : []),
  ].join("\n");
}
