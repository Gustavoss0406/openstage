// OpenStage's own check of a game after an agent's turn: it plays the game, judges what it saw by measures that don't
// depend on a model (errors, failed loads, the Look and Level lines, a player that stayed put), and, when something
// blocks the game, asks the agent to fix it, at most MAX_FIXES times. The verdict is the engine's, kept as a chat item.
import type { ChatCheckProblem, ChatCheckStatus } from "@omg/protocol";
import type { ComplianceReport } from "../project/compliance.ts";

/** Fixes OpenStage asks for after its first check of a turn, before it stops asking and leaves the problems listed. */
export const MAX_FIXES = 3;
/** Turns OpenStage asks for to finish what `Done when` still has open, once nothing blocks the game. */
export const MAX_ROUNDS = 6;
/** The agent's plan of the game; its `Done when` list says what finished means. */
export const PLAN_FILE = "GAME_PLAN.md";
/** What is open when a new game has no list to finish it by. */
export const NO_LIST = `${PLAN_FILE} has no \`Done when\` list, so nothing says what finished means for this game.`;

/**
 * The lines of the plan's `Done when` still open; undefined when it has no such list. A line marked `Blocked:` waits for
 * the person, or failed every way tried, so it isn't asked for.
 */
export function openLines(plan: string | undefined): string[] | undefined {
  const items: { done: boolean; text: string }[] = [];
  let level = 0;
  let found = false;
  for (const line of (plan ?? "").split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)/.exec(line);
    if (heading && (!level || heading[1]!.length <= level)) {
      level = /^done when\b/i.test(heading[2]!) ? heading[1]!.length : 0;
      continue;
    }
    if (!level) continue;
    const item = /^\s*[-*+]\s+\[(.)\]\s+(.*)/.exec(line);
    if (item) {
      found = true;
      items.push({ done: /x/i.test(item[1]!), text: item[2]!.trim() });
    } else if (/^\s+\S/.test(line) && items.length) items.at(-1)!.text += ` ${line.trim()}`;
  }
  return found ? items.filter((item) => !item.done && !/\bBlocked:/i.test(item.text)).map((item) => item.text) : undefined;
}

/** Whether another round is worth asking for: lines are open, rounds are left, and the last one closed at least one line. */
export function needsRound(open: string[], rounds: number, before: string[] | undefined): boolean {
  return open.length > 0 && rounds < MAX_ROUNDS && (!before || before.some((line) => !open.includes(line)));
}

/** What OpenStage tells the agent when nothing blocks the game but its own list says it isn't finished. */
export function roundMessage(open: string[], round: number): string {
  return [
    `OpenStage read ${PLAN_FILE} after your turn: the game runs, but it isn't finished. This is round ${round} of ${MAX_ROUNDS} OpenStage asks for.`,
    "",
    "Still open:",
    ...open.map((line) => `- ${line}`),
    "",
    open.includes(NO_LIST)
      ? `Write the list first, as the Skill's "When a game is finished" says, holding it to what the person asked for, with what is already proved ticked. Then close its open lines in this same turn.`
      : "Close as many as you can in this turn, all of them if you can: build what is missing, play it, and tick a line only with its proof beside it. When none is open, make the two polish passes.",
    "",
    `Don't ask whether it is good enough. A line only the person can settle, or that still fails after three different attempts, gets \`Blocked: <why>\` at its end and OpenStage stops asking for it. If the person asked for less than a whole game, hold the list to that. OpenStage reads the list again after your turn, and ends when a round closes nothing.`,
  ].join("\n");
}

/**
 * What the check does in the game, for any game: start it the ways a title screen asks (Enter, a click in the middle),
 * then move both ways a game is steered (arrows and WASD at once), jump, look around with the mouse and click (aim and
 * fire), and wait for it to settle. It takes a frame on the first screen, while moving, mid-jump and as it fires, and
 * the playtest takes the last at the end: the visual inspection sees the screens and the motion in order (CHECK_FRAMES).
 */
export const CHECK_STEPS = ["wait 500", "shot", "press Enter", "click 640 360", "wait 800", "hold ArrowRight+d 1000", "shot", "hold ArrowRight+d 200", "hold ArrowUp+w 800", "press Space", "wait 120", "shot", "move 900 300", "click 900 300", "wait 80", "shot", "wait 600"];
/** What the playtest had done at each of its frames, in order. */
export const CHECK_FRAMES = [
  "the first screen, before any key",
  "after starting (Enter, a click in the middle) and holding right/D for a second",
  "mid-jump, just after Space",
  "just after looking right and up with the mouse and clicking (aim and fire, in a game that has them)",
  "at the end, once it settled",
];
export const CHECK_SIZE = { width: 1280, height: 720 };

/** Whether a turn's changed files touch the game itself, not only notes, credits or OpenStage's own records (tibum.json's title, .tibum/, .agents/). */
export function touchesGame(paths: string[]): boolean {
  return paths.some((file) => file !== "tibum.json" && !/^\.(tibum|agents)\//.test(file) && !/\.(md|txt)$/i.test(file) && !/^(CREDITS|LICENSE)/i.test(baseName(file)));
}

const baseName = (file: string) => file.slice(file.lastIndexOf("/") + 1);

/** What omg play reports, as far as the check reads it. */
export interface PlayedReport {
  errors: string[];
  failedRequests: string[];
  console: string[];
  stoppedAt?: string;
  state?: unknown;
  level?: string;
  physics?: { text: string; problems: string[] };
  look?: string[];
  screenshots: string[];
  diagnostics?: { fps: number; maxStallMs: number };
  scene?: { path: string; type: string; position: number[]; rotation: number[]; scale: number[]; visible: boolean }[];
}

export interface Verdict {
  status: ChatCheckStatus;
  problems: ChatCheckProblem[];
  unverified: string[];
}

/**
 * The engine's verdict on one playtest: what blocks the game, and what couldn't be checked. `compliance` adds where the
 * code stands in for what OpenStage provides (project/compliance.ts), which a game that plays can still do.
 */
export function judge(report: PlayedReport, compliance?: ComplianceReport): Verdict {
  const problems: ChatCheckProblem[] = [
    ...report.errors.map((text) => ({ kind: "runtime" as const, text: `Page error: ${text}` })),
    ...report.failedRequests.map((text) => ({ kind: "asset" as const, text: `Failed to load ${text}` })),
    ...(report.stoppedAt ? [{ kind: "unplayable" as const, text: `The playtest stopped at ${report.stoppedAt}` }] : []),
    ...(report.level && !report.level.startsWith("beatable") ? [{ kind: "gameplay" as const, text: `Level: ${report.level}` }] : []),
    ...(report.physics?.problems ?? []).map((text) => ({ kind: "gameplay" as const, text: `Physics: ${text}` })),
    ...(report.look ?? []).map((text) => ({ kind: text.startsWith("the player stayed") ? ("gameplay" as const) : ("visual" as const), text: `Look: ${text}` })),
    ...(compliance?.findings ?? []).map((finding) => ({ kind: "compliance" as const, text: `[${finding.rule}] It ${finding.text}${finding.at.length ? ` (${finding.at.join(", ")})` : ""} Instead: ${finding.fix}` })),
  ];
  const player = (report.state as { player?: Record<string, unknown> } | undefined)?.player;
  const unverified = [
    ...(report.state === undefined ? ["The game reports no state (window.__TIBUM_PLAYTEST__), so what it does can't be checked."] : []),
    ...(report.state !== undefined && !(typeof player?.x === "number" && typeof player?.y === "number") ? ["The game's state has no player with x and y, so whether the player moves can't be checked."] : []),
    // A game with a player that moves has walls and ground; whether it goes through them is seen only from its bodies.
    ...(typeof player?.x === "number" && !report.physics ? ["The game lists no bodies (window.__TIBUM_BODIES__), so whether things go through walls or into the ground can't be checked."] : []),
  ];
  return { status: problems.length ? "failed" : unverified.length ? "unverified" : "passed", problems, unverified };
}

/** Whether the check asks the agent for a fix: something blocks the game, or it reports nothing to check it by (its state, or the bodies of a game whose player moves). */
export function needsFix(verdict: Verdict): boolean {
  return verdict.status === "failed" || verdict.unverified.some((line) => line.startsWith("The game reports no state") || line.startsWith("The game lists no bodies"));
}

/**
 * What OpenStage tells the agent after a check that needs a fix: the problems and what couldn't be checked, the earlier
 * checks' problems it asked about before, and, at the last fix, to take another way rather than repeat one.
 */
export function fixMessage(verdict: Verdict, fix: number, earlier: ChatCheckProblem[][], screenshot: string | undefined, compliance?: ComplianceReport): string {
  const lines = (problems: ChatCheckProblem[]) => problems.map((problem) => `- [${problem.kind}] ${problem.text}`);
  const same = (a: ChatCheckProblem, b: ChatCheckProblem) => (a.key || b.key ? a.key === b.key : a.text === b.text);
  const stayed = earlier.length ? verdict.problems.filter((problem) => earlier.some((problems) => problems.some((before) => same(before, problem)))) : [];
  return [
    `OpenStage played the game after your turn (with ${CHECK_STEPS.filter((step) => step !== "shot").length} steps that start it, move, jump, aim and fire, and wait) and it isn't done yet. This is fix ${fix} of ${MAX_FIXES} OpenStage asks for.`,
    ...(verdict.problems.length ? ["", "What blocks it:", ...lines(verdict.problems)] : []),
    ...(verdict.unverified.length ? ["", "What couldn't be checked:", ...verdict.unverified.map((line) => `- ${line}`)] : []),
    ...(screenshot ? ["", `The last screenshot: ${screenshot}`] : []),
    ...(verdict.problems.some((problem) => problem.key?.startsWith("vision:"))
      ? ["", "The [visual] problems that start with Seen: come from OpenStage's visual inspection of the playtest's frames, held against what the person asked for and the spec: they are what a player sees, so fix them even where the code looks right."]
      : []),
    // What the project has to use, so a fix for a [compliance] problem needs no searching first.
    ...(compliance?.findings.length
      ? ["", `What this project has (omg check lists it again): models ${compliance.models.length ? compliance.models.map((model) => `${model.path}${model.clips.length ? ` [clips: ${model.clips.slice(0, 6).join(", ")}]` : ""}`).slice(0, 10).join("; ") : "none yet"}; pictures ${compliance.images.length ? compliance.images.slice(0, 10).join(", ") : "none yet"}. A [compliance] problem that is a choice made on purpose goes in GAME_PLAN.md as \`Deliberate: <rule> — why\`.`]
      : []),
    ...(stayed.length
      ? ["", `These were there at the last check too, so what you changed didn't fix them:`, ...lines(stayed), fix >= MAX_FIXES ? "Don't try the same again: find the cause another way (read the code where it fails, make that part simpler, or write it again from the template's)." : "Find what causes them before changing more."]
      : []),
    "",
    "Fix only these, keeping what works. Run omg play to see them gone. OpenStage checks the game again after your turn: don't say it works, is finished or is tested until that check passes.",
  ].join("\n");
}
