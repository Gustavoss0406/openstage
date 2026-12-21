// A scripted stand-in for a coding agent, for tests (`OMG_TEST_ENTRIES=1` adds it as agent `fake`). What it does
// depends on words in the message:
//   tool   runs a pretend tool call
//   to-do  keeps a three-step to-do list: the first step done, the second under way
//   ask    asks for a yes to write notes.txt (or the .txt file the message names) before going on, and says what it got
//   (plan mode)  proposes a two-step plan for the message and changes nothing
//   choose asks two questions with choices (an art style, one or your own; levels, several) and says the answers
//   slow   writes a line every 20 ms, up to 500, until stopped
//   ponder says nothing for 1.5 s, then "Let me think.", then nothing again until stopped
//   draw a dot  makes .tibum/media/dot.png with a pretend OpenStage entry that says where it saved it
//   crash  quits mid-turn
//   which model  says the model it is on
//   what effort  says the effort it thinks at ("its own" when none was set)
//   (OpenStage's check asking for a fix)  puts fixed.html in place of index.html if there is one; else it says it fixed it and
//          ends with an error, as a turn does when no free model is up
//   (OpenStage asking for a round)  puts plan-next.md in place of GAME_PLAN.md if there is one; else ticks the plan's
//          first open line, unless that line says "stuck"
//   write <file> <text>  writes the file in the project (once per message; \\n and \\0 in the text are a newline and a NUL); delete <file> removes it
//   count  reports what the turn spent: 12,000 tokens in (10,000 from cache) and 340 out
//   (Save as a Skill)  writes .agents/skills/level-tips/SKILL.md and says so
//   exhausted  stops at a usage limit that resets in an hour, as Claude Code and Codex report one
//   recall  says the messages its session has (their first lines), and whether it was told what was said before
//   your instructions  says the instructions it was started with
//   your brief  says OpenStage's project brief that came after the message ("none" without one)
// Started with OpenStage's Context Analyzer's brief, it picks Skills by "pick <name> [level]", "drop <name>" and
// "lacking <need>" in the request (no JSON when it says "garble").
// Started with a `brief` (the prompt optimizer's session), it answers with a game spec instead: titled from the idea,
// saying its model, its brief's first words, the project it was told about and how many pictures came; with a
// questions block when the idea says "unclear"; with no spec at all when it says "no spec"; slowly (2 s) when it says
// "slowly"; and, asked to rewrite it with the person's answers, the spec again with them.
// Anything else: it replies "You said: <message>", how many pictures came with it and where the other files are. A resumed session says so
// in its first reply. Its models: Fake Small (the default) and Fake Large, which thinks at low, medium or high; its `/` commands: /wave and /compact
// (said back like any message). When a message includes "call it <name>" and tibum.json still carries the
// "Untitled Project" placeholder title, it updates tibum.json's title in place (mirroring real agents).
// Its sessions go back "through" a turn, as Claude Code's do. /compact (or "summarize yourself" in a message) reports the
// conversation summarized, as an agent's own compaction does.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { UNTITLED_PROJECT } from "@omg/protocol";
import { PROJECT_FILE } from "../project/paths.ts";
import { type AgentDriver, withInstructions } from "./driver.ts";
import { INSPECTOR_MARK } from "../vision/inspect.ts";
import { CHOOSER_MARK } from "../vision/choose.ts";
import { ANALYZER_MARK } from "./analyzer.ts";
import { relativePath } from "../core/relative.ts";

let sessions = 0;
/** Each session's messages, with the mark of the turn each started. */
const histories = new Map<string, { mark: string; text: string }[]>();

/** A 1×1 orange PNG, the picture `draw a dot` makes. */
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const INSTRUCTIONS = "You are a fake agent in a test, working on the game in the current folder.";

export const fakeDriver: AgentDriver = {
  title: "Fake agent",
  instructions: INSTRUCTIONS,
  forks: "through",
  plans: true,
  sees: () => true,
  models: async () => [
    { id: "fake-small", title: "Fake Small", description: "Quick", default: true },
    { id: "fake-large", title: "Fake Large", description: "Careful", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
  ],
  // Its subscription: 42% of the 5-hour window, resetting in two hours, and 85% of the week's, in three days.
  limits: async () => [
    { id: "fake/five_hour", usedPercent: 42, windowMinutes: 300, resetsAt: Math.floor(Date.now() / 1000) + 2 * 3600 },
    { id: "fake/seven_day", usedPercent: 85, windowMinutes: 7 * 24 * 60, resetsAt: Math.floor(Date.now() / 1000) + 3 * 24 * 3600 },
  ],
  commands: async () => [
    { name: "wave", description: "Waves back" },
    { name: "compact", description: "Free up context by summarizing the conversation so far", argument: "[instructions]" },
  ],
  answer: async ({ prompt }) => `Fake answer: ${prompt}`,
  start(options, sink) {
    let model = options.model ?? "fake-small";
    let effort: string | undefined;
    const session = (!options.fork && options.resume) || `fake-${++sessions}`;
    if (options.fork) {
      const from = histories.get(options.fork.session) ?? [];
      const through = options.fork.through ? from.findIndex((each) => each.mark === options.fork!.through) : from.length - 1;
      histories.set(session, from.slice(0, through + 1));
    }
    const history = histories.get(session) ?? histories.set(session, []).get(session)!;
    let resumed = Boolean(options.resume) && !options.fork;
    let turn = 0;
    let stopped = false;
    let closed = false;
    sink.session(session);
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    async function run(whole: string, images: string[], plan = false, files: string[] = []): Promise<void> {
      // Its words act on the message, not on OpenStage's project brief after it.
      const text = whole.replace(/\n\n<project brief from OpenStage>[\s\S]*?<\/project brief from OpenStage>/g, "");
      const id = `t${++turn}`;
      stopped = false;
      const mark = `${session}#${history.length + 1}`;
      history.push({ mark, text });
      sink.mark?.(mark);
      if (options.brief?.startsWith(CHOOSER_MARK)) {
        // OpenStage's asset chooser, by words: the pictures whose name has a word of what the game needs fit.
        const needs = (/What the game needs here:\n"""\n([\s\S]*?)\n"""/.exec(text)?.[1] ?? "").toLowerCase().split(/\W+/).filter((word) => word.length > 3);
        const names = (/The pictures, in order[^:]*: (.*)\./.exec(text)?.[1] ?? "").split(/; (?=\d+\. )/).map((each) => each.replace(/^\d+\. /, "").toLowerCase());
        const ranking = names.map((name, index) => ({ picture: index + 1, fits: needs.some((word) => name.includes(word)) ? "yes" : "no", sees: `a ${name.split(" (")[0]}`, why: "by its name", style: "low-poly", facing: "towards the viewer" })).sort((a, b) => Number(b.fits === "yes") - Number(a.fits === "yes"));
        sink.text(id, JSON.stringify({ ranking, pick: ranking[0]?.fits === "yes" ? ranking[0].picture : 0, seen: images.length }));
        return sink.ended({});
      }
      if (options.brief?.startsWith(ANALYZER_MARK)) {
        // OpenStage's Context Analyzer, by words: the request now says "pick <name> [level]", "drop <name>" and
        // "lacking <need>"; "garble" answers with no JSON.
        const now = /The request now:\n"""\n([\s\S]*?)\n"""/.exec(text)?.[1] ?? "";
        const all = (pattern: RegExp) => [...now.matchAll(pattern)];
        const skills = all(/pick ([a-z0-9-]+)(?: (required|recommended|optional))?/g).map((each) => ({ name: each[1], level: each[2] ?? "required", why: `asked: ${each[0]}` }));
        const drop = all(/drop ([a-z0-9-]+)/g).map((each) => ({ name: each[1], why: "no longer in the game" }));
        const open = all(/lacking ([a-z ]+)/g).map((each) => each[1]!.trim());
        sink.text(id, now.includes("garble") ? "I can't pick." : `Here:\n\`\`\`json\n${JSON.stringify({ needs: [], skills, drop, open })}\n\`\`\``);
        return sink.ended({});
      }
      if (options.brief?.startsWith(INSPECTOR_MARK)) {
        // OpenStage's visual inspector, by words rather than eyes: a request for a caramel dog that the game's state
        // doesn't report is a black dog on screen; once it does, the earlier finding is fixed.
        const caramelAsked = /caramel/i.test(text.split("What the runtime measured")[0]!);
        const caramelShown = /"dog":"caramel"/.test(text);
        const earlier = text.includes("- dog-colour:");
        const finding = { id: "dog-colour", area: "identity", element: "the dog", problem: "it is black, and the person asked for a caramel dog", where: "frame 4, centre", severity: "high", evidence: "observed", seen: "a black dog fills the middle of frame 4", fix: "use a caramel dog model, or tint this one's coat caramel", confidence: 0.9 };
        const wrong = caramelAsked && !caramelShown;
        sink.text(id, JSON.stringify({ verdict: wrong ? "differs" : "matches", summary: `${images.length} frames seen.`, checked: caramelAsked ? ["the person's request"] : [], findings: wrong ? [finding, { ...finding, id: "grass-tint", element: "the grass", problem: "a little dull", severity: "low", seen: "frame 1" }] : [], resolved: earlier && !wrong ? ["dog-colour"] : [], unseen: [] }));
        return sink.ended({});
      }
      if (options.brief) {
        if (text.includes("slowly")) await pause(2000);
        if (stopped) return sink.ended({ stopped: true });
        const answered = /The person answered your questions:\n([\s\S]*?)\n\nWrite the final spec/.exec(text);
        const idea = /"""\n([\s\S]*?)\n"""/.exec(text)?.[1] ?? "";
        const project = /The project (is [^.]*|has no engine yet)/.exec(text)?.[1] ?? "unknown";
        const spec = [
          `# ${answered ? "Final" : "Draft"}: ${(/# (?:Draft|Final): (.+)/.exec(text)?.[1] ?? idea).split("\n")[0]}`,
          "",
          `A spec from a fake designer on ${model}, started with "${options.brief.slice(0, 40)}", for a project that ${project}, with ${images.length} pictures.`,
          "",
          "## Core loop",
          "",
          "Run, jump over the gaps, collect 20 scrolls before the 90-second timer runs out.",
          ...(answered ? ["", "## Decisions", "", answered[1]!] : []),
        ].join("\n");
        if (idea.includes("no spec")) sink.text(id, "I'd rather not.");
        else sink.text(id, idea.includes("unclear") && !answered ? `Here it is.\n\n${spec}\n\n\`\`\`questions\n${JSON.stringify([{ header: "Camera", question: "Which view?", options: [{ label: "Side view (Recommended)", description: "Like a classic platformer" }, { label: "Top-down" }] }])}\n\`\`\`` : spec);
        return sink.ended({});
      }
      if (resumed) {
        sink.text(`${id}-resumed`, `Resumed ${session}.`);
        resumed = false;
      }
      if (plan) {
        sink.plan?.(`${id}-plan`, `## Plan for: ${text}\n\n1. Draw the hero\n2. Add a jump`);
        sink.text(id, "That's the plan; say go to build it.");
        return sink.ended({});
      }
      if (text.includes("crash")) {
        closed = true;
        sink.exited("The fake agent crashed.");
        return;
      }
      // OpenStage's check asked for a fix: it puts fixed.html in place of index.html when the project has one (a fix
      // that works), and only says it fixed it otherwise (an agent that ignores what the check found).
      if (text.startsWith("OpenStage played the game after your turn")) {
        const fixed = path.join(options.cwd, "fixed.html");
        let had = false;
        try {
          writeFileSync(path.join(options.cwd, "index.html"), readFileSync(fixed));
          rmSync(fixed);
          had = true;
        } catch {}
        sink.text(id, had ? "Fixed it." : "Fixed it, it works now.");
        return sink.ended(had ? {} : { error: "503: every free provider is unavailable right now" });
      }
      if (text.startsWith("OpenStage read GAME_PLAN.md after your turn")) {
        const plan = path.join(options.cwd, "GAME_PLAN.md");
        const next = path.join(options.cwd, "plan-next.md");
        if (existsSync(next)) renameSync(next, plan);
        else writeFileSync(plan, readFileSync(plan, "utf8").replace(/- \[ \](?! stuck)/, "- [x]"));
        sink.text(id, "Is this good enough?");
        return sink.ended({});
      }
      const named = /call it ([^\n.]+)/.exec(text);
      if (named) {
        const metaPath = path.join(options.cwd, PROJECT_FILE);
        try {
          const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
          if (parsed.title === UNTITLED_PROJECT) {
            parsed.title = named[1]!.trim();
            writeFileSync(metaPath, `${JSON.stringify(parsed, null, 2)}\n`);
          }
        } catch {
          // Ignore when the test directory has no tibum.json.
        }
      }
      if (text.includes("tool")) {
        sink.tool(`${id}-tool`, "Ran omg status", "running", undefined, { action: "command", target: "omg status" });
        await pause(10);
        sink.tool(`${id}-tool`, "Ran omg status", "done", "engine running", { action: "command", target: "omg status" });
      }
      if (text.includes("to-do")) sink.todos?.(`${id}-todos`, [{ text: "Draw the boss sprite", status: "done" }, { text: "Save it in assets", status: "running" }, { text: "Playtest the fight", status: "pending" }]);
      if (text.includes("draw a dot")) {
        const file = path.join(options.cwd, ".tibum", "media", "dot.png");
        sink.tool(`${id}-picture`, "Used OpenStage: gen_image", "running", undefined, { action: "mcp", server: "tibum", name: "gen_image" });
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, Buffer.from(DOT, "base64"));
        sink.tool(`${id}-picture`, "Used OpenStage: gen_image", "done", `Made a picture: a dot\n${file}`, { action: "mcp", server: "tibum", name: "gen_image" });
      }
      if (text.includes("ask")) {
        const file = /[\w-]+\.txt/.exec(text)?.[0] ?? "notes.txt";
        const answer = await sink.confirm({ title: `Write ${file}`, detail: `${file} in the project`, always: true, key: `fake\0write\0${file}`, step: { action: "write", target: file } });
        if (stopped) return sink.ended({ stopped: true });
        sink.text(`${id}-answer`, `Got ${answer}.`);
      }
      if (text.includes("choose")) {
        const answers = await sink.questions([
          { id: "0", header: "Style", question: "Which art style?", options: [{ label: "Pixel art", description: "Small sprites, sharp edges" }, { label: "Hand-drawn" }], other: true },
          { id: "1", header: "Levels", question: "Which levels first?", options: [{ label: "Forest" }, { label: "Cave" }, { label: "Sky" }], multiple: true, other: false },
        ]);
        if (stopped) return sink.ended({ stopped: true });
        sink.text(`${id}-choices`, answers ? `Style: ${answers["0"]!.join(", ")}. Levels: ${answers["1"]!.join(", ")}.` : "Skipped.");
      }
      if (text.includes("ponder")) {
        await pause(1500);
        if (!stopped && !closed) sink.text(id, "Let me think.");
        while (!stopped && !closed) await pause(20);
        return sink.ended({ stopped: true });
      }
      if (text.includes("slow")) {
        for (let line = 1; line <= 500 && !stopped && !closed; line++) {
          sink.text(id, `${line}\n`);
          await pause(20);
        }
        return sink.ended(stopped ? { stopped: true } : {});
      }
      if (text.includes("Save what this chat worked out as a Skill (in a new chat")) {
        mkdirSync(path.join(options.cwd, ".agents/skills/level-tips"), { recursive: true });
        writeFileSync(path.join(options.cwd, ".agents/skills/level-tips/SKILL.md"), "---\nname: level-tips\ndescription: How this game's levels get harder\n---\n\nEach level adds one enemy.\n");
        sink.text(id, text.includes("This Skill is the art style of the pictures selected") ? "Saved the style as level-tips." : "Saved it as level-tips.");
        return sink.ended({});
      }
      const write = /\bwrite (\S+) (.+)$/.exec(text);
      if (write) {
        mkdirSync(path.dirname(path.join(options.cwd, write[1]!)), { recursive: true });
        writeFileSync(path.join(options.cwd, write[1]!), write[2]!.replace(/\\n/g, "\n").replace(/\\0/g, "\0"));
      }
      const remove = /\bdelete (\S+)/.exec(text);
      if (remove) rmSync(path.join(options.cwd, remove[1]!), { force: true });
      const move = /^move (\S+) (\S+)$/.exec(text.split("\n")[0] ?? "");
      if (move) {
        const dest = path.join(options.cwd, move[2]!);
        mkdirSync(path.dirname(dest), { recursive: true });
        renameSync(path.join(options.cwd, move[1]!), dest);
      }
      if (text.includes("exhausted")) {
        sink.limits?.([{ id: "fake/five_hour", usedPercent: 100, windowMinutes: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }]);
        return sink.ended({ error: "You've hit your usage limit." });
      }
      if (text.includes("neterr")) return sink.ended({ error: "Connection reset by peer (502)." });
      if (text.includes("recall")) {
        sink.text(id, `I remember: ${history.map((each) => each.text.split("\n")[0]).join(" | ")}${text.includes("This chat went back") ? " (told what was said)" : ""}`);
        return sink.ended({});
      }
      if (text.includes("your instructions")) {
        sink.text(id, withInstructions(INSTRUCTIONS, options));
        return sink.ended({});
      }
      if (text.includes("which model")) {
        sink.text(id, `Model: ${model}`);
        return sink.ended({});
      }
      if (text.includes("what effort")) {
        sink.text(id, `Effort: ${effort ?? "its own"}`);
        return sink.ended({});
      }
      if (text.includes("your brief")) {
        sink.text(id, `Brief: ${/<project brief from OpenStage>\n([\s\S]*?)\n<\/project brief from OpenStage>/.exec(whole)?.[1] ?? "none"}`);
        return sink.ended({});
      }
      sink.text(id, "You said: ");
      sink.text(id, text);
      if (images.length) sink.text(id, ` (with ${images.length === 1 ? "a picture" : `${images.length} pictures`})`);
      if (files.length) sink.text(id, ` (files: ${files.map((file) => relativePath(options.cwd, file)).join(", ")})`);
      sink.ended(text.includes("count") ? { usage: { input: 1500, cacheRead: 10_000, cacheWrite: 500, output: 340 } } : {});
    }

    return {
      send: (message) => {
        model = message.model ?? model;
        effort = message.effort;
        void run(message.text, message.images, message.plan, message.files);
      },
      stop: () => {
        stopped = true;
      },
      close: async () => {
        closed = true;
        stopped = true;
      },
    };
  },
};
