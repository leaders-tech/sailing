/*
A small side-view drawing of a yacht, made from its numbers in sim/yachts.ts (hull length, freeboard,
mast height, colours). Used on the boat shop cards. A catamaran shows its second hull behind; a windsurf board shows its rider.
`colors` paints it in the player's chosen hull and sail colours.
Edit this file to change how the shop pictures look. Copy it for another small SVG preview.
*/

import type { BoatColors } from "../../shared/types";
import { isCatamaran, type YachtSpec } from "../sim/yachts";

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export function BoatPicture({ spec, colors }: { spec: YachtSpec; colors?: BoatColors }) {
  const hullFill = colors?.hull ?? hex(spec.hullColor);
  const sailFill = colors?.sail ?? "#f8fafc";
  // Everything is drawn in metres, then the viewBox scales it to the card.
  // A wide picture (like the card), boat in the middle, keel cut off by the bottom edge.
  const w = 40;
  const h = 16;
  const scale = Math.min(22 / spec.loa, 12.5 / (spec.mastHeight + spec.freeboard + 0.6));
  const L = spec.loa * scale;
  const bow = w / 2 + L / 2;
  const stern = w / 2 - L / 2;
  const water = 13.4;
  const deck = water - spec.freeboard * scale;
  const keel = water + Math.min(2.6, spec.keelDepth * scale);
  const mastX = w / 2 + spec.mastX * scale;
  const top = deck - spec.mastHeight * scale;
  const boom = deck - spec.boomHeight * scale;
  const stay = deck - spec.forestayHeight * scale;
  const cat = isCatamaran(spec);
  // Hull outline, shifted by (dx, dy) to draw a catamaran's far hull.
  const hull = (dx: number, dy: number) =>
    `M${stern + dx} ${deck + dy} L${bow + dx} ${deck - 0.25 + dy} Q${bow - 0.6 + dx} ${water + 0.5 + dy} ${bow - 2 + dx} ${water + 0.6 + dy} L${stern + 0.3 + dx} ${water + 0.4 + dy} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMax meet" className="h-full w-full" role="img" aria-label={`${spec.name} drawing`}>
      <rect x={-w} y={water} width={w * 3} height={h} fill="#0c4a6e" opacity="0.55" />
      {cat ? <path d={hull(0.7, -0.35)} fill={hullFill} opacity="0.55" /> : null}
      {!cat ? <path d={`M${mastX - 0.25} ${water} L${mastX + 0.25} ${water} L${mastX + 0.1} ${keel} L${mastX - 0.35} ${keel} Z`} fill="#1f2937" /> : null}
      <path d={hull(0, 0)} fill={hullFill} stroke="#0f172a" strokeWidth="0.08" />
      <line x1={stern + 0.3} y1={water - 0.15} x2={bow - 1.6} y2={water - 0.15} stroke={hex(spec.stripeColor)} strokeWidth="0.25" />
      <line x1={mastX} y1={deck} x2={mastX} y2={top} stroke="#cbd5e1" strokeWidth="0.15" />
      {/* Mainsail from the mast to the boom end, and the jib from the forestay to the bow. */}
      <path d={`M${mastX - 0.1} ${top + 0.3} L${mastX - 0.1} ${boom} L${mastX - spec.boomLength * scale} ${boom} Z`} fill={sailFill} opacity="0.95" />
      {spec.jibFoot > 0 ? (
        <path d={`M${mastX + 0.15} ${stay} L${bow - 0.2} ${deck - 0.2} L${bow - spec.jibFoot * scale * 0.95} ${deck - 0.3} Z`} fill={sailFill} opacity="0.85" />
      ) : null}
      {/* A windsurf board has a rider hanging on the boom instead of a jib. */}
      {spec.board ? (
        <g stroke="#0f172a" strokeWidth="0.35" strokeLinecap="round">
          <line x1={mastX - 1.6} y1={deck} x2={mastX - 2.2} y2={boom + 0.6} />
          <line x1={mastX - 2.2} y1={boom + 0.6} x2={mastX - 0.6} y2={boom} />
          <circle cx={mastX - 2.35} cy={boom - 0.1} r="0.45" fill="#0f172a" />
        </g>
      ) : null}
    </svg>
  );
}
