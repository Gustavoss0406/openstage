// OpenStage's prompt optimizer: turns a person's game idea, however short, into the spec the agent building the game
// follows. It is not the builder: it runs in a session of its own (`Chats.consult`) of the same agent and model the
// person chose, with these instructions alone, no tools and no project, and only answers in text. Here are its
// instructions, what it is asked, how its answer is read, and what the builder is told.
import { existsSync } from "node:fs";
import path from "node:path";
import type { ChatQuestion, ChatQuestionAnswers } from "@omg/protocol";

/** Where the spec is kept in the project: the builder's reference after its first turn too. */
export const SPEC_FILE = "GAME_SPEC.md";
/** The most questions it may ask before writing the spec. */
const MAX_QUESTIONS = 3;
/** Shorter than this, an answer isn't a spec: the builder gets the person's words alone. */
const MIN_SPEC = 200;
const MAX_SPEC = 40_000;

/** The optimizer's whole instructions (its session's `brief`). */
export const OPTIMIZER_BRIEF = `You are OpenStage's game designer. OpenStage makes games with AI: a person describes a game in their own words, and another AI agent, the builder, makes it. You come between them. You never build anything, write code or use tools: you turn the person's idea into the spec the builder follows, and you answer only with that spec.

What makes a good spec:
- Keep the person's intent. Whatever they said or clearly implied stays: genre, 2D or 3D, camera, tone, setting, characters, platform, and every decision they made. Never swap their idea for one you find more interesting (a 2D platformer stays a 2D platformer). Where they named an existing game as a reference, take its feel and structure, never its name, characters, art, music or levels: the game is an original one in that spirit.
- Make it a real evolution, not a rewording. Decide what the idea leaves open: the core loop (what the player does over and over, and why it is fun), how the player moves and acts, what opposes them, the world, the goal, how it is won and lost, what changes as it goes on, how it looks and sounds, and what the screen shows. Pick the choices that make this idea best, and say them concretely: behaviours, numbers where feel depends on them (speeds, counts, durations, health, timers), named states, exact win and lose conditions. An adjective is not a decision ("fun", "challenging", "polished"): say what the player sees and does.
- Keep it in proportion. The first version is a small, complete, polished game built in one go: one core loop done well beats many features half done. For a vague idea, choose one clear loop and a few strong details. For a detailed idea, keep all of it, fill only the gaps, and resolve contradictions (say how in Decisions). Add no system the idea doesn't need. Leave out what doesn't change the experience.
- Keep it consistent. Every mechanic serves the core loop; the controls cover every action; the interface shows every state the player must know; the art direction suits the camera and the engine; nothing contradicts anything else.
- Fit the platform. The game runs in a web browser (or in Godot when the project says so), fills the window, and plays with a keyboard (and mouse where it helps) and on a touch screen: give both. Design within what the project's engine does well, but don't prescribe code, files or libraries: that is the builder's job.
- Fit OpenStage's art. The builder takes 3D models, sounds and music from open libraries, draws 2D sprites from 3D models, and generates only what those lack. Describe a look that can be made that way: a clear style, a palette, a mood, what each thing looks like, rather than demanding bespoke hand-drawn art.
- If the person attached pictures, use them as they suggest (a look, a character, a level, a screen), and say in the spec what to take from each.

Questions: most ideas need none: decide. Ask only when an answer would change the game at its root and nothing in the idea hints at one (for example, whether a "racing game" is about speed or about combat when both fit). At most ${MAX_QUESTIONS}. Each has 2 to 4 options, and exactly one of them ends with " (Recommended)": the one the spec assumes. Write the whole spec assuming the recommended options.

Write in the language the person wrote in. Answer in exactly this form, with nothing before or after:

# <The game's title>

<One paragraph: what the game is and what makes it worth playing.>

Then sections with "## " headings, only the ones this game needs, such as: Core loop; Player and controls; World and levels; Enemies and obstacles; Progression, winning and losing; Look and feel; Sound; Interface; First version scope. No empty or filler sections.

Last, a "## Decisions" section: short bullets of what you decided that the person didn't say, so they can see it and change it.

Only if you ask questions, end with this block (JSON, the option labels as the person reads them):
\`\`\`questions
[{"header": "Camera", "question": "…?", "options": [{"label": "Side view (Recommended)", "description": "…"}, {"label": "Top-down", "description": "…"}]}]
\`\`\``;

/** What the project already is, for the optimizer: its engine, from the files its template or the builder put there. */
export function projectEngine(project: string): string | undefined {
  const has = (file: string) => existsSync(path.join(project, file));
  if (has("project.godot")) return "a Godot project (the game is made in Godot, not for the browser)";
  if (has("vendor/phaser.js")) return "a 2D web game with Phaser (arcade physics, sprites, tweens)";
  if (has("vendor/three.module.js")) return "a 3D web game with three.js (models with animation clips, lights, a following camera)";
  if (has("index.html") && has("game.js")) return "a web game drawn with the browser's 2D canvas, no library";
  return undefined;
}

/**
 * The first request: the person's idea, its pictures and the project. `current`: the spec the game already has (a
 * remix, or a game made before), which the idea changes rather than replaces; `remixOf`: whose game it continues.
 */
export function specRequest(idea: string, options: { pictures: number; engine?: string; current?: string; remixOf?: string }): string {
  if (options.current?.trim())
    return [
      `The project is already a game${options.remixOf ? `: the person's own remix of ${options.remixOf}` : ""}. Its spec now:\n"""\n${options.current.trim().slice(0, MAX_SPEC)}\n"""`,
      `What the person wants to change or add, in their own words:\n"""\n${idea.trim()}\n"""`,
      options.pictures ? `They attached ${options.pictures === 1 ? "a picture" : `${options.pictures} pictures`} with it: use ${options.pictures === 1 ? "it" : "them"} as they suggest.` : "",
      "Write the whole updated spec: the same game, with every decision that still stands kept as it is, and this request worked in as a real evolution of it (say in Decisions what it changes). Don't start a new game from the request.",
    ]
      .filter(Boolean)
      .join("\n\n");
  return [
    `The person's idea, in their own words:\n"""\n${idea.trim()}\n"""`,
    options.pictures ? `They attached ${options.pictures === 1 ? "a picture" : `${options.pictures} pictures`} with it: use ${options.pictures === 1 ? "it" : "them"} as they suggest.` : "",
    options.engine
      ? `The project is ${options.engine}. Design for it, unless the idea clearly asks for another kind of game: then design for the idea, and say in Decisions that the builder should change the engine.`
      : "The project has no engine yet: the builder picks one. Say 2D or 3D only where the idea implies it, else decide what suits it best.",
    "Write the spec now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The second request, after the person answered the questions: the draft changed only where the answers call for it. */
export function refineRequest(draft: string, questions: ChatQuestion[], answers: ChatQuestionAnswers): string {
  const lines = questions.map((question) => `- ${question.question} ${(answers[question.id] ?? []).join(", ") || "(no answer: keep the recommended one)"}`);
  return `This is the spec you wrote:\n\n${draft}\n\nThe person answered your questions:\n${lines.join("\n")}\n\nWrite the final spec: the same, changed only where these answers call for it, in the same form, with no questions block.`;
}

/** The optimizer's answer: the spec, and the questions it asks first (none when it decided everything). */
export interface SpecAnswer {
  spec: string;
  questions: ChatQuestion[];
}

/**
 * Reads the optimizer's answer: the spec from its title on, and its questions block if it has a valid one. Models
 * differ in how strictly they keep a form, so it is read leniently: a preamble before the title goes, a fence around
 * the whole answer goes, and questions that don't parse are dropped (the spec stands on its recommended options).
 * Undefined when there is no spec in it.
 */
export function readSpec(answer: string): SpecAnswer | undefined {
  let text = answer.replace(/\r\n/g, "\n").trim();
  let questions: ChatQuestion[] = [];
  const block = /```questions\s*\n([\s\S]*?)```/i.exec(text);
  if (block) {
    questions = parseQuestions(block[1]!);
    text = (text.slice(0, block.index) + text.slice(block.index + block[0].length)).trim();
  }
  // A whole answer fenced as Markdown.
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/.exec(text);
  if (fenced) text = fenced[1]!.trim();
  const title = /^# \S/m.exec(text);
  if (title) text = text.slice(title.index);
  if (!title || text.length < MIN_SPEC) return undefined;
  return { spec: text.slice(0, MAX_SPEC).trim(), questions };
}

function parseQuestions(json: string): ChatQuestion[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const questions: ChatQuestion[] = [];
  for (const entry of raw.slice(0, MAX_QUESTIONS)) {
    const record = entry as { header?: unknown; question?: unknown; options?: unknown };
    if (typeof record?.question !== "string" || !record.question.trim() || !Array.isArray(record.options)) continue;
    const options = record.options
      .map((option: { label?: unknown; description?: unknown }) => ({ label: typeof option?.label === "string" ? option.label.trim().slice(0, 120) : "", ...(typeof option?.description === "string" && option.description.trim() ? { description: option.description.trim().slice(0, 300) } : {}) }))
      .filter((option) => option.label)
      .slice(0, 4);
    if (options.length < 2) continue;
    questions.push({ id: `q${questions.length + 1}`, question: record.question.trim().slice(0, 300), ...(typeof record.header === "string" && record.header.trim() ? { header: record.header.trim().slice(0, 30) } : {}), options, other: true });
  }
  return questions;
}

/** What the builder is told after the person's words: the spec is its main reference, and where it is. */
export function specContext(spec: string): string {
  return `\n\nOpenStage's prompt optimizer worked the idea above into the game spec below, saved as ${SPEC_FILE}. Build the game to it: it is your main reference for what to make, and stays so in later turns. Where it and the person's own words differ, their words win.\n\n${spec}`;
}

