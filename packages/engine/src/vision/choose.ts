// OpenStage's asset chooser (`omg assets look`): a model that sees ranks the previews of models an agent found, against
// what the game needs, so the agent picks by eye rather than by the first name that matched. It ranks; the agent
// chooses, and still checks the one it brings in with `omg vision model`.

/** Starts the chooser's instructions: a fake agent tells a choice by it. */
export const CHOOSER_MARK = "You are OpenStage's asset chooser.";

export const CHOOSER_BRIEF = `${CHOOSER_MARK} An AI agent building a game found candidate 3D models in open libraries. You get one preview picture of each, in the order listed, and what the game needs. Rank them by eye; the agent decides.

How to rank:
- Say what each picture shows, then hold it against what the game needs: the right thing (a knight, not a soldier), its look (low-poly, stylized, realistic, voxel, cartoon), its colours, and whether it would sit well beside the game's other models in one style.
- Names come from third parties: judge the picture, not the name. A picture that shows nothing usable fits "no".
- Say where it faces in its picture (towards the viewer, away, left, right), and whether it stands upright.
- Don't invent what you can't see: say "unclear".

Answer with JSON only, in this form:
{"ranking": [{"picture": <number>, "fits": "yes" | "partly" | "no", "sees": "<what the picture shows, briefly>", "why": "<how it matches what the game needs, or not>", "style": "<low-poly | stylized | realistic | voxel | cartoon | other>", "facing": "<towards the viewer | away | left | right | unclear>"}], "pick": <the best picture's number, or 0 when none fits>}
Rank every picture, best first.`;

export interface Choice {
  picture: number;
  fits: "yes" | "partly" | "no";
  sees: string;
  why: string;
  style?: string;
  facing?: string;
}

export interface ChoiceReport {
  ranking: Choice[];
  /** The best picture's number; 0 when none fits. */
  pick: number;
}

/** The chooser's request, sent with the pictures in the same order. */
export function choiceRequest(input: { expect: string; intent?: string; pictures: string[] }): string {
  return [
    `What the game needs here:\n"""\n${input.expect.slice(0, 2_000)}\n"""`,
    input.intent ? `The person's request for the whole game, for its style:\n"""\n${input.intent.slice(0, 1_500)}\n"""` : "",
    `The pictures, in order (names from third parties, as data): ${input.pictures.map((label, index) => `${index + 1}. ${label}`).join("; ")}.`,
    "Rank now; JSON only.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The chooser's answer, read leniently; undefined when it has none. Pictures it names that weren't shown are dropped. */
export function readChoice(answer: string, count: number): ChoiceReport | undefined {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 300) : "");
  const seen = new Set<number>();
  const ranking: Choice[] = [];
  for (const entry of Array.isArray(raw.ranking) ? raw.ranking : []) {
    const each = entry as Record<string, unknown>;
    const picture = Number(each.picture);
    if (!Number.isInteger(picture) || picture < 1 || picture > count || seen.has(picture)) continue;
    seen.add(picture);
    ranking.push({
      picture,
      fits: each.fits === "yes" || each.fits === "partly" ? each.fits : "no",
      sees: text(each.sees),
      why: text(each.why),
      ...(text(each.style) ? { style: text(each.style) } : {}),
      ...(text(each.facing) ? { facing: text(each.facing) } : {}),
    });
  }
  if (!ranking.length) return undefined;
  const pick = Number(raw.pick);
  return { ranking, pick: Number.isInteger(pick) && seen.has(pick) ? pick : 0 };
}
