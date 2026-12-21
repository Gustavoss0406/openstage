// OpenStage's symbol: three blocks stepping down and back, touching only at their corners, a stage built piece by
// piece. Drawn in a 102×104 box (MARK_PATH) and placed on a 64-unit tile, scaled to the 280-unit square other
// drawings place it in. The desktop's icons (apps/desktop/icons) are rendered from the same shapes by scripts/icons.ts.
import type { AppIcon } from "../appearance.ts";

/** The symbol's three blocks, in a 102×104 box; their outer corners are rounded, the ones where they meet are not. */
export const MARK_PATH =
  "M5 0H61A5 5 0 0 1 66 5V33H5A5 5 0 0 1 0 28V5A5 5 0 0 1 5 0Z" +
  "M66 33H97A5 5 0 0 1 102 38V64A5 5 0 0 1 97 69H66Z" +
  "M33 69H66V99A5 5 0 0 1 61 104H33A5 5 0 0 1 28 99V74A5 5 0 0 1 33 69Z";

/** Graphite tile with the Azure symbol, or the Azure tile with the symbol in Stone. */
const TILE_FILL: Record<AppIcon, string> = { black: "#0B0E14", blue: "#5B8CFF" };
const TILE_STROKE: Record<AppIcon, string> = { black: "rgba(255,255,255,0.10)", blue: "rgba(255,255,255,0.18)" };
const MARK_FILL: Record<AppIcon, string> = { black: "#5B8CFF", blue: "#EDE9E4" };

/** The OpenStage brand mark; the Graphite tile unless `variant` names another (the desktop icon picker). */
export function BrandLogo({ size = 24, variant = "black" }: { size?: number; variant?: AppIcon }) {
  return (
    <svg width={size} height={size} viewBox="0 0 280 280" fill="none" aria-hidden="true" className="brand-logo">
      <BrandLogoArt variant={variant} />
    </svg>
  );
}

/** The icon's shapes in a 280-unit square, for drawing it inside another SVG such as an exported image. */
export function BrandLogoArt({ variant = "black" }: { variant?: AppIcon }) {
  return (
    <g transform="scale(4.375)">
      <rect width="64" height="64" rx="14" fill={TILE_FILL[variant]} />
      <rect x="0.5" y="0.5" width="63" height="63" rx="13.5" stroke={TILE_STROKE[variant]} />
      <path transform="translate(15.2 14.85) scale(0.33)" d={MARK_PATH} fill={MARK_FILL[variant]} />
    </g>
  );
}
