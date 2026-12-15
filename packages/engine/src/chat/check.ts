// Tibum's own check of a game after an agent's turn: it plays the game, judges what it saw by measures that don't
// depend on a model (errors, failed loads, the Look and Level lines, a player that stayed put), and, when something
// blocks the game, asks the agent to fix it, at most MAX_FIXES times. The verdict is the engine's, kept as a chat item.
import type { ChatCheckProblem, ChatCheckStatus } from "@omg/protocol";

/** Fixes Tibum asks for after its first check of a turn, before it stops asking and leaves the problems listed. */
export const MAX_FIXES = 3;

/**
 * What the check does in the game, for any game: start it the ways a title screen asks (Enter, a click in the middle),
 * then move both ways a game is steered (arrows and WASD at once), jump, and wait for it to settle.
 */
export const CHECK_STEPS = ["wait 500", "press Enter", "click 640 360", "wait 800", "hold ArrowRight+d 1200", "hold ArrowUp+w 800", "press Space", "wait 600"];
export const CHECK_SIZE = { width: 1280, height: 720 };

/** Whether a turn's changed files touch the game itself, not only notes, credits or Tibum's own records (tibum.json's title, .tibum/, .agents/). */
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
  look?: string[];
  screenshots: string[];
}

export interface Verdict {
  status: ChatCheckStatus;
  problems: ChatCheckProblem[];
  unverified: string[];
}

/** The engine's verdict on one playtest: what blocks the game, and what couldn't be checked. */
export function judge(report: PlayedReport): Verdict {
  const problems: ChatCheckProblem[] = [
    ...report.errors.map((text) => ({ kind: "runtime" as const, text: `Page error: ${text}` })),
    ...report.failedRequests.map((text) => ({ kind: "asset" as const, text: `Failed to load ${text}` })),
    ...(report.stoppedAt ? [{ kind: "unplayable" as const, text: `The playtest stopped at ${report.stoppedAt}` }] : []),
    ...(report.level && !report.level.startsWith("beatable") ? [{ kind: "gameplay" as const, text: `Level: ${report.level}` }] : []),
    ...(report.look ?? []).map((text) => ({ kind: text.startsWith("the player stayed") ? ("gameplay" as const) : ("visual" as const), text: `Look: ${text}` })),
  ];
  const player = (report.state as { player?: Record<string, unknown> } | undefined)?.player;
  const unverified = [
    ...(report.state === undefined ? ["The game reports no state (window.__TIBUM_PLAYTEST__), so what it does can't be checked."] : []),
    ...(report.state !== undefined && !(typeof player?.x === "number" && typeof player?.y === "number") ? ["The game's state has no player with x and y, so whether the player moves can't be checked."] : []),
  ];
  return { status: problems.length ? "failed" : unverified.length ? "unverified" : "passed", problems, unverified };
}

/** Whether the check asks the agent for a fix: something blocks the game, or it reports nothing to check it by. */
export function needsFix(verdict: Verdict): boolean {
  return verdict.status === "failed" || verdict.unverified.some((line) => line.startsWith("The game reports no state"));
}

/**
 * What Tibum tells the agent after a check that needs a fix: the problems and what couldn't be checked, the earlier
 * checks' problems it asked about before, and, at the last fix, to take another way rather than repeat one.
 */
export function fixMessage(verdict: Verdict, fix: number, earlier: ChatCheckProblem[][], screenshot: string | undefined): string {
  const lines = (problems: ChatCheckProblem[]) => problems.map((problem) => `- [${problem.kind}] ${problem.text}`);
  const stayed = earlier.length ? verdict.problems.filter((problem) => earlier.some((problems) => problems.some((before) => before.text === problem.text))) : [];
  return [
    `Tibum played the game after your turn (with ${CHECK_STEPS.length} steps that start it, move, jump and wait) and it isn't done yet. This is fix ${fix} of ${MAX_FIXES} Tibum asks for.`,
    ...(verdict.problems.length ? ["", "What blocks it:", ...lines(verdict.problems)] : []),
    ...(verdict.unverified.length ? ["", "What couldn't be checked:", ...verdict.unverified.map((line) => `- ${line}`)] : []),
    ...(screenshot ? ["", `The last screenshot: ${screenshot}`] : []),
    ...(stayed.length
      ? ["", `These were there at the last check too, so what you changed didn't fix them:`, ...lines(stayed), fix >= MAX_FIXES ? "Don't try the same again: find the cause another way (read the code where it fails, make that part simpler, or write it again from the template's)." : "Find what causes them before changing more."]
      : []),
    "",
    "Fix only these, keeping what works. Run omg play to see them gone. Tibum checks the game again after your turn: don't say it works, is finished or is tested until that check passes.",
  ].join("\n");
}
