/*
Wind model: a base wind with gusts and shifts that drift downwind. Two modes:
- "steady": nearly the same wind everywhere, with gusts and small shifts (the classic mode);
- "natural": the wind differs across the map: big areas where it bends left or right, stronger and
  lighter patches, and slow swirls (eddies) that drift downwind with the air.
Edit this file to change how wind varies in space and time.
The same seed, mode and time give the same wind on every computer, so multiplayer rooms share it.
*/

import { DEG, KNOT, noise1, noise2, smoothstep } from "./math";

export type WindMode = "steady" | "natural";
export const WIND_MODES: WindMode[] = ["steady", "natural"];

export interface WindSample {
  /** Direction the wind blows FROM, radians clockwise from north. */
  fromDir: number;
  /** Wind speed in m/s. */
  speed: number;
}

export class WindField {
  /** Base direction the wind blows from, radians clockwise from north. */
  baseDir: number;
  /** Base wind speed in m/s. */
  baseSpeed: number;
  /** 0 = steady wind, 1 = very gusty. */
  gustiness = 0.6;
  seed: number;
  mode: WindMode = "steady";

  constructor(baseDirDeg = 0, baseSpeedKnots = 12, seed = 1, mode: WindMode = "steady") {
    this.baseDir = baseDirDeg * DEG;
    this.baseSpeed = baseSpeedKnots * KNOT;
    this.seed = seed;
    this.mode = mode;
  }

  sample(x: number, z: number, t: number): WindSample {
    // Air moves toward baseDir + PI. Gust patches travel with the wind.
    const ax = -Math.sin(this.baseDir);
    const az = Math.cos(this.baseDir);
    const along = x * ax + z * az - t * this.baseSpeed * 0.8;
    const across = x * az - z * ax;
    const s = this.seed * 17.3;
    const gust = noise2(along * 0.006 + s, across * 0.004) * 0.6 + noise1(t * 0.07 + s) * 0.4;
    const shift = noise2(along * 0.002 - s, across * 0.002 + 5.1) * 0.5 + noise1(t * 0.02 + s * 3) * 0.5;
    // Gale and storm winds are much gustier: gusts up to about 40% over the mean.
    const gustAmp = 0.22 + 0.18 * smoothstep(12, 25, this.baseSpeed);
    const fromDir = this.baseDir + shift * (9 + 4 * smoothstep(12, 25, this.baseSpeed)) * DEG * this.gustiness;
    const speed = Math.max(0, this.baseSpeed * (1 + gust * gustAmp * this.gustiness));
    if (this.mode === "steady") return { fromDir, speed };
    return this.natural(fromDir, speed, x, z, t, along, across, s, ax, az);
  }

  /** Natural mode: bends, patches and swirls on top of the steady wind. */
  private natural(
    fromDir: number,
    speed: number,
    x: number,
    z: number,
    t: number,
    along: number,
    across: number,
    s: number,
    ax: number,
    az: number,
  ): WindSample {
    // Big areas (about 1 km) where the wind is bent by up to ±25°, drifting downwind.
    const bend = noise2(along * 0.0011 + s * 0.7, across * 0.0011 - s) * 25 * DEG;
    // Stronger and lighter patches a few hundred metres wide (±35%).
    const patch = noise2(along * 0.0035 - s * 1.3, across * 0.0028 + 2.7) * 0.35;
    const dir = fromDir + bend;
    const sp = speed * (1 + patch);
    // Air velocity (where the air moves to) as a vector, then add swirls.
    let vx = -Math.sin(dir) * sp;
    let vz = Math.cos(dir) * sp;
    // Swirls: the curl of a smooth noise field gives eddies that turn, drifting with the wind.
    const e = 15;
    const psi = (px: number, pz: number) => {
      const a = px * ax + pz * az - t * this.baseSpeed * 0.8;
      const c = px * az - pz * ax;
      return noise2(a * 0.005 + s * 2.1, c * 0.005 - s * 0.4 + t * 0.004);
    };
    const dpdx = (psi(x + e, z) - psi(x - e, z)) / (2 * e);
    const dpdz = (psi(x, z + e) - psi(x, z - e)) / (2 * e);
    const swirl = this.baseSpeed * 0.3 * 200;
    vx += dpdz * swirl;
    vz -= dpdx * swirl;
    const outSpeed = Math.hypot(vx, vz);
    // Direction the wind comes FROM is opposite to where the air goes.
    return { fromDir: Math.atan2(-vx, vz), speed: Math.max(0, outSpeed) };
  }
}
