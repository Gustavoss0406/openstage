// How far a game being made is, read from the chat's own steps: which of the four stages the agent has reached, and what
// it is doing now in the person's words. Nothing here is guessed at or timed; a step says what it is by its command.
import type { ChatItem, ChatStep } from "@omg/protocol";

export const STAGES = ["plan", "assets", "code", "test"] as const;
export type Stage = (typeof STAGES)[number];

/** What the agent is at, as the `building.*` texts name it; `file` goes with "write". */
export interface Doing {
  what: "waiting" | "starting" | "thinking" | "spec" | "skills" | "plan" | "find" | "make" | "look" | "play" | "write" | "code" | "read" | "research";
  file?: string;
}

export interface BuildProgress {
  /** The furthest stage reached, as STAGES' index: the world never goes back. */
  reached: number;
  /** The stage the work is in now; a game being tested goes back to its code. */
  now: number;
  doing: Doing;
  todos?: { done: number; total: number };
  /** When the request being worked on was sent. */
  since?: string;
  /** The agent's last steps, newest last, as they happened. */
  steps: FeedStep[];
  /** The first line of what the agent last said, if it said anything. */
  said?: string;
}

export interface FeedStep {
  id: string;
  doing?: Doing;
  /** The step's own words, for one this doesn't name. */
  title: string;
  /** What it worked on: a file, or the command without `omg`. */
  detail?: string;
  status: "running" | "done" | "failed";
}

const FEED = 4;
const SAID = 160;

const STAGE_OF: Partial<Record<Doing["what"], Stage>> = { spec: "plan", plan: "plan", find: "assets", make: "assets", look: "test", play: "test", write: "code", code: "code" };
const CODE = /\.(m?[jt]sx?|html?|css|gd|tscn|glsl|lua|cs)$/i;
const NOTES = /\.(md|txt)$/i;

/** What a step does, by its OpenStage command (`omg assets search`, or the tool assets_search) or the file it writes. */
export function doingOf(step: ChatStep | undefined, title: string): Doing | undefined {
  const target = step?.target ?? "";
  if (step?.action === "edit" || step?.action === "write") {
    const file = target.split(", ")[0]!.split(/[\\/]/).at(-1)!;
    if (NOTES.test(file)) return { what: "plan" };
    return file ? { what: "write", file } : { what: "code" };
  }
  const command = (step?.action === "command" ? target : [step?.name, title].filter(Boolean).join(" ")).replaceAll("_", " ");
  const omg = step?.action === "command" ? /\bomg\s+(.*)/s.exec(command)?.[1] : step?.server === "tibum" ? command : undefined;
  if (omg !== undefined) {
    if (/^(play|check)\b/.test(omg)) return { what: "play" };
    if (/^vision inspect\b/.test(omg)) return { what: "look" };
    if (/^(assets|vision|model look)\b/.test(omg)) return { what: "find" };
    if (/^(gen|image|model|character|job)\b/.test(omg)) return { what: "make" };
    if (/^(scene|params|sdk|multiplayer|project library)\b/.test(omg)) return { what: "code" };
    return undefined;
  }
  // A file written from the shell (`cat > game.js`).
  const written = step?.action === "command" ? />\s*["']?([\w./-]+)/.exec(target)?.[1] : undefined;
  if (written && CODE.test(written)) return { what: "write", file: written.split("/").at(-1)! };
  if (step?.action === "read" || step?.action === "list" || step?.action === "search") return { what: "read" };
  if (step?.action === "web_search" || step?.action === "web_fetch") return { what: "research" };
  return undefined;
}

export function buildProgress(items: readonly ChatItem[], waiting: boolean): BuildProgress {
  let reached = 0;
  let now = 0;
  let doing: Doing = { what: "thinking" };
  let todos: BuildProgress["todos"];
  let since: string | undefined;
  let steps: FeedStep[] = [];
  let said: string | undefined;
  for (const item of items) {
    let next: Doing | undefined;
    if (item.kind === "user") {
      // The steps and words stay: they are the story of the same game, which a new message goes on with.
      if (!item.check && !item.steered) since = item.at;
      // Nothing back from the agent yet: it is reading the request.
      doing = { what: "starting" };
    } else if (item.kind === "spec") next = item.status === "running" ? { what: "spec" } : { what: "thinking" };
    else if (item.kind === "skills") next = item.status === "running" ? { what: "skills" } : { what: "thinking" };
    else if (item.kind === "plan") next = { what: "plan" };
    else if (item.kind === "todos") todos = item.todos.length ? { done: item.todos.filter((todo) => todo.status === "done").length, total: item.todos.length } : undefined;
    else if (item.kind === "check") {
      now = STAGES.indexOf("test");
      next = { what: "play" };
    } else if (item.kind === "agent") {
      said = item.text.trim().split("\n").find((line) => line.trim())?.replace(/[#*_`>]/g, "").trim().slice(0, SAID) || said;
      if (doing.what === "starting") doing = { what: "thinking" };
    } else if (item.kind === "tool") {
      next = doingOf(item.step, item.title);
      const target = item.step?.target?.split("\n")[0];
      const detail = item.step?.action === "edit" || item.step?.action === "write" ? target?.split(", ")[0]!.split(/[\\/]/).at(-1) : target?.replace(/^.*?\bomg\s+/, "").slice(0, 60);
      steps = [...steps.filter((step) => step.id !== item.id), { id: item.id, ...(next ? { doing: next } : {}), title: item.title, ...(detail ? { detail } : {}), status: item.status }].slice(-FEED);
      // Done: the agent is on to what comes next, which it hasn't said yet. What it just did stays shown meanwhile.
      if (!next && item.status === "running") next = { what: "thinking" };
    }
    if (!next) continue;
    doing = next;
    const stage = STAGE_OF[next.what];
    if (stage) now = STAGES.indexOf(stage);
    reached = Math.max(reached, now);
  }
  return { reached, now, doing: waiting ? { what: "waiting" } : doing, todos, since, steps, ...(said ? { said } : {}) };
}
