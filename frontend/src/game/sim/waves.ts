/*
Ocean wave set (sum of Gerstner waves) shared by the GPU ocean shader and CPU physics.
Edit this file to change sea state or wave shapes. The shader in render/ocean.ts must use
the same formula, so change both together.
*/

import { DEG } from "./math";

export const WAVE_COUNT = 16;
const GRAVITY = 9.81;
/** Longest and shortest wavelength in the set, m. Shorter ripples are drawn only in the shader. */
const LONGEST = 74;
const SHORTEST = 2.6;
/** Root-mean-square wave amplitude at sea state 1, m (sets how tall the sea looks). */
const RMS_AMP = 0.57;

export interface Wave {
  dirX: number;
  dirZ: number;
  k: number;
  amp: number;
  q: number;
  omega: number;
  phase: number;
}

/** Small seeded random generator, so the sea looks the same on every load and in tests. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class WaveSet {
  waves: Wave[] = [];
  /** Multiplier for wave height. About 1 at 12 knots of wind. */
  seaState = 1;

  constructor(windFromDir: number, seaState = 1, seed = 7) {
    this.seaState = seaState;
    this.build(windFromDir, seed);
  }

  build(windFromDir: number, seed = 7) {
    // Waves travel downwind: toward windFromDir + PI. Wavelengths, directions, and phases are
    // spread at random around that, so the sea does not repeat. Short waves spread wider.
    const rand = mulberry32(seed);
    const travel = windFromDir + Math.PI;
    const raw: Wave[] = [];
    let energy = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const f = i / (WAVE_COUNT - 1);
      const lambda = LONGEST * Math.pow(SHORTEST / LONGEST, f) * (0.88 + 0.24 * rand());
      const spread = (16 + 58 * f) * DEG;
      const angle = travel + (rand() * 2 - 1) * spread;
      const k = (2 * Math.PI) / lambda;
      const amp = lambda * (0.0075 - 0.0025 * f) * (0.75 + 0.5 * rand());
      energy += amp * amp;
      raw.push({ dirX: Math.sin(angle), dirZ: -Math.cos(angle), k, amp, q: 0, omega: Math.sqrt(GRAVITY * k), phase: rand() * Math.PI * 2 });
    }
    const scale = (RMS_AMP * this.seaState) / Math.sqrt(energy);
    for (const w of raw) w.amp *= scale;
    this.waves = raw;
    this.updateSteepness();
  }

  setSeaState(seaState: number) {
    const ratio = seaState / this.seaState;
    this.seaState = seaState;
    for (const w of this.waves) w.amp *= ratio;
    this.updateSteepness();
  }

  private updateSteepness() {
    // Choppier crests in stronger wind (sharp, steep crests in a storm), but never loops
    // (sum of q*k*amp stays below 1).
    const total = Math.min(0.92, 0.45 + this.seaState * 0.2);
    for (const w of this.waves) w.q = total / (w.k * w.amp * WAVE_COUNT);
  }

  /** Gerstner displacement of a surface point that starts at (x, z). */
  displace(x: number, z: number, t: number, out: { x: number; y: number; z: number }) {
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (const w of this.waves) {
      const theta = w.k * (w.dirX * x + w.dirZ * z) - w.omega * t + w.phase;
      const c = Math.cos(theta);
      dx += w.q * w.amp * w.dirX * c;
      dz += w.q * w.amp * w.dirZ * c;
      dy += w.amp * Math.sin(theta);
    }
    out.x = dx;
    out.y = dy;
    out.z = dz;
  }

  /** Water surface height at world (x, z). Undoes the sideways Gerstner shift by iteration. */
  heightAt(x: number, z: number, t: number): number {
    const d = { x: 0, y: 0, z: 0 };
    let px = x;
    let pz = z;
    for (let i = 0; i < 3; i++) {
      this.displace(px, pz, t, d);
      px = x - d.x;
      pz = z - d.z;
    }
    this.displace(px, pz, t, d);
    return d.y;
  }

  /** Packs waves into two vec4 arrays for the shader. */
  toUniforms(a: Float32Array, b: Float32Array) {
    this.waves.forEach((w, i) => {
      a.set([w.dirX, w.dirZ, w.k, w.amp], i * 4);
      b.set([w.q, w.omega, w.phase, 0], i * 4);
    });
  }
}

/** Highest sea state: a full storm (significant wave height about 8 m). */
export const MAX_SEA_STATE = 5;

/**
 * Sea state that roughly matches a wind speed in m/s. It grows quickly up to a fresh breeze, then
 * more slowly in a gale and a storm (the sea needs a long time and distance to build).
 */
export function seaStateForWind(windSpeed: number): number {
  const fresh = Math.max(0.25, windSpeed / 6.2);
  if (windSpeed <= 12) return fresh;
  return Math.min(MAX_SEA_STATE, 12 / 6.2 + (windSpeed - 12) * 0.16);
}

/** 0 in normal weather, rising to 1 in a full storm: used for breaking crests and spindrift. */
export function stormFactor(seaState: number): number {
  const t = Math.min(1, Math.max(0, (seaState - 2.2) / 2.3));
  return t * t * (3 - 2 * t);
}
