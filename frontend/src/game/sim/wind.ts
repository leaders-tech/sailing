/*
Wind model: a steady base wind with gusts and shifts that drift downwind.
Edit this file to change how wind varies in space and time.
The same seed and time give the same wind on every computer, which multiplayer will rely on.
*/

import { DEG, KNOT, noise1, noise2, smoothstep } from "./math";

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

  constructor(baseDirDeg = 0, baseSpeedKnots = 12, seed = 1) {
    this.baseDir = baseDirDeg * DEG;
    this.baseSpeed = baseSpeedKnots * KNOT;
    this.seed = seed;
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
    return {
      fromDir: this.baseDir + shift * (9 + 4 * smoothstep(12, 25, this.baseSpeed)) * DEG * this.gustiness,
      speed: Math.max(0, this.baseSpeed * (1 + gust * gustAmp * this.gustiness)),
    };
  }
}
