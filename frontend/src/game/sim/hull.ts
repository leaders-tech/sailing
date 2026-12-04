/*
Hull shape of a yacht as plain math: half-beam, sheer (deck edge) height, keel-line depth and the
U-shaped cross section. Both the 3D model (render/yachtModel.ts) and buoyancy (sim/buoyancy.ts) use it.
A catamaran has two of these hulls side by side (see hullOffsets); its shape uses one hull's beam.
Edit this file to change the hull lines. Do not copy it; add a new shape function for a new hull type.

Local frame: x = starboard, y = up, z = aft (bow at -z), y = 0 is the design waterline.
s = 0 at the bow and 1 at the transom.
*/

import type { YachtSpec } from "./yachts";

export interface HullShape {
  halfBeam(s: number): number;
  sheer(s: number): number;
  bottom(s: number): number;
  z(s: number): number;
}

/** Sideways position of each hull's centreline, m: [0] for a monohull, [-d, d] for a catamaran. */
export function hullOffsets(spec: YachtSpec): number[] {
  if (spec.hulls !== 2) return [0];
  const d = (spec.hullSpacing ?? spec.beam * 0.8) / 2;
  return [-d, d];
}

export function hullShape(spec: YachtSpec): HullShape {
  const beam = spec.hulls === 2 ? (spec.hullBeam ?? 0.5) : spec.beam;
  return {
    halfBeam: (s) => {
      const b = beam / 2;
      if (s < 0.58) return b * Math.pow(Math.sin((Math.PI / 2) * (s / 0.58)), 0.72);
      const t = (s - 0.58) / 0.42;
      return b * (1 - 0.2 * t * t);
    },
    sheer: (s) => spec.freeboard + 0.28 * Math.pow(1 - s, 2.2) - 0.04 * s,
    bottom: (s) => -0.06 - (spec.hullDepth ?? 0.42) * Math.pow(Math.sin(Math.PI * (0.06 + 0.86 * s)), 0.8) + (s > 0.93 ? (s - 0.93) * 1.5 : 0),
    z: (s) => -spec.loa / 2 + s * spec.loa,
  };
}

/**
 * A point on the hull section at station s. t runs from 0 (deck edge) to 1 (keel line).
 * Returns x (always >= 0, multiply by the side) and y.
 */
export function sectionPoint(shape: HullShape, s: number, t: number): { x: number; y: number } {
  const b = shape.halfBeam(s);
  const top = shape.sheer(s);
  const bot = shape.bottom(s);
  return { x: b * (1 - Math.pow(t, 2.6)), y: top + (bot - top) * Math.pow(t, 0.75) };
}

/** Height of the hull bottom at station s and side fraction u (0 = centreline, 1 = deck edge). */
export function hullBottomAt(shape: HullShape, s: number, u: number): number {
  const t = Math.pow(Math.max(0, 1 - Math.min(1, Math.abs(u))), 1 / 2.6);
  return sectionPoint(shape, s, t).y;
}

/**
 * Roll radius of gyration, m (inertia = mass x radius^2). The hull and keel give about a third of
 * the beam; the tall mast and sails high above add a lot, so a big yacht rolls slowly. A
 * catamaran's weight also sits out in its two hulls.
 */
export function rollGyradius(spec: YachtSpec): number {
  const hull = spec.hulls === 2 ? (spec.hullSpacing ?? spec.beam * 0.8) / 2 : 0.36 * spec.beam;
  const rig = 0.25 * spec.main.ceHeight;
  return Math.hypot(hull, rig);
}

/** Pitch radius of gyration, m: about a quarter of the length, plus the rig. */
export function pitchGyradius(spec: YachtSpec): number {
  return Math.hypot(0.27 * spec.loa, 0.22 * spec.main.ceHeight);
}

/**
 * Depth at which the hull "feels" the waves, m: about half the depth of the hull body below the
 * waterline. Wave pressure fades with depth, so short chop hardly moves a deep hull (waves.ts).
 */
export function hullPressureDepth(spec: YachtSpec): number {
  return 0.06 + 0.5 * (spec.hullDepth ?? 0.42);
}
