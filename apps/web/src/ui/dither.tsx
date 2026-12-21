// A dithered backdrop, after the references' pixel grounds (2026-12-17 visual refresh): a soft glow quantised
// through a 4×4 Bayer matrix into square pixels on a fixed grid, so it reads as an ordered dither rather than
// a dot overlay. Drawn once per size and theme into a canvas behind its parent; decorative only.
import { useEffect, useRef } from "react";

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((value) => (value + 0.5) / 16);

/** One glow: where it centres (0–1 of the width and height), how far it reaches (of the larger side), how bright. */
export interface DitherGlow {
  x: number;
  y: number;
  reach: number;
  strength?: number;
}

/**
 * Fills its positioned parent. `pitch` is the grid's step in CSS pixels; each lit cell draws a square half
 * the pitch wide. The colour is the parent's `--dither-ink` (a neutral with a touch of the accent by default).
 */
export function Dither({ glows, pitch = 4, className }: { glows: DitherGlow[]; pitch?: number; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(glows);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const lights = JSON.parse(key) as DitherGlow[];
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      const context = element.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(element).getPropertyValue("--dither-ink").trim() || "#888";
      const side = Math.max(width, height);
      const dot = Math.max(1, Math.round(pitch / 2));
      for (let row = 0; row * pitch < height; row++) {
        for (let column = 0; column * pitch < width; column++) {
          const x = column * pitch;
          const y = row * pitch;
          let light = 0;
          for (const glow of lights) {
            const distance = Math.hypot(x - glow.x * width, y - glow.y * height) / (glow.reach * side);
            // eased to nothing at the reach (smoothstep), so the field fades out instead of stopping at a line
            const fade = Math.min(1, Math.max(0, 1 - distance));
            light = Math.max(light, (glow.strength ?? 1) * fade * fade * (3 - 2 * fade) * fade);
          }
          if (light > BAYER[(row % 4) * 4 + (column % 4)]!) context.fillRect(x, y, dot, dot);
        }
      }
    };
    draw();
    const resized = new ResizeObserver(draw);
    resized.observe(element);
    const themed = new MutationObserver(draw);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance", "data-palette"] });
    return () => {
      resized.disconnect();
      themed.disconnect();
    };
    // `key` stands for `glows`, which callers build inline, so a new array with the same glows draws nothing again.
  }, [key, pitch]);
  return <canvas ref={canvas} className={`ui-dither${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
