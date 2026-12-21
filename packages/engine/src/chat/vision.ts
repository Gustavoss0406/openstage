// OpenStage's visual inspection where chats meet it: what the game should be (the project's first request, the spec,
// the turn's request), what a playtest measured and its frames, handed to whoever sees (`vision/seer.ts`), and the
// findings folded into OpenStage's check so a sure one asks the agent for a fix like any other problem.
import { readFile } from "node:fs/promises";
import type { CallContext, Entry } from "../core/entry.ts";
import path from "node:path";
import type { ChatCheckVision } from "@omg/protocol";
import { askLocal, chooseSeer, type OwnEyes, type Seer, type SeerChoice } from "../vision/seer.ts";
import { readGlb } from "../character/glb.ts";
import { describeModel, trianglesOf } from "../character/workshop.ts";
import { modelFacts, sheetLabel } from "../vision/model.ts";
import { CHOOSER_BRIEF, type ChoiceReport, readChoice } from "../vision/choose.ts";
import { asProblem, blocks, INSPECTOR_BRIEF, inspectionRequest, readInspection, type VisualFinding, type VisualReport } from "../vision/inspect.ts";
import type { Verdict, PlayedReport } from "./check.ts";
import { projectSteps } from "./continuity.ts";
import type { Chats } from "./chats.ts";
import { SPEC_FILE } from "./spec.ts";

/** Visual inspection is always on: these say only who looks. */
export interface VisionSettings {
  own: OwnEyes;
  model?: string;
}

/** Who looks for a chat on `agent` and `model`, by the settings. */
export function seerFor(chats: Chats, settings: VisionSettings, agent: string | undefined, model: string | undefined, signal: AbortSignal): Promise<SeerChoice> {
  const driver = agent ? chats.drivers[agent] : undefined;
  return chooseSeer({
    own: settings.own,
    ...(settings.model ? { model: settings.model } : {}),
    ...(agent && driver ? { agent: { name: agent, title: driver.title, ...(model ? { model } : {}), ...(driver.sees ? { sees: driver.sees(model) } : {}) } } : {}),
    signal,
  });
}

/** Has `seer` inspect `frames` against `request`; undefined when its answer has no report. */
export async function askSeer(chats: Chats, seer: Seer, request: string, frames: string[], signal: AbortSignal): Promise<VisualReport | undefined> {
  const answer =
    seer.kind === "local"
      ? await askLocal(seer, INSPECTOR_BRIEF, request, frames, signal)
      : await chats.consult({ agent: seer.agent, ...(seer.model ? { model: seer.model } : {}), brief: INSPECTOR_BRIEF, messages: [request], images: frames, signal });
  return readInspection(answer);
}

/** Has `seer` rank model previews (`pictures`, in order) for `request`; undefined when its answer has no ranking. */
export async function askChooser(chats: Chats, seer: Seer, request: string, pictures: string[], signal: AbortSignal): Promise<ChoiceReport | undefined> {
  const answer =
    seer.kind === "local"
      ? await askLocal(seer, CHOOSER_BRIEF, request, pictures, signal)
      : await chats.consult({ agent: seer.agent, ...(seer.model ? { model: seer.model } : {}), brief: CHOOSER_BRIEF, messages: [request], images: pictures, signal });
  return readChoice(answer, pictures.length);
}

/** What the inspector holds the frames against, read from the project: its first request, its spec, the latest. */
export async function projectIntent(project: string, chat?: string): Promise<{ intent?: string; spec?: string; request?: string; said?: string }> {
  const [steps, spec] = await Promise.all([projectSteps(project).catch(() => []), readFile(path.join(project, SPEC_FILE), "utf8").catch(() => undefined)]);
  const latest = steps.filter((step) => !chat || step.chat === chat).at(-1);
  return { ...(steps[0] ? { intent: steps[0].request } : {}), ...(spec?.trim() ? { spec: spec.trim() } : {}), ...(latest && latest !== steps[0] ? { request: latest.request } : {}), ...(latest?.said ? { said: latest.said } : {}) };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** What the playtest measured, as lines for the inspector: facts it need not guess. */
export function telemetryOf(report: PlayedReport): string[] {
  const state = report.state === undefined ? undefined : JSON.stringify(report.state);
  return [
    ...report.errors.slice(0, 6).map((text) => `page error: ${text}`),
    ...report.failedRequests.slice(0, 6).map((text) => `failed to load: ${text}`),
    ...(report.stoppedAt ? [`the playtest stopped at ${report.stoppedAt}`] : []),
    ...(report.look ?? []).map((text) => `measured: ${text}`),
    ...report.console.slice(0, 6).map((text) => `console: ${text}`),
    ...(state ? [`the game's own state at the end: ${state.length > 1_500 ? `${state.slice(0, 1_500)}…` : state}`] : []),
    ...(report.diagnostics ? [`frame rate in the headless playtest: ~${report.diagnostics.fps} fps, longest stall ${report.diagnostics.maxStallMs} ms (a real device may differ; under 30 fps or stalls over 500 ms are worth a look)`] : []),
    ...(report.scene?.length ? [`the three.js scene at the end (node: position; scale; hidden), the camera included: ${report.scene.slice(0, 40).map((node) => `${node.path} [${node.type}]: ${node.position.map(round).join(", ")}; ${node.scale.map(round).join(", ")}${node.visible ? "" : "; hidden"}`).join(" | ")}${report.scene.length > 40 ? ` | and ${report.scene.length - 40} more` : ""}`] : []),
  ];
}

/**
 * Looks at a check's playtest and folds what it finds into `verdict`: sure findings become [visual] problems (so a
 * fix is asked for), the rest are noted for the person. Returns the check item's `vision`, or `unseen` when nothing
 * could look. Never throws: a check doesn't fail for want of eyes.
 */
export async function inspectCheck(options: {
  chats: Chats;
  settings: VisionSettings;
  /** What the Skills picked for the game ask of the screen (`contextCriteria`). */
  criteria: string[];
  project: string;
  chat: { id: string; agent: string; model?: string };
  report: PlayedReport;
  labels: string[];
  earlier: VisualFinding[];
  verdict: Verdict;
  signal: AbortSignal;
  log: (message: string) => void;
}): Promise<{ vision?: ChatCheckVision; unseen?: string; findings: VisualFinding[] }> {
  const choice = await seerFor(options.chats, options.settings, options.chat.agent, options.chat.model, options.signal);
  if (!choice.seer) return { unseen: `${choice.why}${choice.suggest ? ` ${choice.suggest}` : ""}`, findings: [] };
  const frames = options.report.screenshots.map((file) => path.resolve(options.project, file));
  const labels = frames.map((_, index) => options.labels[index] ?? `frame ${index + 1}`);
  try {
    const intent = await projectIntent(options.project, options.chat.id);
    const request = inspectionRequest({ ...intent, criteria: options.criteria, frames: labels, telemetry: telemetryOf(options.report), earlier: options.earlier });
    const report = await askSeer(options.chats, choice.seer, request, frames, options.signal);
    if (!report) return { unseen: `${choice.seer.title} looked but gave no report OpenStage could read.`, findings: [] };
    const sure = report.findings.filter(blocks);
    if (sure.length) {
      options.verdict.problems.push(...sure.map(asProblem));
      options.verdict.status = "failed";
    }
    const notes = report.findings.filter((finding) => !blocks(finding)).map((finding) => `${finding.element}: ${finding.problem} (${finding.evidence}, ${finding.severity}, ${Math.round(finding.confidence * 100)}% sure)`);
    return { vision: { by: choice.seer.title, verdict: report.verdict, summary: report.summary, findings: report.findings.length, notes: [...notes, ...report.unseen.map((line) => `Couldn't tell: ${line}`)], resolved: report.resolved }, findings: sure };
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    options.log(`visual inspection by ${choice.seer.title}: ${why}`);
    return { unseen: `${choice.seer.title} couldn't look: ${why}`, findings: [] };
  }
}

/**
 * One model checked by eye against what it must be: drawn from four sides and in its clips (`omg model look`), measured
 * (`describeModel`), and shown to whoever sees. Without anyone to look, the measures and the picture still come back.
 */
export async function inspectModel(options: {
  chats: Chats;
  choice: SeerChoice;
  look: Entry;
  project: string;
  /** The .glb, relative to the project. */
  model: string;
  expect?: string;
  chat?: string;
  call: CallContext;
}): Promise<{ facts: string[]; picture: string; report?: VisualReport; by?: string; unseen?: string }> {
  const file = path.resolve(options.project, options.model);
  const glb = readGlb(await readFile(file), options.model);
  const described = describeModel(glb);
  const facts = modelFacts(described, trianglesOf(glb));
  const drawn = await options.look.run({ model: options.model }, { ...options.call, cwd: options.project });
  const picture = (drawn.data as { picture: string }).picture;
  const seer = options.choice.seer;
  if (!seer) return { facts, picture, unseen: `${options.choice.why}${options.choice.suggest ? ` ${options.choice.suggest}` : ""}` };
  const intent = await projectIntent(options.project, options.chat);
  const expect = [`This is ${options.model}, one model of the game${described.clips.length ? "" : ", with no clips"}.`, options.expect ? `It must be: ${options.expect}` : "Judge it against what the game asks for."].join(" ");
  const request = inspectionRequest({ ...intent, expect, frames: [sheetLabel(described.clips)], telemetry: facts.map((line) => `the model's ${line}`), earlier: [] });
  const report = await askSeer(options.chats, seer, request, [path.resolve(options.project, picture)], options.call.signal);
  return { facts, picture, by: seer.title, ...(report ? { report } : { unseen: `${seer.title} looked but gave no report OpenStage could read.` }) };
}
