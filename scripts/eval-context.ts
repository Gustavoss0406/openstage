// Evaluates OpenStage's Context Analyzer on a real agent: the cases of the Contextual Intelligence spec (A–H), each in
// a project of its own, run through `omg skill analyze` as a chat would before its turns, and checked against what the
// pick must and must not have. Costs the person's subscription or credits, as turns do.
//
//   node scripts/eval-context.ts [--agent claude] [--model sonnet] [--small haiku] [--only A,F] [--out report.md]
//
// Every case runs in its own home under the system temp folder (never inside a git repository), with OMG_KEYCHAIN=file
// and OMG_LAN_ADDRESS=127.0.0.1; its engine is stopped and the folder deleted afterwards, with the agent's own records
// of those folders (~/.claude/projects/<folder>). Build the CLI first: cargo build --manifest-path crates/omg/Cargo.toml
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    agent: { type: "string", default: "claude" },
    model: { type: "string", default: "sonnet" },
    small: { type: "string", default: "haiku" },
    only: { type: "string" },
    out: { type: "string" },
  },
});
const root = path.resolve(import.meta.dirname, "..");
const omg = path.join(root, "crates/omg/target/debug/omg");
if (!existsSync(omg)) {
  console.error("Build the CLI first: cargo build --manifest-path crates/omg/Cargo.toml");
  process.exit(2);
}

/** A request, and what the pick after it must show. */
interface Step {
  request: string;
  /** Skills the pick must have (any level). */
  has?: string[];
  /** Skills it must not have. */
  lacks?: string[];
  /** At most this many given to the chat (required and recommended). */
  given?: number;
  /** Nothing added or removed. */
  same?: boolean;
}
interface Case {
  id: string;
  template?: "three" | "phaser";
  small?: boolean;
  steps: Step[];
}

const SURVIVAL_FPS = "Crie um jogo de sobrevivência em primeira pessoa com armas, inventário, crafting e zumbis.";
const CASES: Case[] = [
  { id: "A", template: "three", steps: [{ request: "Crie um FPS onde o jogador usa um fuzil de assalto contra inimigos em um armazém.", has: ["first-person-camera", "fps-viewmodel", "ranged-weapons", "enemy-ai"], lacks: ["platformer-2d", "vehicles", "third-person-camera"] }] },
  { id: "B", template: "phaser", steps: [{ request: "Crie um jogo de plataforma 2D com pulo duplo, inimigos simples e moedas.", has: ["platformer-2d", "side-view-camera"], lacks: ["first-person-camera", "fps-viewmodel", "vehicles", "racing"] }] },
  { id: "C", template: "three", steps: [{ request: "Crie um jogo em terceira pessoa onde o personagem corre pelas paredes, pula entre prédios e escala estruturas.", has: ["parkour", "third-person-camera", "character-controller-3d"], lacks: ["fps-viewmodel", "platformer-2d"] }] },
  { id: "D", template: "three", steps: [{ request: "Crie um jogo onde o jogador precisa sobreviver em uma ilha, coletar recursos, construir abrigo e se proteger durante a noite.", has: ["survival-needs", "gathering-crafting", "base-building", "inventory"], lacks: ["fps-viewmodel", "racing"] }] },
  { id: "E", template: "three", steps: [{ request: SURVIVAL_FPS, has: ["first-person-camera", "fps-viewmodel", "ranged-weapons", "inventory", "gathering-crafting", "survival-needs", "enemy-ai"], lacks: ["platformer-2d", "vehicles"] }] },
  {
    id: "F",
    template: "three",
    steps: [
      { request: "Crie um jogo simples de exploração em terceira pessoa numa floresta.", has: ["third-person-camera", "character-controller-3d"], lacks: ["ranged-weapons", "vehicles", "multiplayer-rooms"] },
      { request: "Agora adicione armas de fogo para o jogador se defender.", has: ["third-person-camera", "ranged-weapons", "damage-and-health"], lacks: ["vehicles", "multiplayer-rooms"] },
      { request: "Adicione veículos para atravessar o mapa mais rápido.", has: ["ranged-weapons", "vehicles"], lacks: ["multiplayer-rooms"] },
      { request: "Agora coloque um modo multiplayer online com amigos.", has: ["ranged-weapons", "vehicles", "multiplayer-rooms"], given: 8 },
      { request: "Deixe o pulo um pouco mais alto.", same: true },
    ],
  },
  { id: "G", steps: [{ request: "Crie um jogo de aventura.", given: 4, lacks: ["fps-viewmodel", "vehicles", "racing", "rts-units"] }] },
  { id: "H", template: "three", small: true, steps: [{ request: SURVIVAL_FPS, has: ["first-person-camera", "fps-viewmodel", "ranged-weapons", "inventory", "survival-needs", "enemy-ai"], lacks: ["platformer-2d", "vehicles"] }] },
];

interface Pick {
  name: string;
  level: string;
  why: string;
}
interface Analyzed {
  skills: Pick[];
  added: string[];
  removed: string[];
  open: string[];
  market?: { need: string; id: string }[];
}

function omgIn(home: string, cwd: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const env = { ...process.env, OMG_HOME: home, OMG_KEYCHAIN: "file", OMG_LAN_ADDRESS: "127.0.0.1", OMG_NODE: process.execPath, NO_COLOR: "1" };
  return new Promise((resolve) => {
    const child = spawn(omg, args, { cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function runCase(each: Case): Promise<{ lines: string[]; failures: number }> {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), `omg-eval-${each.id}-`)));
  const game = path.join(home, "game");
  const lines = [`### ${each.id} (${values.agent}${each.small ? `, ${values.small}` : `, ${values.model}`})`];
  let failures = 0;
  try {
    const made = await omgIn(home, home, ["new", game, ...(each.template ? ["--template", each.template] : ["--kind", "general"])]);
    if (made.code !== 0) throw new Error(`omg new: ${made.stderr || made.stdout}`);
    for (const [index, step] of each.steps.entries()) {
      const started = Date.now();
      const ran = await omgIn(home, game, ["skill", "analyze", step.request, "--agent", values.agent!, "--model", each.small ? values.small! : values.model!, "--json"]);
      const seconds = Math.round((Date.now() - started) / 1000);
      if (ran.code !== 0) {
        failures++;
        lines.push(`- ${index + 1}. "${step.request}": FAILED (${seconds} s): ${(ran.stderr || ran.stdout).trim().slice(0, 300)}`);
        continue;
      }
      const data = (JSON.parse(ran.stdout) as { result: { data: Analyzed } }).result.data;
      const names = data.skills.map((pick) => pick.name);
      const given = data.skills.filter((pick) => pick.level !== "optional").length;
      const wrong = [
        ...(step.has ?? []).filter((name) => !names.includes(name)).map((name) => `missing ${name}`),
        ...(step.lacks ?? []).filter((name) => names.includes(name)).map((name) => `has ${name}`),
        ...(step.given !== undefined && given > step.given ? [`${given} given, at most ${step.given} expected`] : []),
        ...(step.same && (data.added.length || data.removed.length) ? ["changed on a small request"] : []),
      ];
      failures += wrong.length ? 1 : 0;
      lines.push(`- ${index + 1}. "${step.request}" (${seconds} s): ${wrong.length ? `FAIL: ${wrong.join("; ")}` : "ok"}`);
      lines.push(`  changed: ${[...data.added.map((name) => `+${name}`), ...data.removed.map((name) => `-${name}`)].join(" ") || "nothing"}`);
      for (const pick of data.skills) lines.push(`  ${pick.name} (${pick.level}): ${pick.why}`);
      if (data.open.length) lines.push(`  no Skill for: ${data.open.join("; ")}`);
      if (data.market?.length) lines.push(`  in the market: ${data.market.map((hint) => `${hint.id} (${hint.need})`).join(", ")}`);
    }
  } catch (cause) {
    failures++;
    lines.push(`- could not run: ${cause instanceof Error ? cause.message : String(cause)}`);
  } finally {
    spawnSync(omg, ["stop", "--no-start"], { env: { ...process.env, OMG_HOME: home }, stdio: "ignore" });
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    // The agent's records of sessions in these folders (Claude Code names them by the path, / as -).
    const records = path.join(os.homedir(), ".claude", "projects");
    const mark = path.basename(home);
    if (existsSync(records)) for (const folder of readdirSync(records).filter((name) => name.includes(mark))) rmSync(path.join(records, folder), { recursive: true, force: true });
  }
  return { lines, failures };
}

const only = values.only?.split(",").map((each) => each.trim().toUpperCase());
const results = await Promise.all(CASES.filter((each) => !only || only.includes(each.id)).map(runCase));
const failed = results.reduce((sum, each) => sum + each.failures, 0);
const report = [...results.flatMap((each) => [...each.lines, ""]), failed ? `${failed} step(s) failed.` : "Every step passed."].join("\n");
console.log(report);
if (values.out) writeFileSync(values.out, `${report}\n`);
process.exit(failed ? 1 : 0);
