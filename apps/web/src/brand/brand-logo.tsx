// Tibum's symbol, "the dive": a cube tumbling into ripples, with two droplets of splash (research/01-branding.md §4.7).
// Drawn in a 64-unit square and scaled to the 280-unit one other drawings place it in. The desktop's icons
// (apps/desktop/icons) are rendered from the same shapes by scripts/icons.ts.
import type { AppIcon } from "../appearance.ts";

const TILE_FILL: Record<AppIcon, string> = { black: "#0B1016", blue: "#12395A" };
const TILE_STROKE: Record<AppIcon, string> = { black: "rgba(255,255,255,0.10)", blue: "rgba(255,255,255,0.14)" };

/** The Tibum brand mark; the dark tile unless `variant` names another (the desktop icon picker). */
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
      <g transform="rotate(-12 32 23)">
        <polygon points="32,8 45,15.5 32,23 19,15.5" fill="#1FD6C4" />
        <polygon points="19,15.5 32,23 32,38 19,30.5" fill="#0F8A86" />
        <polygon points="45,15.5 45,30.5 32,38 32,23" fill="#17B3A5" />
      </g>
      <g stroke="#1FD6C4" strokeWidth="3" strokeLinecap="round" fill="none">
        <path d="M8 48A24 6 0 0 0 56 48M8 48A24 6 0 0 1 25 42.26M56 48A24 6 0 0 0 39 42.26" />
        <path d="M18 48A14 3.5 0 0 0 46 48M18 48A14 3.5 0 0 1 25 44.97M46 48A14 3.5 0 0 0 39 44.97" opacity="0.6" />
      </g>
      <circle cx="13" cy="38" r="2.6" fill="#FFC542" />
      <circle cx="52" cy="35" r="2.2" fill="#FFC542" />
    </g>
  );
}
