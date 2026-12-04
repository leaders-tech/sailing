/*
Wave loads on a hull: how the sea pushes a boat forward (surfing), sideways, and turns it.
The water surface is sampled at the bow and stern, on both sides. Water higher under the stern
pushes the boat down the wave face (surfing); water sloping across the bow differently from across
the stern turns the boat (a big following sea can slew it round: a broach). Running with the waves
the boat stays on the same slope for longer, so the turning push is stronger downwind.
Also the slam of a hull landing after a jump. Pure TypeScript for tests and a future server.
Edit this file to tune how much waves throw boats around. Copy waveLoads for another floating object.
*/

import { clamp } from "./math";
import type { YachtSpec } from "./yachts";

const G = 9.81;

export interface WaveLoads {
  /** Push along the boat, N (+ = forward, down the face of a wave). */
  surge: number;
  /** Push across the boat, N (+ = to starboard). */
  sway: number;
  /** Turning moment, N·m (+ = bow to starboard). */
  yaw: number;
}

/**
 * Wave loads for a boat at (x, z) with `heading` (radians clockwise from north).
 * `waveTravel` is the direction the waves run toward (radians, like a heading).
 */
export function waveLoads(
  spec: YachtSpec,
  x: number,
  z: number,
  heading: number,
  waveTravel: number,
  waterHeight: (x: number, z: number) => number,
): WaveLoads {
  const fx = Math.sin(heading);
  const fz = -Math.cos(heading);
  const rx = Math.cos(heading);
  const rz = Math.sin(heading);
  // Sample far enough apart that tiny ripples average out: the hull only feels the bigger waves.
  const half = Math.max(2, spec.lwl * 0.44);
  const side = Math.max(1.2, spec.beam * 0.55);
  const h = (along: number, across: number) => waterHeight(x + fx * along + rx * across, z + fz * along + rz * across);
  const bowP = h(half, -side);
  const bowS = h(half, side);
  const sternP = h(-half, -side);
  const sternS = h(-half, side);
  const weight = spec.mass * G;

  // Surfing: water higher at the stern than at the bow tips the boat down the face.
  const fore = (bowP + bowS) / 2;
  const aft = (sternP + sternS) / 2;
  const surge = ((aft - fore) / (2 * half)) * weight * 0.55;

  // Each end slides down the slope under it, toward the lower side.
  const slopeBow = (bowS - bowP) / (2 * side);
  const slopeStern = (sternS - sternP) / (2 * side);
  // Running with the sea the boat sits on one slope for a long time: much stronger.
  const following = Math.max(0, Math.cos(heading - waveTravel));
  const gain = 0.32 * (1 + 2.2 * following * following);
  const fBow = -slopeBow * weight * 0.5 * gain;
  const fStern = -slopeStern * weight * 0.5 * gain;
  return { surge, sway: (fBow + fStern) * 0.5, yaw: (fBow - fStern) * half };
}

/**
 * Speed kept after a hull lands from a jump. `impact` = how fast it hit the water going down, m/s.
 * A gentle touch-down keeps almost everything; a hard slam into a wave face costs a lot.
 */
export function slamSpeedFactor(impact: number): number {
  return Math.exp(-0.12 * clamp(impact - 0.8, 0, 12));
}

/**
 * How much the water still grips the boat (0..1) for a hull wetness from buoyancy.ts. The keel and
 * rudder reach deep, so the grip stays full until most of the hull has left the water.
 */
export function waterGrip(wet: number): number {
  const t = clamp((wet - 0.02) / 0.33, 0, 1);
  return t * t * (3 - 2 * t);
}
