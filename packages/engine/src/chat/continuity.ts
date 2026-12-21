// OpenStage's project brief: what the agent building a game needs at every turn, rebuilt each time from the project's
// own files and chat records rather than left to the agent's memory of the conversation. Agents summarize their
// conversation when it grows (and say so, or not), a new chat starts with none of it, and a session that can't carry on
// is told only its latest part: each loses first what was said first, which is what the game is. So the engine
// tells it again, whole, with every turn, and with OpenStage's protocol (`PROTOCOL`).
//
// It keeps apart what the person asked for, the spec, the decisions taken, what is in the project now (read from the
// files), and what each turn changed (from the files' checkpoints, not from what the agent said it did).
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ChatItem } from "@omg/protocol";
import { checkCompliance } from "../project/compliance.ts";
import { assetKind, projectFiles } from "../project/contents.ts";
import { contextBrief } from "../skills/context.ts";
import { listSkills } from "../skills/library.ts";
import { PLAN_FILE } from "./check.ts";
import { foldedItems, oneLine } from "./describe.ts";
import { projectEngine, SPEC_FILE } from "./spec.ts";
import { CHATS_FOLDER, readChat } from "./store.ts";
import { remixBrief } from "../share/remix.ts";

/** The spec as given in a brief, at most; the file has the rest. */
const SPEC_CHARS = 16_000;
/** The person's first request, at most. */
const INTENT_CHARS = 2_000;
/** Requests listed one by one, newest; older ones are counted. */
const RECENT_TURNS = 12;

/** One request to an agent in the project, as its chat's record has it. */
export interface Step {
  chat: string;
  title: string;
  at: string;
  request: string;
  /** The files the turn changed, from its checkpoint; empty when none. */
  changed: string[];
  /** The person undid its changes. */
  undone: boolean;
  /** OpenStage's last check of the game after it. */
  check?: string;
  /** The agent's own last words on it: what it said, not proof. */
  said?: string;
}

/**
 * OpenStage's way of working, given with every turn: what a careful game studio does that an agent skips when left to
 * itself, above all checking by eye that what it made is what was asked.
 */
export const PROTOCOL = `## OpenStage's protocol (this turn and every turn)

1. Follow the OpenStage Skill (tibum): \`omg\` does OpenStage's work (pictures, sounds, models from its libraries, playtests, checks), and \`omg check\` says what the game's code must use.
2. Every 3D model you bring in, from a library or a generator: before it goes in the game, run \`omg vision model <file> --expect "<what it must be: the thing, its colours, its pose>"\`. It renders the model from several sides and measures it (size, which way is up and forward, where its origin is, triangles, clips). Fix what it reports (scale, facing, material, a wrong model: take another) before you use it, and place it from the measures, not by guessing.
3. After every change, play what you changed and look: \`omg play\` with \`shot\` steps through each mechanic you touched (move, aim, shoot, jump, a menu), then \`omg vision inspect --expect "<what the screen should show>"\` on the game, or look at the screenshots yourself if you read pictures. Hold each frame against the request: a weapon floating away from the hands or off where a first-person view holds it, a character sliding instead of walking, the wrong colour or model, interface cut off, the frame rate. Fix and play again until it matches; say what you saw, with the screenshot.
4. Don't call something done that you haven't seen working on screen. Say plainly what you couldn't check.
5. Finish what was asked before you end the turn. Asked for a game, that is the whole game, not a first version: keep its \`Done when\` list in ${PLAN_FILE} (the Skill's "When a game is finished"), work on until every line is proved by a playtest, then make the two polish passes. Asked for a change, that is the change, proved, with the rest still working. Don't ask whether it is good enough, whether to go on, or offer as next steps what the request already needs: do it. Stop early only for something only the person can decide or give, for what still fails after three different attempts, or when they asked for less; then say first that it isn't finished and what is open. Don't propose publishing an unfinished game.`;

/**
 * The whole brief, for the end of the person's message; `specGiven` when the message already carries the spec (the
 * prompt optimizer's first turn).
 */
export async function wholeBrief(home: string, project: string, options: { specGiven?: boolean; now?: Now; fresh?: string[] } = {}): Promise<string | undefined> {
  const [all, spec, plan, state, skills, remix] = await Promise.all([projectSteps(project), readText(path.join(project, SPEC_FILE)), readText(path.join(project, PLAN_FILE)), projectState(project), skillNames(home, project), remixBrief(project)]);
  const steps = earlier(all, options.now);
  const sections: string[] = [];
  // A remix: someone else's game, continued. Said first, so nothing after reads as a game started from nothing.
  if (remix) sections.push(remix);
  const intent = steps.find((step) => step.request);
  if (intent) sections.push(`## What the person set out to make\n\nTheir first request (${day(intent.at)}):\n"""\n${clip(intent.request, INTENT_CHARS)}\n"""`);
  if (spec?.trim() && !options.specGiven)
    sections.push(`## The game spec (${SPEC_FILE}): the main reference\n\nWhat the game is to be, as the person agreed; it outranks what earlier turns assumed. Keep the game true to it, and when the person changes their mind, change the spec too.\n"""\n${clip(spec.trim(), SPEC_CHARS, `… (cut short: read ${SPEC_FILE} for the rest)`)}\n"""`);
  else if (!spec?.trim()) sections.push(`## The game spec\n\nThere is no ${SPEC_FILE}: the person's requests and the project itself say what the game is.`);
  const decisions = decisionLines(plan);
  if (decisions.length) sections.push(`## Decisions that stand (${PLAN_FILE})\n\n${decisions.join("\n")}`);
  sections.push(`## The project now (read from its files just now)\n\n${state}`);
  if (steps.length) sections.push(`## How it got here\n\nThe requests made in this project, oldest first. What each changed comes from the files, not from what was said; an undone one changed nothing that stays, and the files today outrank all of it.\n\n${history(steps)}`);
  const picked = contextBrief(project, options.fresh);
  if (picked) sections.push(picked);
  sections.push(
    `## What still holds\n\nThe instructions OpenStage gave you at the start hold for every turn, however long the chat.${skills.length ? ` Your Skills here: ${skills.join(", ")}; use the one a task is about.` : ""} The person's new request is about this same game: fit it into what is here, and say so if it can't be done without changing something they decided.`,
    PROTOCOL,
  );
  return wrap(`Made from the project's files and chat records just now. Your memory of earlier turns may be summarized or missing, and this is what holds: where they differ, trust this and the files.\n\n${sections.join("\n\n")}`);
}

/** The request being sent now, by its chat and time: not part of the history it is told. */
export interface Now {
  chat: string;
  at: string;
}

const earlier = (steps: Step[], now: Now | undefined) => (now ? steps.filter((step) => !(step.chat === now.chat && step.at === now.at)) : steps);

/** The project's requests across its chats, oldest first; plugin pages' chats and turns gone back over are left out. */
export async function projectSteps(project: string): Promise<Step[]> {
  const names = await readdir(path.join(project, CHATS_FOLDER)).catch(() => [] as string[]);
  const all: Step[] = [];
  for (const name of names) if (name.endsWith(".jsonl")) all.push(...(await chatSteps(project, name.slice(0, -".jsonl".length))));
  return all.sort((a, b) => a.at.localeCompare(b.at));
}

const cache = new Map<string, { stamp: string; steps: Step[] }>();

/** A chat's steps, read again only when its record changed. */
async function chatSteps(project: string, id: string): Promise<Step[]> {
  const file = path.join(project, CHATS_FOLDER, `${id}.jsonl`);
  const info = await stat(file).catch(() => undefined);
  if (!info) return [];
  const stamp = `${info.size}:${info.mtimeMs}`;
  const cached = cache.get(file);
  if (cached?.stamp === stamp) return cached.steps;
  const chat = readChat(project, id);
  const steps = chat && !chat.meta.panel ? stepsOf(id, chat.meta.title, chat.items) : [];
  cache.set(file, { stamp, steps });
  return steps;
}

/** A chat's items as requests and what came of each. */
export function stepsOf(chat: string, title: string, items: ChatItem[]): Step[] {
  const folded = foldedItems(items);
  const steps: Step[] = [];
  let step: Step | undefined;
  for (const item of items) {
    if (folded.has(item.id)) continue;
    if (item.kind === "user") {
      // OpenStage's own request for fixes belongs to the turn it checked.
      if (item.check && step) continue;
      const text = item.text.trim();
      // Commands to the agent's program (`/compact`) aren't requests about the game.
      if (!text || /^\/[\w-]+(\s|$)/.test(text)) {
        step = undefined;
        continue;
      }
      step = { chat, title, at: item.at, request: text, changed: [], undone: false };
      steps.push(step);
      continue;
    }
    if (!step) continue;
    if (item.kind === "changes") {
      for (const file of item.files) if (!step.changed.includes(file.path)) step.changed.push(file.path);
      if (item.undone) step.undone = true;
    } else if (item.kind === "check") {
      step.check = item.status === "passed" ? "passed" : item.status === "failed" ? `${item.problems.length} ${item.problems.length === 1 ? "problem" : "problems"} left` : "partly checked";
    } else if (item.kind === "agent" && item.text.trim()) {
      step.said = item.text.trim();
    }
  }
  return steps;
}

function history(steps: Step[]): string {
  const recent = steps.slice(-RECENT_TURNS);
  const older = steps.length - recent.length;
  const lines = recent.map(stepLine);
  return `${older ? `(${older} earlier ${older === 1 ? "request" : "requests"}, the first one above, then: ${steps
    .slice(1, older)
    .map((step) => `"${oneLine(step.request, 60)}"`)
    .slice(-20)
    .join("; ")})\n` : ""}${lines.join("\n")}`;
}

function stepLine(step: Step): string {
  const changed = step.undone ? "undone, so nothing of it stays" : step.changed.length ? `changed ${step.changed.slice(0, 6).join(", ")}${step.changed.length > 6 ? ` and ${step.changed.length - 6} more` : ""}` : "changed no files";
  const said = step.said ? `; the agent said: "${oneLine(step.said, 160)}"` : "";
  return `- ${day(step.at)} "${oneLine(step.request, 200)}": ${changed}${step.check ? `; OpenStage's check: ${step.check}` : ""}${said}`;
}

/** How the project stands, from its files: its engine, code, assets and models. */
async function projectState(project: string): Promise<string> {
  const [listed, compliance] = await Promise.all([projectFiles(project, 2_000).catch(() => undefined), checkCompliance(project).catch(() => undefined)]);
  const lines: string[] = [];
  const engine = projectEngine(project);
  lines.push(`- Made as ${engine ?? "a project whose engine its files don't say yet"}.`);
  const files = (listed?.files ?? []).filter((file) => !file.path.startsWith(".") && !file.path.startsWith("vendor/") && !file.path.includes("/."));
  const code = files.filter((file) => !assetKind(file.path) && /\.(js|mjs|ts|html|css|json|gd|tscn|tres|cs|lua|md)$/i.test(file.path));
  if (code.length) {
    const shown = [...code].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 25);
    lines.push(`- Its own files (newest first): ${shown.map((file) => `${file.path} (${size(file.size)})`).join(", ")}${code.length > shown.length ? `, and ${code.length - shown.length} more` : ""}.`);
  } else lines.push("- No code yet.");
  const counts = new Map<string, number>();
  for (const file of files) {
    const kind = assetKind(file.path);
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  if (counts.size) lines.push(`- Media: ${[...counts].map(([kind, count]) => `${count} ${kind === "audio" ? "sounds" : `${kind}s`}`).join(", ")}.`);
  if (compliance?.models.length)
    lines.push(`- Models: ${compliance.models.slice(0, 12).map((model) => `${model.path}${model.clips.length ? ` [clips: ${model.clips.slice(0, 8).join(", ")}]` : ""}`).join("; ")}${compliance.models.length > 12 ? `; and ${compliance.models.length - 12} more` : ""}.`);
  if (compliance?.findings.length) lines.push(`- OpenStage's rules it breaks now (omg check): ${compliance.findings.map((finding) => finding.rule).join(", ")}.`);
  return lines.join("\n");
}

async function skillNames(home: string, project: string): Promise<string[]> {
  try {
    return listSkills(home, project)
      .filter((skill) => skill.on)
      .slice(0, 16)
      .map((skill) => skill.name);
  } catch {
    return [];
  }
}

/** GAME_PLAN.md's lines that say a choice was made on purpose, and its Decisions section. */
function decisionLines(plan: string | undefined): string[] {
  if (!plan) return [];
  const lines = plan.split("\n");
  const picked: string[] = [];
  let inDecisions = false;
  for (const line of lines) {
    if (/^#{1,6}\s/.test(line)) inDecisions = /decision/i.test(line);
    else if (inDecisions && line.trim()) picked.push(line);
    else if (/^\s*[-*]?\s*Deliberate:/i.test(line)) picked.push(line);
  }
  return picked.slice(0, 40).map((line) => (line.trim().startsWith("-") || line.trim().startsWith("*") ? line.trim() : `- ${line.trim()}`));
}


/** The brief as a block of its own after the message (and after what a driver adds to it), for the agent to tell apart. */
export const BRIEF_TAG = "project brief from OpenStage";
const wrap = (text: string) => `\n\n<${BRIEF_TAG}>\n${text}\n</${BRIEF_TAG}>`;

const clip = (text: string, length: number, more = "…") => (text.length > length ? `${text.slice(0, length)}\n${more}` : text);
const day = (iso: string) => iso.slice(0, 10);
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

async function readText(file: string): Promise<string | undefined> {
  return readFile(file, "utf8").catch(() => undefined);
}
