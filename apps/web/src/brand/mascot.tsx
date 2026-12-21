// OpenStage's mascot, the wizard, in pixel art: the tall indigo hat with its gold band, the white beard, the robe
// with gold trim and the staff holding a glowing Cyan Flux cube, as in the brand's own drawing. One 16×18 grid per
// pose, one letter per pixel, drawn as crisp SVG squares (the Shiba pup that came before was drawn the same way).
// Brand art: its colours are the same in light and dark. Animation is a few frames swapped by timers, all of it off
// under prefers-reduced-motion.
import { useEffect, useMemo, useState } from "react";

const SIT = [
  "..........hh....",
  ".........hhH....",
  "........hhhH....",
  ".cc....hhhhH....",
  "cCCc..hhhchH....",
  "cCCc..hhhhhhH...",
  ".cc..hhhhhhhH...",
  ".f...gggGgggg...",
  ".f.hhhhhhhhhhhH.",
  ".f..wwsssssww...",
  ".f..wwsksksww...",
  "sfsrRwwwwwRrr...",
  ".f.rrrWwwWrrrr..",
  ".f.rgrrrrrrgrrs.",
  ".f.rgrrGGrrgrR..",
  ".frrgrrrrrrgrrR.",
  ".frrgrrrrrrgrrRR",
  ".fggggggggggggg.",
] as const;

/** Sitting up when the pointer comes near: a spark of the cube's magic over the free hand. */
const ALERT = SIT.map((row, y) => (y === 11 ? "sfsrRwwwwwRrr.c." : row));

/** At the computer, the lid towards us with the OpenStage symbol on it; the hands take turns on the keys. */
const TYPING_TOP = [
  "..........hh....",
  ".........hhH....",
  "........hhhH....",
  ".cc....hhhhH....",
  "cCCc..hhhchH....",
  "cCCc..hhhhhhH...",
  ".cc..hhhhhhhH...",
  ".....gggGgggg...",
  "...hhhhhhhhhhhH.",
  "....wwsssssww...",
  "....wwsksksww...",
  "...rrwwwwwwwrr..",
];
const TYPING_BOTTOM = ["..LLLLaaLLLLLL..", "..LLLLLLaLLLLL..", "..LLLLLaLLLLLL..", "..LLLLLLLLLLLL..", "dddddddddddddddd"];
const TYPING = [
  [...TYPING_TOP, "..llslllllslll..", ...TYPING_BOTTOM],
  [...TYPING_TOP, "..lllslllllsll..", ...TYPING_BOTTOM],
] as const;

const COLORS: Readonly<Record<string, string>> = {
  h: "#4b45c4",
  H: "#2f2a86",
  g: "#e8a73c",
  G: "#9a6a1c",
  s: "#f4c7a0",
  S: "#c98f66",
  k: "#1d1838",
  w: "#ecebf3",
  W: "#b8b5cc",
  r: "#4248b8",
  R: "#2c2f86",
  c: "#23e6d9",
  C: "#c8fffa",
  f: "#7b4a2c",
  L: "#363f55",
  l: "#5a6582",
  a: "#5b8cff",
  d: "#6b4a35",
};

export type MascotPose = "sit" | "alert" | "typing";

const reducedMotion = (): boolean => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** The wizard at `scale` pixels per grid square. `eyes` closed for a blink or a nap; `glow` brightens the cube. */
export function MascotSprite({ pose, frame = 0, scale = 3, eyes = "open", glow = false }: { pose: MascotPose; frame?: number; scale?: number; eyes?: "open" | "closed"; glow?: boolean }) {
  const grid: readonly string[] = pose === "typing" ? TYPING[frame % TYPING.length]! : pose === "alert" ? ALERT : SIT;
  const paths = useMemo(() => {
    const grouped: Record<string, string> = {};
    grid.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (ch === ".") return;
        const fill = COLORS[eyes === "closed" && ch === "k" ? "S" : glow && ch === "c" ? "C" : ch];
        if (!fill) return;
        grouped[fill] = `${grouped[fill] ?? ""}M${x} ${y}h1v1h-1z`;
      });
    });
    return Object.entries(grouped);
  }, [grid, eyes, glow]);
  return (
    <svg className="mascot-sprite" width={16 * scale} height={18 * scale} viewBox="0 0 16 18" shapeRendering="crispEdges" aria-hidden="true">
      {paths.map(([fill, d]) => (
        <path key={fill} d={d} fill={fill} />
      ))}
    </svg>
  );
}

/** A blink every few seconds and the cube's slow pulse, while `on`. */
export function useMascotLife(on = true): { blink: boolean; glow: boolean } {
  const [blink, setBlink] = useState(false);
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (!on || reducedMotion()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = () => {
      timer = setTimeout(() => {
        setBlink(true);
        timer = setTimeout(() => {
          setBlink(false);
          loop();
        }, 140);
      }, 2600 + Math.random() * 3400);
    };
    loop();
    const pulse = setInterval(() => setGlow((value) => !value), 900);
    return () => {
      clearTimeout(timer);
      clearInterval(pulse);
    };
  }, [on]);
  return { blink, glow };
}

/** The wizard resting, bobbing a little: the art of an empty state that has no work to show yet. */
export function MascotIdle({ scale = 4 }: { scale?: number }) {
  const { blink, glow } = useMascotLife();
  return (
    <span className="mascot-idle">
      <MascotSprite pose="sit" scale={scale} eyes={blink ? "closed" : "open"} glow={glow} />
      <span className="mascot-floor" aria-hidden="true" />
    </span>
  );
}
