// OpenStage Visual Intelligence: quality control by eye, against what the person asked for. It is not a captioner:
// it is given what should be on screen (the person's words, the spec, the turn's request), what the runtime measured
// (errors, the Look lines, the game's state, its UI's place in the window), and frames of a playtest, and says where
// what is seen differs from what was asked, how sure it is, and how to fix it. It runs on a model that sees (`seer.ts`),
// never on the builder's say-so, so a builder that can't see pictures still gets what a person would notice.
import type { ChatCheckProblem } from "@omg/protocol";

/** What part of the game a finding is about. */
export type VisualArea = "identity" | "model" | "animation" | "interface" | "render" | "behaviour";
const AREAS: VisualArea[] = ["identity", "model", "animation", "interface", "render", "behaviour"];

export interface VisualFinding {
  /** Short and stable across inspections (`dog-colour`, `play-button-cut`), so a later one can say it is fixed. */
  id: string;
  area: VisualArea;
  /** The thing affected: "the dog", "the Play button". */
  element: string;
  /** What is wrong, as seen. */
  problem: string;
  /** Where in the frame: "bottom centre", "frame 3, left". */
  where?: string;
  severity: "high" | "medium" | "low";
  /** Seen in a frame or measured by the runtime, or inferred from what is around it. */
  evidence: "observed" | "inferred";
  /** What shows it: the frame and what is in it, or the measure. */
  seen: string;
  fix: string;
  /** 0 to 1. */
  confidence: number;
}

export interface VisualReport {
  /** matches: it is what was asked; differs: it runs but isn't; broken: it doesn't show right; unsure: can't tell. */
  verdict: "matches" | "differs" | "broken" | "unsure";
  summary: string;
  /** What it held the frames against. */
  checked: string[];
  findings: VisualFinding[];
  /** Earlier findings' ids it saw fixed. */
  resolved: string[];
  /** What it was asked to check and couldn't tell from the frames (an animation between two frames, a far object). */
  unseen: string[];
}

/** Starts the inspector's instructions: a fake agent tells an inspection by it. */
export const INSPECTOR_MARK = "You are OpenStage's visual inspector.";

/** The inspector's whole instructions (a session's `brief`, or a local model's system message). */
export const INSPECTOR_BRIEF = `${INSPECTOR_MARK} An AI agent built or changed a game for a person; OpenStage played it and took frames. You check, by eye, whether what is on screen is what the person asked for and shows right. You don't build or fix anything: you report, and the agent fixes.

How to inspect:
- Hold every frame against what should be there: the person's words, the spec, and the latest request. Name what is there, then what differs: a black dog where they asked for a caramel one is a finding even though a dog is there.
- Look at: identity (characters, enemies, objects, setting, colours and style as asked), 3D models (the right object, scale, facing, place, materials and textures, lighting, not clipped or off camera), animation (from the frames in order: a walk that slides, limbs in wrong poses, a clip that doesn't fit the action, a model frozen while it moves), interface (text cut off or outside the window, overlapping, unreadable, too small, low contrast), rendering (blank or empty areas, missing textures, objects through surfaces, a camera that frames nothing).
- A model sheet (one model alone on a grid, from several sides, then its clips) is judged as that model: is it the thing asked for, in its colours and style; are its proportions and size right for what it is (the measures give metres); does the front view show its front, and is it upright; are its materials and textures there (not plain white or black where colour was meant); do the clips read as their names (a walk that walks, a rifle held, not a T-pose)?
- In a game's frames, where things are matters as much as what they are: a first-person weapon belongs low at one side of the view, in the hands, pointing ahead, not floating mid-screen, cut off or behind the camera; a character's feet on the ground; things at a scale fit for each other. The scene's node positions are given when known: use them.
- Use the runtime's measures: they are facts. A UI element the runtime says is outside the window is outside it; an error it reports is real. Don't guess what the runtime already measured.
- Only what matters to what was asked. No cosmetic opinions, no taste: a finding is a difference from the request or the spec, or something a player would see as broken.
- Say what you saw, and how. "observed" is seen in a frame or measured; "inferred" is a likely cause you didn't see. Never report what you can't point to; never call right what you couldn't see: put that in "unseen".
- If earlier findings are listed, say which are fixed now ("resolved") and report again only those that still show, with the same id.

Answer with JSON only, in this form:
{"verdict": "matches" | "differs" | "broken" | "unsure", "summary": "<one or two sentences>", "checked": ["<what you held it against>"], "findings": [{"id": "<short-kebab-id>", "area": "identity" | "model" | "animation" | "interface" | "render" | "behaviour", "element": "<the thing>", "problem": "<what is wrong>", "where": "<frame and place>", "severity": "high" | "medium" | "low", "evidence": "observed" | "inferred", "seen": "<what shows it>", "fix": "<what to change>", "confidence": 0.0-1.0}], "resolved": ["<earlier id>"], "unseen": ["<what couldn't be told>"]}`;

/** What should be on screen, what the runtime measured, and what was found before. */
export interface InspectionInput {
  /** The person's first request for the game. */
  intent?: string;
  /** GAME_SPEC.md. */
  spec?: string;
  /** What the latest turn was asked, and what its agent said it did (its words, not proof). */
  request?: string;
  said?: string;
  /** Anything more to hold it against (`omg vision inspect --expect`). */
  expect?: string;
  /** What this kind of game must get right on screen, from the Skills picked for it (skills/context.ts). */
  criteria?: string[];
  /** One label per frame, in order: what the playtest had done when it was taken. */
  frames: string[];
  /** What the runtime measured, as lines. */
  telemetry: string[];
  earlier: VisualFinding[];
}

const SPEC_CHARS = 8_000;

/** The inspector's request, sent with the frames in the same order. */
export function inspectionRequest(input: InspectionInput): string {
  const quote = (text: string, length: number) => `"""\n${text.length > length ? `${text.slice(0, length)}\n…` : text}\n"""`;
  return [
    input.intent ? `The person's first request for this game:\n${quote(input.intent, 2_000)}` : "",
    input.spec ? `The game spec they agreed to:\n${quote(input.spec, SPEC_CHARS)}` : "",
    input.request ? `The latest request:\n${quote(input.request, 2_000)}` : "",
    input.said ? `What the agent said it did (its words, not proof):\n${quote(input.said, 1_200)}` : "",
    input.expect ? `Also check:\n${quote(input.expect, 2_000)}` : "",
    input.criteria?.length ? `What this kind of game must get right on screen, from the Skills picked for it (judge each only where a frame shows that part; a game without that part is not wrong for lacking it):\n${input.criteria.map((line) => `- ${line}`).join("\n")}` : "",
    !input.intent && !input.spec && !input.request && !input.expect ? "Nothing says what the game should be: report only what is broken on screen." : "",
    `The frames, in order: ${input.frames.map((label, index) => `${index + 1}. ${label}`).join("; ")}.`,
    input.telemetry.length ? `What the runtime measured:\n${input.telemetry.map((line) => `- ${line}`).join("\n")}` : "The runtime measured nothing wrong.",
    input.earlier.length ? `Earlier findings, which the agent was asked to fix:\n${input.earlier.map((finding) => `- ${finding.id}: ${finding.element}: ${finding.problem}`).join("\n")}` : "",
    "Inspect now; JSON only.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The inspector's answer, read leniently (a model may fence its JSON or talk around it); undefined when it has none. */
export function readInspection(answer: string): VisualReport | undefined {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const verdict = ["matches", "differs", "broken", "unsure"].includes(raw.verdict as string) ? (raw.verdict as VisualReport["verdict"]) : "unsure";
  const strings = (value: unknown, most: number) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string" && each.trim() !== "").map((each) => each.trim().slice(0, 300)).slice(0, most) : []);
  const findings: VisualFinding[] = [];
  for (const entry of Array.isArray(raw.findings) ? raw.findings.slice(0, 12) : []) {
    const each = entry as Record<string, unknown>;
    const text = (key: string, most = 400) => (typeof each[key] === "string" ? (each[key] as string).trim().slice(0, most) : "");
    if (!text("element") || !text("problem")) continue;
    const area = AREAS.includes(each.area as VisualArea) ? (each.area as VisualArea) : "render";
    const id = (text("id", 60) || `${area}-${text("element", 30)}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const confidence = typeof each.confidence === "number" && Number.isFinite(each.confidence) ? Math.min(1, Math.max(0, each.confidence)) : 0.5;
    findings.push({
      id,
      area,
      element: text("element", 120),
      problem: text("problem"),
      ...(text("where", 120) ? { where: text("where", 120) } : {}),
      severity: each.severity === "high" || each.severity === "low" ? each.severity : "medium",
      evidence: each.evidence === "inferred" ? "inferred" : "observed",
      seen: text("seen"),
      fix: text("fix") || "Make it match the request.",
      confidence,
    });
  }
  return {
    verdict: findings.length && verdict === "matches" ? "differs" : verdict,
    summary: typeof raw.summary === "string" ? raw.summary.trim().slice(0, 600) : "",
    checked: strings(raw.checked, 12),
    findings,
    resolved: strings(raw.resolved, 20),
    unseen: strings(raw.unseen, 8),
  };
}

/** Whether a finding is sure and serious enough to ask the agent for a fix: seen or measured, not low, and likely. */
export function blocks(finding: VisualFinding): boolean {
  return finding.evidence === "observed" && finding.severity !== "low" && finding.confidence >= 0.6;
}

/** A finding as a problem of OpenStage's check, keyed so a later check can tell it stayed. */
export function asProblem(finding: VisualFinding): ChatCheckProblem {
  return {
    kind: "visual",
    key: `vision:${finding.id}`,
    text: `Seen: ${finding.element}: ${finding.problem}${finding.where ? ` (${finding.where})` : ""}. ${finding.seen ? `Evidence: ${finding.seen}. ` : ""}Fix: ${finding.fix} [${finding.area}, ${finding.severity}, ${Math.round(finding.confidence * 100)}% sure]`,
  };
}

/** The report for a person or an agent to read. */
export function describeInspection(report: VisualReport, by: string): string {
  const lines = [`${by} looked at the game: ${report.verdict}${report.summary ? `. ${report.summary}` : "."}`];
  for (const finding of report.findings)
    lines.push(`- [${finding.area}, ${finding.severity}, ${finding.evidence}, ${Math.round(finding.confidence * 100)}%] ${finding.element}: ${finding.problem}${finding.where ? ` (${finding.where})` : ""}${finding.seen ? `. Evidence: ${finding.seen}` : ""}. Fix: ${finding.fix}`);
  if (report.resolved.length) lines.push(`Fixed since the last look: ${report.resolved.join(", ")}.`);
  if (report.unseen.length) lines.push(`Couldn't tell: ${report.unseen.join("; ")}.`);
  return lines.join("\n");
}
