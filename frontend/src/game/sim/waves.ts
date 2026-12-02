/*
Ocean wave set (sum of Gerstner waves) shared by the GPU ocean shader and CPU physics.
Edit this file to change sea state or wave shapes. The shader in render/ocean.ts must use
the same formula, so change both together.
*/

import { DEG } from "./math";

export const WAVE_COUNT = 8;
const GRAVITY = 9.81;

export interface Wave {
  dirX: number;
  dirZ: number;
  k: number;
  amp: number;
  q: number;
  omega: number;
  phase: number;
}

const WAVELENGTHS = [62, 38, 24, 15.5, 10, 6.8, 4.4, 2.9];
const AMP_RATIO = [0.0072, 0.0074, 0.0072, 0.0068, 0.0065, 0.006, 0.0055, 0.005];
const ANGLE_OFFSETS = [0, -24, 31, -12, 48, -41, 17, 63];

export class WaveSet {
  waves: Wave[] = [];
  /** Multiplier for wave height. About 1 at 12 knots of wind. */
  seaState = 1;

  constructor(windFromDir: number, seaState = 1) {
    this.seaState = seaState;
    this.build(windFromDir);
  }

  build(windFromDir: number) {
    // Waves travel downwind: toward windFromDir + PI.
    const travel = windFromDir + Math.PI;
    this.waves = WAVELENGTHS.map((lambda, i) => {
      const angle = travel + ANGLE_OFFSETS[i] * DEG;
      const k = (2 * Math.PI) / lambda;
      const amp = lambda * AMP_RATIO[i] * this.seaState;
      return {
        dirX: Math.sin(angle),
        dirZ: -Math.cos(angle),
        k,
        amp,
        q: 0,
        omega: Math.sqrt(GRAVITY * k),
        phase: i * 1.7,
      };
    });
    this.updateSteepness();
  }

  setSeaState(seaState: number) {
    const ratio = seaState / this.seaState;
    this.seaState = seaState;
    for (const w of this.waves) w.amp *= ratio;
    this.updateSteepness();
  }

  private updateSteepness() {
    // Choppier crests in stronger wind, but never loops (sum of q*k*amp stays below 1).
    const total = Math.min(0.85, 0.45 + this.seaState * 0.2);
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

/** Sea state that roughly matches a wind speed in m/s. */
export function seaStateForWind(windSpeed: number): number {
  return Math.min(2.2, Math.max(0.25, windSpeed / 6.2));
}
