/*
Water resistance of a yacht hull, built like a naval architect's estimate (velocity prediction):
- skin friction from the ITTC-57 line on the wetted hull (with a form factor) and on both faces
  of the keel and rudder (spec.wettedArea counts all of them);
- residuary (wave-making) drag as a share of the boat's weight against the Froude number, from the
  shape of the Delft yacht series: small at low speed, steep near hull speed for a displacement hull
  (heavier, shorter hulls make more), and a planing hump for light planing monohulls;
- extra drag when heeled (asymmetric hull, more wetted area);
- induced drag of the keel from leeway (lifting-line theory);
- added resistance in waves (the hull bumping into the sea, most when heading into it).
The board (YachtSpec.board) keeps its own simple arcade drag (boardResistance), untouched.
Edit this file to change how water holds a boat back. Copy a function here to add another drag part.
*/

import { DEG, smoothstep } from "./math";
import type { YachtSpec } from "./yachts";

const RHO_WATER = 1025;
const G = 9.81;
/** Kinematic viscosity of sea water at about 15 °C, m²/s. */
const NU = 1.19e-6;
/** Form factors: a yacht hull and its thin foils have a bit more drag than a flat plate. */
const HULL_FORM = 1.12;
const FOIL_FORM = 1.25;
/** ITTC correlation allowance: real hull paint, fittings and fouling add a little friction. */
const ROUGHNESS = 0.0004;
/** Span efficiency of keel plus hull (end-plate effect of the canoe body and bulb). */
const KEEL_SPAN_EFFICIENCY = 1.4;

/** ITTC-57 friction coefficient for a speed (m/s) over a length (m). */
export function ittcFriction(speed: number, length: number): number {
  const re = Math.max(1e5, (Math.abs(speed) * length) / NU);
  const l = Math.log10(re) - 2;
  return 0.075 / (l * l) + ROUGHNESS;
}

/**
 * Residuary resistance of a moderate yacht hull, share of its weight, against the Froude number
 * (shape of the Delft series): (Froude number, share) points, straight lines between them.
 */
const RESIDUARY: [number, number][] = [
  [0, 0],
  [0.15, 0.0004],
  [0.2, 0.0012],
  [0.25, 0.0028],
  [0.3, 0.0058],
  [0.35, 0.0118],
  [0.4, 0.0245],
  [0.45, 0.14],
  [0.5, 0.45],
  [0.55, 0.75],
  [0.6, 0.95],
  [0.7, 1.15],
];

function residuaryCurve(f: number): number {
  const last = RESIDUARY[RESIDUARY.length - 1];
  if (f >= last[0]) return last[1] + (f - last[0]) * 0.5;
  for (let i = 1; i < RESIDUARY.length; i++) {
    const [f1, r1] = RESIDUARY[i];
    if (f <= f1) {
      const [f0, r0] = RESIDUARY[i - 1];
      return r0 + ((r1 - r0) * (f - f0)) / (f1 - f0);
    }
  }
  return last[1];
}

/** Length over the cube root of displaced volume: higher = slimmer, lighter hull, less wave drag. */
export function slenderness(spec: YachtSpec): number {
  const volume = spec.mass / RHO_WATER / (spec.hulls === 2 ? 2 : 1);
  return spec.lwl / Math.cbrt(volume);
}

/**
 * Wave-making (residuary) drag as a share of the boat's weight at Froude number `froude`.
 * A displacement hull hits a steep rise past hull speed (Fn ~ 0.4): it would have to climb its own
 * bow wave. Light planing hulls (waveDragCap) climb a hump near Fn 0.5 and then ride on top
 * (soft cap); slim catamaran hulls make little wave and have no hump.
 */
export function waveDragShare(spec: YachtSpec, froude: number): number {
  const f = Math.abs(froude);
  // Heavier, shorter hulls (low slenderness) make bigger waves. 5.5 is a moderate cruiser.
  const raw = residuaryCurve(f) * Math.min(2, Math.max(0.4, Math.pow(5.5 / slenderness(spec), 3)));
  const cap = spec.waveDragCap;
  if (!cap) return raw;
  const capped = (raw * cap) / (raw + cap);
  if (spec.hulls === 2) return capped;
  // Planing hump: the hull has to climb over its bow wave before it gets up on the plane.
  return capped * (1 + 0.3 * Math.exp(-(((f - 0.65) / 0.15) ** 2)));
}

/**
 * Calm-water resistance of a hull moving ahead at `u` m/s with heel `heel` (rad), N (always >= 0
 * for u >= 0; the sign follows u). Friction on hull and foils + residuary drag, more when heeled.
 */
export function hullResistance(spec: YachtSpec, u: number, heel: number): number {
  const speed = Math.abs(u);
  const q = 0.5 * RHO_WATER * speed * speed;
  // spec.wettedArea is the whole wetted surface: the canoe body plus both faces of keel and rudder.
  // The foils have a short chord, so their friction coefficient is higher than the hull's.
  const foilArea = 2 * (spec.keelArea + spec.rudderArea);
  const hullArea = Math.max(spec.wettedArea * 0.5, spec.wettedArea - foilArea);
  const hullFriction = q * hullArea * HULL_FORM * ittcFriction(speed, spec.lwl * 0.7);
  const foilFriction = q * foilArea * FOIL_FORM * ittcFriction(speed, 0.8);
  const froude = speed / Math.sqrt(G * spec.lwl);
  const residuary = waveDragShare(spec, froude) * spec.mass * G;
  // Heeled, the hull is asymmetric and makes more wave; about +10% at 20°.
  const heelFactor = 1 + 0.3 * Math.sin(Math.min(Math.abs(heel), 60 * DEG));
  return Math.sign(u) * (hullFriction + foilFriction + residuary * heelFactor);
}

/**
 * Induced drag of the keel making side force `lift` (N) at speed `speed` (m/s), N: the price of
 * holding the boat against leeway. Lifting line: D = L² / (q π AR A), with the hull surface acting
 * like a mirror so the keel's effective aspect ratio is 2 · depth² / area.
 */
export function keelInducedDrag(spec: YachtSpec, lift: number, speed: number): number {
  const q = 0.5 * RHO_WATER * Math.max(speed * speed, 0.25);
  const aspect = Math.max(1, (2 * spec.keelDepth * spec.keelDepth) / Math.max(0.05, spec.keelArea));
  // The canoe body and bulb act as end plates, so the keel works like a slightly longer wing.
  return (lift * lift) / (q * Math.PI * aspect * KEEL_SPAN_EFFICIENCY * spec.keelArea);
}

/**
 * Added resistance in waves, N: the mean push back from the sea as the bow meets the waves
 * (a second-order wave force). Grows with the wave height squared and the beam; largest heading
 * into the waves, almost none running with them. `waveTravel` = the direction the waves move to.
 * Zero for the board, which skims over them.
 */
export function addedWaveResistance(spec: YachtSpec, hs: number, heading: number, waveTravel: number): number {
  if (spec.board || hs <= 0) return 0;
  const amp = hs / 2;
  // cos = 1 when the boat heads straight into the waves.
  const into = -Math.cos(heading - waveTravel);
  const share = smoothstep(-0.5, 1, into);
  // Short hulls are thrown about more by the same waves than long ones.
  const lengthFactor = Math.min(1.2, 7 / spec.lwl);
  return 0.008 * 0.5 * RHO_WATER * G * amp * amp * spec.beam * share * lengthFactor;
}

/**
 * The Wave Rider board's simple arcade drag (kept exactly as it was): a flat skin-friction
 * coefficient and the old capped wave drag, more when heeled.
 */
export function boardResistance(spec: YachtSpec, u: number, heel: number): number {
  const froude = Math.abs(u) / Math.sqrt(G * spec.lwl);
  const friction = 0.5 * RHO_WATER * spec.wettedArea * 0.0042 * u * Math.abs(u);
  const f = Math.abs(froude);
  let share: number;
  if (spec.waveDragCap) {
    const raw = 7.3 * Math.pow(f, 6);
    share = (raw * spec.waveDragCap) / (raw + spec.waveDragCap);
  } else {
    const over = Math.max(0, f - 0.4);
    share = 7.3 * Math.pow(f, 6) + 90 * over * over;
  }
  const waveDrag = share * spec.mass * G * Math.sign(u);
  return (friction + waveDrag) * (1 + 0.6 * Math.sin(Math.abs(heel)));
}
