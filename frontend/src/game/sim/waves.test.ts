/*
Unit tests for the ocean wave set: random but repeatable waves, sea height that follows the wind,
and a CPU height lookup that matches the displaced surface the shader draws.
Edit this file when the wave model changes on purpose.
Copy a test pattern here when you add another sea feature (swell, currents).
*/

import { describe, expect, it } from "vitest";
import { seaStateForWind, WAVE_COUNT, WaveSet } from "./waves";

describe("wave set", () => {
  it("builds the same random sea every time", () => {
    const a = new WaveSet(0.3, 1);
    const b = new WaveSet(0.3, 1);
    expect(a.waves).toHaveLength(WAVE_COUNT);
    expect(a.waves).toEqual(b.waves);
  });

  it("spreads wavelengths and directions so the sea does not repeat", () => {
    const w = new WaveSet(0, 1).waves;
    const lambdas = w.map((x) => (2 * Math.PI) / x.k);
    expect(Math.max(...lambdas) / Math.min(...lambdas)).toBeGreaterThan(15);
    const dirs = new Set(w.map((x) => Math.atan2(x.dirX, -x.dirZ).toFixed(2)));
    expect(dirs.size).toBe(WAVE_COUNT);
  });

  it("gets taller with more wind", () => {
    const rms = (s: WaveSet) => Math.sqrt(s.waves.reduce((sum, x) => sum + x.amp * x.amp, 0));
    const calm = new WaveSet(0, seaStateForWind(4));
    const windy = new WaveSet(0, seaStateForWind(11));
    expect(rms(windy)).toBeGreaterThan(rms(calm) * 2);
    // Gerstner crests never loop over.
    for (const x of windy.waves) expect(x.q * x.k * x.amp * WAVE_COUNT).toBeLessThan(1);
  });

  it("heightAt matches the displaced surface point", () => {
    const set = new WaveSet(1.1, 1.5);
    const d = { x: 0, y: 0, z: 0 };
    for (const [x0, z0, t] of [
      [3, -7, 0],
      [40, 12, 5.5],
      [-120, 60, 31],
    ]) {
      set.displace(x0, z0, t, d);
      expect(set.heightAt(x0 + d.x, z0 + d.z, t)).toBeCloseTo(d.y, 2);
    }
  });
});
