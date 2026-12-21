// OpenStage's contextual Skills (docs/decisions.md, "Skills chosen for the game"): a library of Skills about one kind
// of game, mechanic, camera or system each (a first-person weapon held in hands, parkour, survival needs), which no
// chat carries until the Context Analyzer (chat/analyzer.ts) picks them for a project. The pick is kept in the
// project (`.tibum/context.json`): required and recommended ones go to the agent as its Skills and in its brief, their
// visual checks to OpenStage's visual inspection; optional ones are only named. The library grows by adding a
// folder: a SKILL.md whose metadata says its category and what it needs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { readStored, refuseUnreadable, writeStoredAsync } from "../core/stored.ts";
import { builtinSkill, metadataOf, readSkillText } from "./library.ts";
import { type MarketSkill, searchSkills } from "./market.ts";

/** Where contextual Skills are, beside OpenStage's own Skills (`skills/contextual/<name>/SKILL.md`). */
export const CONTEXTUAL = "contextual";
/** The project's pick, kept with its chats. */
export const CONTEXT_FILE = ".tibum/context.json";
/** Skills a chat gets at most (required and recommended): more is more to read, not a better game. */
export const MAX_GIVEN = 8;
/** Picks kept in the project's history, newest. */
const MAX_HISTORY = 30;
/** Visual checks given to the inspector at most, from the given Skills in order. */
const MAX_CRITERIA = 24;

export type ContextLevel = "required" | "recommended" | "optional";
const LEVELS: ContextLevel[] = ["required", "recommended", "optional"];

/** One Skill of the library, as its SKILL.md says. */
export interface ContextSkill {
  name: string;
  description: string;
  /** Its group: camera, weapons, movement, survival… */
  category: string;
  /** Skills it builds on, given with it. */
  requires: string[];
  /** Skills it can't be given with (two answers to one question). */
  conflicts: string[];
  /** Skills often wanted with it, which it doesn't need. */
  related: string[];
  /** The engines it is about (three, phaser, canvas); none: any. */
  engines: string[];
  folder: string;
  /** Its SKILL.md's size in bytes: what a chat pays to read it. */
  size: number;
  /** What its "## Visual check" section asks of the screen. */
  visual: string[];
}

/** A Skill picked for the project. */
export interface ContextPick {
  name: string;
  level: ContextLevel;
  why: string;
  /** Who picked it: the analyzer, a Skill that needs it, or the person. */
  by: "analyzer" | "dependency" | "person";
  /** When it was first picked. */
  since: string;
}

export interface ContextChange {
  at: string;
  /** The request it was picked for, cut short. */
  request: string;
  added: string[];
  removed: string[];
}

/** What the history says for a change the person made. */
export const PERSON_REQUEST = "(the person)";

/** A Skill of the market that may answer a need the library doesn't. */
export interface MarketHint {
  need: string;
  /** `publisher/name`. */
  id: string;
  description: string;
}

/** The project's pick: what the game needs, what has no Skill yet, and how it changed. */
export interface ProjectContext {
  version: 1;
  updated?: string;
  skills: ContextPick[];
  /** Needs the game has that no Skill of the library answers yet. */
  open: string[];
  /** Names the analyzer gave that the library doesn't have. */
  missing: string[];
  /** Skills OpenStage found in the Skills market for open needs, for the builder to look at and add if they fit. */
  market?: MarketHint[];
  /** Skills the person took out: not picked again by the analyzer. */
  refused: string[];
  history: ContextChange[];
}

const EMPTY: ProjectContext = { version: 1, skills: [], open: [], missing: [], refused: [], history: [] };

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((each) => each.trim())
    .filter(Boolean);

/** The bullet lines of one `## <heading>` section of a SKILL.md. */
export function sectionLines(text: string, heading: string): string[] {
  const start = text.search(new RegExp(`^## ${heading}\\s*$`, "m"));
  if (start < 0) return [];
  const rest = text.slice(start).split("\n").slice(1);
  const end = rest.findIndex((line) => /^#{1,2} /.test(line));
  const lines: string[] = [];
  for (const line of end < 0 ? rest : rest.slice(0, end)) {
    if (/^\s*[-*] /.test(line)) lines.push(line.replace(/^\s*[-*] /, "").trim());
    else if (/^\s+\S/.test(line) && lines.length) lines[lines.length - 1] += ` ${line.trim()}`;
  }
  return lines;
}

/** The folders contextual Skills come from: OpenStage's library, then the person's own (`<home>/contextual`). */
export function contextFolders(home: string): string[] {
  const own = builtinSkill();
  return [...(own ? [path.join(path.dirname(own), CONTEXTUAL)] : []), path.join(home, CONTEXTUAL)];
}

/** The contextual Skills there are, by name: the first of a name wins, so OpenStage's can't be shadowed by accident. */
export function contextCatalog(home: string): ContextSkill[] {
  const byName = new Map<string, ContextSkill>();
  for (const root of contextFolders(home)) {
    let names: string[];
    try {
      names = readdirSync(root).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const folder = path.join(root, name);
      const file = path.join(folder, "SKILL.md");
      if (name.startsWith(".") || byName.has(name) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory() || !existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      const skill = readSkillText(text);
      if (!skill || skill.name !== name) continue;
      const meta = metadataOf(text);
      byName.set(name, {
        name,
        description: skill.description,
        category: meta["openstage-category"]?.trim() || "other",
        requires: list(meta["openstage-requires"]),
        conflicts: list(meta["openstage-conflicts"]),
        related: list(meta["openstage-related"]),
        engines: list(meta["openstage-engines"]),
        folder,
        size: Buffer.byteLength(text),
        visual: sectionLines(text, "Visual check"),
      });
    }
  }
  return [...byName.values()];
}

function checkContext(value: Record<string, unknown>): ProjectContext | undefined {
  if (value.version !== 1 || !Array.isArray(value.skills)) return undefined;
  const strings = (each: unknown) => (Array.isArray(each) ? each.filter((one): one is string => typeof one === "string") : []);
  const skills = value.skills.filter(
    (each): each is ContextPick => typeof each === "object" && each !== null && typeof (each as ContextPick).name === "string" && LEVELS.includes((each as ContextPick).level),
  );
  return {
    version: 1,
    ...(typeof value.updated === "string" ? { updated: value.updated } : {}),
    skills,
    open: strings(value.open),
    missing: strings(value.missing),
    ...(Array.isArray(value.market) ? { market: value.market.filter((each): each is MarketHint => typeof each === "object" && each !== null && typeof (each as MarketHint).id === "string" && typeof (each as MarketHint).need === "string").map(({ need, id, description }) => ({ need, id, description: typeof description === "string" ? description : "" })) } : {}),
    refused: strings(value.refused),
    history: Array.isArray(value.history) ? (value.history as ContextChange[]) : [],
  };
}

/** The project's pick; empty when none was made. */
export function readContext(project: string): ProjectContext {
  return readStored(path.join(project, CONTEXT_FILE), EMPTY, checkContext).value;
}

/** Keeps the project's pick; refuses to write over one this version can't read. */
export async function writeContext(project: string, context: ProjectContext): Promise<void> {
  refuseUnreadable(readStored(path.join(project, CONTEXT_FILE), EMPTY, checkContext), CONTEXT_FILE);
  await writeStoredAsync(path.join(project, CONTEXT_FILE), context);
}

/** What the analyzer answered, read: the Skills the game needs now, the ones it no longer needs, needs without one. */
export interface Analysis {
  skills: { name: string; level: ContextLevel; why: string }[];
  drop: { name: string; why: string }[];
  open: string[];
}

/**
 * The project's new pick from the analyzer's answer: what it picked joins what was there (a pick goes only when the
 * analyzer drops it or the person takes it out), what a picked Skill requires comes with it at its level, of two that
 * conflict the higher level stays, and past MAX_GIVEN the last recommended ones become optional. Names the library
 * doesn't have are kept as missing; what the person put in or took out stays so.
 */
export function mergeAnalysis(before: ProjectContext, analysis: Analysis, catalog: ContextSkill[], request: string, at: string): { context: ProjectContext; added: string[]; removed: string[] } {
  const known = new Map(catalog.map((skill) => [skill.name, skill]));
  const rank = (level: ContextLevel) => LEVELS.indexOf(level);
  const picks = new Map(before.skills.map((pick) => [pick.name, { ...pick }]));
  const missing = new Set<string>();
  const dropped = new Set(analysis.drop.map((each) => each.name));
  for (const name of dropped) {
    const pick = picks.get(name);
    if (pick && pick.by !== "person") picks.delete(name);
  }
  for (const wanted of analysis.skills) {
    if (!known.has(wanted.name)) {
      missing.add(wanted.name);
      continue;
    }
    if (before.refused.includes(wanted.name) || dropped.has(wanted.name)) continue;
    const had = picks.get(wanted.name);
    if (had?.by === "person") continue;
    picks.set(wanted.name, { name: wanted.name, level: wanted.level, why: wanted.why || had?.why || "", by: "analyzer", since: had?.since ?? at });
  }
  // What the picked ones need, at their level at least (the person's level stays), until nothing new comes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const pick of Array.from(picks.values())) {
      for (const need of known.get(pick.name)?.requires ?? []) {
        if (!known.has(need) || before.refused.includes(need)) continue;
        const had = picks.get(need);
        if (!had) {
          picks.set(need, { name: need, level: pick.level, why: `needed by ${pick.name}`, by: "dependency", since: at });
          changed = true;
        } else if (had.by !== "person" && rank(pick.level) < rank(had.level)) {
          had.level = pick.level;
          changed = true;
        }
      }
    }
  }
  // Dependencies whose Skills went go with them, down the chain.
  for (let changed = true; changed; ) {
    changed = false;
    for (const pick of Array.from(picks.values())) {
      if (pick.by === "dependency" && ![...picks.values()].some((other) => other !== pick && known.get(other.name)?.requires.includes(pick.name))) {
        picks.delete(pick.name);
        changed = true;
      }
    }
  }
  // Of two that conflict, the person's choice stays, else the higher level (the older one when equal).
  const ordered = [...picks.values()].sort((a, b) => Number(b.by === "person") - Number(a.by === "person") || rank(a.level) - rank(b.level) || a.since.localeCompare(b.since));
  const kept: ContextPick[] = [];
  for (const pick of ordered) {
    const clash = kept.some((other) => known.get(other.name)?.conflicts.includes(pick.name) || known.get(pick.name)?.conflicts.includes(other.name));
    if (!clash) kept.push(pick);
  }
  // A chat gets at most MAX_GIVEN; the rest are named only.
  let given = 0;
  for (const pick of kept) {
    if (pick.level === "optional") continue;
    if (++given > MAX_GIVEN && pick.level === "recommended") pick.level = "optional";
  }
  const names = (picks: ContextPick[]) => new Set(picks.map((pick) => pick.name));
  const was = names(before.skills);
  const now = names(kept);
  const added = [...now].filter((name) => !was.has(name));
  const removed = [...was].filter((name) => !now.has(name));
  const history = added.length || removed.length ? [...before.history, { at, request: request.slice(0, 300), added, removed }].slice(-MAX_HISTORY) : before.history;
  const context: ProjectContext = {
    version: 1,
    updated: at,
    skills: kept.sort((a, b) => rank(a.level) - rank(b.level) || a.name.localeCompare(b.name)),
    open: analysis.open.slice(0, 12),
    missing: [...missing].slice(0, 12),
    refused: before.refused,
    history,
  };
  return { context, added, removed };
}

/** The person puts a Skill in (at `level`) or takes it out; the analyzer leaves both so. */
export function pinContext(before: ProjectContext, catalog: ContextSkill[], change: { add?: string; remove?: string; level?: ContextLevel }, at: string): ProjectContext {
  const known = new Set(catalog.map((skill) => skill.name));
  let skills = [...before.skills];
  let refused = [...before.refused];
  const history = [...before.history];
  if (change.add) {
    if (!known.has(change.add)) throw new Error(`No contextual Skill ${change.add}`);
    skills = [...skills.filter((pick) => pick.name !== change.add), { name: change.add, level: change.level ?? "required", why: "the person chose it", by: "person", since: at }];
    refused = refused.filter((name) => name !== change.add);
    history.push({ at, request: PERSON_REQUEST, added: [change.add], removed: [] });
  }
  if (change.remove) {
    skills = skills.filter((pick) => pick.name !== change.remove);
    if (!refused.includes(change.remove)) refused.push(change.remove);
    history.push({ at, request: PERSON_REQUEST, added: [], removed: [change.remove] });
  }
  return { ...before, updated: at, skills, refused, history: history.slice(-MAX_HISTORY) };
}

/** The picks a chat gets as its Skills, in the library: required, then recommended. */
export function givenSkills(home: string, project: string): ContextSkill[] {
  const picks = readContext(project).skills.filter((pick) => pick.level !== "optional");
  const known = new Map(contextCatalog(home).map((skill) => [skill.name, skill]));
  return picks.flatMap((pick) => known.get(pick.name) ?? []);
}

/**
 * The brief's section on the game's Skills: each given one, its level and why, and which to read before working on
 * what; the ones picked by this turn's analysis first, to read now; optional ones by name; needs without a Skill.
 */
export function contextBrief(project: string, fresh: string[] = []): string | undefined {
  const context = readContext(project);
  if (!context.skills.length && !context.open.length) return undefined;
  const given = context.skills.filter((pick) => pick.level !== "optional");
  const optional = context.skills.filter((pick) => pick.level === "optional");
  const line = (pick: ContextPick) => `- ${pick.name} (${pick.level}${fresh.includes(pick.name) ? ", new now" : ""}): ${pick.why || "picked for this game"}`;
  const now = given.filter((pick) => fresh.includes(pick.name)).map((pick) => pick.name);
  return [
    "## Skills for this game (OpenStage's Context Analyzer)",
    "",
    "Picked from what this game is and what is asked now. Each says how to build its part right in this runtime and how to check it: follow it for that part, and where it differs from what you would do from memory, it wins. OpenStage's own Skill (tibum) outranks them on `omg`, checks and when a game is done.",
    ...given.map(line),
    ...(now.length ? ["", `Read now, before this turn's work: ${now.map((name) => `\`omg skill show ${name}\``).join(", ")}. Read any other one above before working on its part, if you haven't in this chat.`] : ["", "Read one above with `omg skill show <name>` before working on its part, if you haven't in this chat."]),
    ...(optional.length ? ["", `Also there if a part needs it: ${optional.map((pick) => pick.name).join(", ")}.`] : []),
    ...(context.open.length ? ["", `Needs no Skill covers yet (build them with care, from the spec): ${context.open.join("; ")}.`] : []),
    ...(context.market?.length
      ? ["", "OpenStage found Skills in the Skills market that may answer those needs. Look at what one brings with `omg skill add <id> --project` (installs nothing), add it with `--yes` if it fits this game, then read it (the find-skills Skill says how):", ...context.market.map((hint) => `- ${hint.need}: \`${hint.id}\` — ${hint.description.slice(0, 160)}`)]
      : []),
    "",
    "Others: `omg skill catalog --query <words>` lists the library; `omg skill context` shows this game's pick.",
  ].join("\n");
}

/** What the given Skills ask the screen to show, for the visual inspector: one line each, the first MAX_CRITERIA. */
export function contextCriteria(home: string, project: string): string[] {
  return givenSkills(home, project)
    .flatMap((skill) => skill.visual.map((line) => `${line} (${skill.name})`))
    .slice(0, MAX_CRITERIA);
}

/** Hints a pick carries at most. */
const MAX_HINTS = 4;

/**
 * For each open need, the market Skill that answers at least half its words, best first, if the project doesn't
 * have one by that name already; at most MAX_HINTS in all.
 */
export function marketHints(open: string[], market: readonly MarketSkill[], installed: ReadonlySet<string>): MarketHint[] {
  const hints: MarketHint[] = [];
  for (const need of open) {
    const count = need.split(/[^a-z0-9]+/i).filter((word) => word.length > 1).length;
    const found = searchSkills(market, need, undefined, Math.max(1, Math.ceil(count / 2))).find((skill) => !installed.has(skill.name) && !hints.some((hint) => hint.id === skill.id));
    if (found) hints.push({ need, id: found.id, description: found.description });
    if (hints.length >= MAX_HINTS) break;
  }
  return hints;
}

/** A game's pick, as `omg skill context` says it. */
export function describeContext(pick: ProjectContext): { text: string; data: ProjectContext } {
  const by = (each: ProjectContext["skills"][number]) => (each.by === "person" ? "by you" : each.by === "dependency" ? "needed by another" : "by the analyzer");
  const lines = pick.skills.map((each) => `${each.name} (${each.level}, ${by(each)}): ${each.why}`);
  return {
    text: [
      ...(lines.length ? lines : ["No Skills picked for this game yet: the Context Analyzer picks them before a turn (chat.skills)."]),
      ...(pick.open.length ? [`No Skill yet for: ${pick.open.join("; ")}`] : []),
      ...(pick.market?.length ? [`In the Skills market for it: ${pick.market.map((hint) => `${hint.id} (${hint.need})`).join(", ")}`] : []),
      ...(pick.missing.length ? [`Not in the library: ${pick.missing.join(", ")}`] : []),
      ...(pick.refused.length ? [`Taken out by you: ${pick.refused.join(", ")}`] : []),
    ].join("\n"),
    data: pick,
  };
}
