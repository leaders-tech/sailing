/*
Unit tests for the ocean wave set: random but repeatable waves, sea height that follows the wind
like a real wind sea, no visible repeating pattern, wave pressure fading with depth,
and a CPU height lookup that matches the displaced surface the shader draws.
Edit this file when the wave model changes on purpose.
Copy a test pattern here when you add another sea feature (swell, currents).
*/

import { describe, expect, it } from "vitest";
import { effectiveFetch, MAX_SEA_STATE, seaStateForWind, stormFactor, WAVE_COUNT, WaveSet, windSeaHeight, windSeaPeriod } from "./waves";

const KN = 0.514444;

describe("wave set", () => {
  it("builds the same random sea every time", () => {
    const a = new WaveSet(0.3, 6);
    const b = new WaveSet(0.3, 6);
    expect(a.waves).toHaveLength(WAVE_COUNT);
    expect(a.waves).toEqual(b.waves);
  });

  it("spreads wavelengths and directions so the sea does not repeat", () => {
    const w = new WaveSet(0, 6).waves;
    const lambdas = w.map((x) => (2 * Math.PI) / x.k);
    expect(Math.max(...lambdas) / Math.min(...lambdas)).toBeGreaterThan(15);
    const dirs = new Set(w.map((x) => Math.atan2(x.dirX, -x.dirZ).toFixed(3)));
    expect(dirs.size).toBe(WAVE_COUNT);
  });

  it("every wave obeys deep-water dispersion (omega^2 = g k)", () => {
    for (const w of new WaveSet(0.7, 12).waves) expect(w.omega * w.omega).toBeCloseTo(9.81 * w.k, 6);
  });

  it("gets taller with more wind", () => {
    const calm = new WaveSet(0, 4);
    const windy = new WaveSet(0, 11);
    expect(windy.hs).toBeGreaterThan(calm.hs * 2);
    // Gerstner crests never loop over.
    expect(windy.waves.reduce((sum, x) => sum + x.q * x.k * x.amp, 0)).toBeLessThan(1);
  });

  it("wave heights follow a real wind sea (Pierson-Moskowitz, 200 km fetch)", () => {
    // Significant wave height, m, for a wind in knots: compare with the Beaufort scale's probable heights.
    const hs = (kn: number) => windSeaHeight(kn * KN);
    expect(hs(10)).toBeGreaterThan(0.4);
    expect(hs(10)).toBeLessThan(0.9);
    expect(hs(20)).toBeGreaterThan(1.5);
    expect(hs(20)).toBeLessThan(2.8);
    expect(hs(40)).toBeGreaterThan(3.5);
    expect(hs(40)).toBeLessThan(6);
    // A storm is a big weather system with a long effective fetch: open-ocean storm seas.
    expect(hs(50)).toBeGreaterThan(7);
    expect(hs(50)).toBeLessThan(10);
    expect(hs(60)).toBeGreaterThan(10);
    expect(hs(60)).toBeLessThan(14);
    // Peak period: about 4 s in a light breeze, 15-17 s in a 60-knot storm.
    expect(windSeaPeriod(10 * KN)).toBeGreaterThan(3);
    expect(windSeaPeriod(10 * KN)).toBeLessThan(5);
    expect(windSeaPeriod(60 * KN)).toBeGreaterThan(14);
    expect(windSeaPeriod(60 * KN)).toBeLessThan(18);
    // Wind seas are never steeper than about 1/15 (height / peak wavelength).
    for (const kn of [8, 15, 25, 40, 60]) {
      const t = windSeaPeriod(kn * KN);
      expect(hs(kn) / ((9.81 * t * t) / (2 * Math.PI))).toBeLessThan(1 / 15);
    }
    // The wave set has that height (plus a low swell).
    const set = new WaveSet(0, 20 * KN);
    expect(set.hs).toBeGreaterThan(hs(20));
    expect(set.hs).toBeLessThan(hs(20) + 0.2);
  });

  it("puts the energy at the peak wavelength", () => {
    const set = new WaveSet(0, 25 * KN);
    const t = windSeaPeriod(25 * KN);
    const peak = (9.81 * t * t) / (2 * Math.PI);
    const biggest = set.waves.reduce((a, b) => (b.amp > a.amp ? b : a));
    const lambda = (2 * Math.PI) / biggest.k;
    expect(lambda).toBeGreaterThan(peak * 0.5);
    expect(lambda).toBeLessThan(peak * 2);
  });

  it("heightAt matches the displaced surface point", () => {
    const set = new WaveSet(1.1, 9);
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

  it("a hull deeper down feels less of the short chop", () => {
    const set = new WaveSet(0, 8);
    expect(set.pressureHeightAt(5, 7, 3, 0)).toBe(set.heightAt(5, 7, 3));
    let surface = 0;
    let deep = 0;
    let diff = 0;
    for (let x = 0; x < 40; x += 0.7) {
      const h = set.heightAt(x, 0, 2);
      const p = set.pressureHeightAt(x, 0, 2, 0.4);
      surface += h * h;
      deep += p * p;
      diff += (h - p) ** 2;
    }
    expect(deep).toBeLessThan(surface);
    // The long waves still come through almost fully.
    expect(diff).toBeLessThan(surface * 0.3);
  });

  it("does not repeat itself within a few wavelengths", () => {
    // Correlate a patch of sea with the same patch moved 2.5 to 6 peak wavelengths away in three
    // directions: a sea made of a few regular waves would match itself somewhere (a visible pattern).
    for (const kn of [12, 40]) {
      const set = new WaveSet(0, kn * KN);
      const t = windSeaPeriod(kn * KN);
      const peak = (9.81 * t * t) / (2 * Math.PI);
      const pts: [number, number][] = [];
      for (let x = -100; x <= 100; x += 20) for (let z = -100; z <= 100; z += 20) pts.push([x, z]);
      const base = pts.map(([x, z]) => set.heightAt(x, z, 2));
      let worst = 0;
      for (let d = 2.5 * peak; d <= 6 * peak; d += peak / 4) {
        for (const [ux, uz] of [
          [0, 1],
          [1, 0],
          [0.7, 0.7],
        ]) {
          let ab = 0;
          let aa = 0;
          let bb = 0;
          pts.forEach(([x, z], i) => {
            const b = set.heightAt(x + d * ux, z + d * uz, 2);
            ab += base[i] * b;
            aa += base[i] * base[i];
            bb += b * b;
          });
          worst = Math.max(worst, Math.abs(ab / Math.sqrt(aa * bb)));
        }
      }
      expect(worst, `${kn} kn`).toBeLessThan(0.8);
    }
  });

  it("builds a storm sea in a gale, with sharp crests that still never loop", () => {
    const fresh = seaStateForWind(9);
    const storm = seaStateForWind(30);
    expect(storm).toBeGreaterThan(fresh * 2.5);
    expect(seaStateForWind(100)).toBe(MAX_SEA_STATE);
    expect(stormFactor(fresh)).toBe(0);
    expect(stormFactor(storm)).toBeGreaterThan(0.9);
    const set = new WaveSet(0, 30);
    expect(set.seaState).toBeCloseTo(storm, 6);
    expect(set.waves.reduce((sum, x) => sum + x.q * x.k * x.amp, 0)).toBeLessThan(1);
    // Highest point over a patch of sea: storm waves several metres tall.
    let top = 0;
    for (let x = -200; x <= 200; x += 5) for (let z = -200; z <= 200; z += 5) top = Math.max(top, set.heightAt(x, z, 3));
    expect(top).toBeGreaterThan(3);
  });

  it("keeps the normal sea up to 30 knots and only grows the storm fetch above it", () => {
    expect(effectiveFetch(10 * KN)).toBe(200_000);
    expect(effectiveFetch(30 * KN)).toBe(200_000);
    expect(effectiveFetch(45 * KN)).toBeGreaterThan(200_000);
    expect(effectiveFetch(60 * KN)).toBeCloseTo(640_000, -4);
    // Coastal-sea heights below 30 knots (JONSWAP fetch-limited, 200 km).
    expect(windSeaHeight(30 * KN)).toBeCloseTo(3.42, 1);
    expect(windSeaHeight(20 * KN)).toBeCloseTo(2.07, 1);
  });

  it("a 60-knot storm sea is a dozen metres high with crests far above a boat", () => {
    const set = new WaveSet(0, 60 * KN);
    expect(set.hs).toBeGreaterThan(10);
    expect(set.hs).toBeLessThan(14);
    expect(set.waves.reduce((sum, x) => sum + x.q * x.k * x.amp, 0)).toBeLessThan(1);
    let top = 0;
    for (let x = -300; x <= 300; x += 6) for (let z = -300; z <= 300; z += 6) top = Math.max(top, set.heightAt(x, z, 5));
    expect(top).toBeGreaterThan(6);
  });

  it("follows a change of wind", () => {
    const set = new WaveSet(0, 5);
    const before = set.hs;
    set.setWind(15);
    expect(set.hs).toBeGreaterThan(before * 3);
    expect(set.hs).toBeCloseTo(new WaveSet(0, 15).hs, 6);
  });
});
