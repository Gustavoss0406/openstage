// OpenStage's Context Analyzer (docs/decisions.md, "Skills chosen for the game"): before a turn, a session of its own
// of the chat's agent and model, like the prompt optimizer, reads what the game is (the first request, the spec, the
// project's engine and files, the requests since), what is asked now and what was picked before, and picks from the
// library of contextual Skills (skills/context.ts) what the game needs: by what the game does, not by the words used.
// Its answer is JSON; the engine merges it with the pick before (dependencies, conflicts, the budget) and keeps it.
import type { Analysis, ContextLevel, ContextSkill, ProjectContext } from "../skills/context.ts";

/** The spec as the analyzer gets it, at most: its genre, camera and mechanics come first. */
const SPEC_CHARS = 8_000;
const REQUEST_CHARS = 3_000;
/** Earlier requests it gets, newest. */
const EARLIER = 6;

/** How the analyzer's brief starts (the fake agent answers it as the analyzer). */
export const ANALYZER_MARK = "You are OpenStage's Context Analyzer.";

export const ANALYZER_BRIEF = `${ANALYZER_MARK} OpenStage makes web games with AI: an agent, the builder, writes the game. It builds better with Skills: documents on one kind of game, mechanic, camera or system each, with what to do in this runtime and how to check it. Giving it Skills it doesn't need costs its attention and confuses small models; missing one it needs makes that part come out wrong (a first-person gun floating with no hands, a character running into walls). You pick, from a library you are given, the Skills the game needs now. You never build anything or use tools, and you answer only with JSON.

How to pick:
- Read what the game does, not the words used. "Run along walls, jump between buildings, climb facades" is parkour and climbing even though nobody said so. "Survive on an island, hungry and thirsty, chopping wood to build a hut" is survival needs, gathering and crafting, and building.
- Follow what the game implies: a first-person game where the player holds a weapon needs the weapon held in hands in view (the viewmodel) as well as shooting; a game with enemies that hunt the player needs enemy behaviour.
- Pick only what the spec or a request supports. A shared word is not a reason ("adventure" is not an RPG; "tower" is not tower defense). A vague idea gets few Skills: the camera and movement it clearly has, and its open questions as needs, not a guess at a dozen systems.
- Levels: "required": that part of the game can't be right without it, and it is in the game now or asked for now. "recommended": a part of the game it improves. "optional": it may help later. Usually 2 to 6 required or recommended; never more than 8.
- The game keeps what it had. You get the Skills picked before: keep them unless the game no longer has that part, and then put them in "drop" with why. A small change ("make the jump higher", "change the colours") changes nothing: answer with the same Skills.
- A Skill's "needs" come with it by themselves: don't list them.
- A need no Skill in the library answers goes in "open", in a few words (for example "card trading between players").

Answer with exactly this JSON and nothing else:
{"needs": ["<what the game needs, a few words each>"], "skills": [{"name": "<a name from the library>", "level": "required" | "recommended" | "optional", "why": "<the part of this game it is for, in a few words>"}], "drop": [{"name": "<a Skill picked before>", "why": "<why the game no longer needs it>"}], "open": ["<a need no Skill answers>"]}`;

const quote = (text: string, most: number) => `"""\n${text.length > most ? `${text.slice(0, most)}\n…` : text}\n"""`;

/** The library as the analyzer reads it: a line a Skill, by category. */
export function catalogLines(catalog: ContextSkill[]): string {
  const categories = [...new Set(catalog.map((skill) => skill.category))].sort();
  return categories
    .map((category) => {
      const skills = catalog.filter((skill) => skill.category === category);
      return `${category}:\n${skills.map((skill) => `- ${skill.name}: ${skill.description}${skill.requires.length ? ` (needs: ${skill.requires.join(", ")})` : ""}${skill.engines.length ? ` [${skill.engines.join(", ")}]` : ""}`).join("\n")}`;
    })
    .join("\n\n");
}

/** What the analyzer is asked: the game, what is asked now, what was picked before, and the library. */
export function analyzerRequest(input: { request: string; intent?: string; spec?: string; engine?: string; files?: string; earlier?: string[]; before: ProjectContext; catalog: ContextSkill[] }): string {
  const picked = input.before.skills.map((pick) => `- ${pick.name} (${pick.level}${pick.by === "person" ? ", chosen by the person: keep" : pick.by === "dependency" ? ", needed by another" : ""}): ${pick.why}`);
  return [
    input.intent && input.intent !== input.request ? `The person's first request for this game:\n${quote(input.intent, REQUEST_CHARS)}` : "",
    input.spec ? `The game spec:\n${quote(input.spec, SPEC_CHARS)}` : "",
    input.earlier?.length ? `Requests since, oldest first:\n${input.earlier.slice(-EARLIER).map((request) => `- ${request.replace(/\s+/g, " ").slice(0, 300)}`).join("\n")}` : "",
    `What the project is now: ${input.engine ?? "no engine chosen yet"}${input.files ? `; ${input.files}` : ""}.`,
    `The request now:\n${quote(input.request, REQUEST_CHARS)}`,
    picked.length ? `Skills picked before:\n${picked.join("\n")}` : "No Skills were picked before: this is the game's first pick.",
    input.before.refused.length ? `The person took these out; don't pick them: ${input.before.refused.join(", ")}.` : "",
    `The library:\n\n${catalogLines(input.catalog)}`,
    "Pick now; JSON only.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const LEVELS: ContextLevel[] = ["required", "recommended", "optional"];

/** The analyzer's answer, read leniently (fenced, or with words around it); undefined when it has no JSON object. */
export function readAnalysis(answer: string): Analysis | undefined {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!Array.isArray(raw.skills)) return undefined;
  const text = (value: unknown, most: number) => (typeof value === "string" ? value.trim().slice(0, most) : "");
  const name = (value: unknown) => text(value, 60).toLowerCase();
  const skills = raw.skills.flatMap((each) => {
    const entry = each as { name?: unknown; level?: unknown; why?: unknown } | null;
    const level = LEVELS.includes(entry?.level as ContextLevel) ? (entry!.level as ContextLevel) : "recommended";
    return name(entry?.name) ? [{ name: name(entry?.name), level, why: text(entry?.why, 200) }] : [];
  });
  const drop = (Array.isArray(raw.drop) ? raw.drop : []).flatMap((each) => {
    const entry = each as { name?: unknown; why?: unknown } | null;
    return name(entry?.name) ? [{ name: name(entry?.name), why: text(entry?.why, 200) }] : [];
  });
  const open = (Array.isArray(raw.open) ? raw.open : []).map((each) => text(each, 120)).filter(Boolean);
  return { skills, drop, open };
}
