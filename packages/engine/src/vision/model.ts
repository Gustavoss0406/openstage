// One 3D model checked before it goes in a game: what it measures (size, where its feet and centre are, its parts,
// materials, clips), as facts the inspector need not guess, and how a model sheet's frame is labelled.
import type { describeModel } from "../character/workshop.ts";

type Described = ReturnType<typeof describeModel>;

/** The measures of a model, as lines for the inspector and the agent. */
export function modelFacts(model: Described, triangles: number): string[] {
  const [width, height, depth] = model.size as [number, number, number];
  const tallest = Math.max(width, height, depth);
  const lines = [
    `size: ${width} m wide (x), ${height} m tall (y, glTF's up), ${depth} m deep (z); a model's front faces +Z`,
    `its lowest point is at y = ${model.bottom}${Math.abs(model.bottom) > 0.02 * Math.max(tallest, 0.01) ? ` (not on the ground: it floats or sinks by ${Math.abs(model.bottom)} m when placed at y = 0)` : " (it stands on the ground at y = 0)"}`,
    `its centre is at ${model.centre.join(", ")}${Math.hypot(model.centre[0]!, model.centre[2]!) > 0.1 * Math.max(tallest, 0.01) ? " (off its origin: it turns about a point beside it)" : ""}`,
    `${triangles.toLocaleString("en")} triangles in ${model.parts.length} part${model.parts.length === 1 ? "" : "s"}: ${model.parts.slice(0, 12).map((part) => part.name).join(", ")}${model.parts.length > 12 ? ", …" : ""}`,
    `materials: ${model.materials.length ? model.materials.slice(0, 12).map((material) => `${material.name} ${material.textured ? "textured" : material.color}, ${material.finish}${material.glows ? ", glows" : ""}`).join("; ") : "none (it draws plain white)"}`,
    model.clips.length ? `clips: ${model.clips.join(", ")}` : "no clips: it doesn't move by itself",
  ];
  if (height < Math.max(width, depth) / 3 && tallest > 0) lines.push("it is much longer than it is tall: lying down, unless it is flat by nature (a rug, a car, a sword)");
  if (tallest > 50) lines.push(`it is ${tallest} m across: likely made in centimetres or another unit, so scale it to its real size`);
  if (tallest > 0 && tallest < 0.05) lines.push(`it is ${tallest} m across: likely too small to see beside a person`);
  return lines;
}

/** What a model sheet shows, as `omg model look` draws it: the first row at rest, then each clip. */
export function sheetLabel(clips: string[]): string {
  return `one picture of the model alone, on a ground grid: its first row at rest from the front, front-left, left and back${clips.length ? `; then a row per clip (${clips.join(", ")}) at four moments, from the front-left` : ""}`;
}
