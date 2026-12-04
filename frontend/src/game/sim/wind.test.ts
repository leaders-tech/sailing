/*
Unit tests for the wind field: the same seed gives the same wind (multiplayer depends on it), and the
"natural" mode varies much more across the map than the "steady" mode.
Edit this file when wind.ts changes on purpose. Copy a test here for another wind mode.
*/

import { describe, expect, it } from "vitest";
import { DEG, KNOT, wrapPi } from "./math";
import { WindField, type WindMode } from "./wind";

/** Spread of wind direction (degrees) and speed (knots) over a 3 km square at one moment. */
function spread(mode: WindMode) {
  const w = new WindField(0, 14, 42, mode);
  let minD = Infinity;
  let maxD = -Infinity;
  let minS = Infinity;
  let maxS = -Infinity;
  for (let x = -1500; x <= 1500; x += 150) {
    for (let z = -1500; z <= 1500; z += 150) {
      const s = w.sample(x, z, 100);
      const d = wrapPi(s.fromDir) / DEG;
      minD = Math.min(minD, d);
      maxD = Math.max(maxD, d);
      minS = Math.min(minS, s.speed / KNOT);
      maxS = Math.max(maxS, s.speed / KNOT);
    }
  }
  return { dir: maxD - minD, speed: maxS - minS };
}

describe("wind field", () => {
  it("gives the same wind for the same seed, mode and time", () => {
    for (const mode of ["steady", "natural"] as WindMode[]) {
      const a = new WindField(30, 15, 1234, mode).sample(310, -220, 57.5);
      const b = new WindField(30, 15, 1234, mode).sample(310, -220, 57.5);
      expect(a).toEqual(b);
    }
  });

  it("a different seed gives a different natural wind", () => {
    const a = new WindField(30, 15, 1, "natural").sample(310, -220, 57.5);
    const b = new WindField(30, 15, 2, "natural").sample(310, -220, 57.5);
    expect(a.fromDir).not.toBeCloseTo(b.fromDir, 3);
  });

  it("natural wind bends and changes strength across the map much more than steady wind", () => {
    const steady = spread("steady");
    const natural = spread("natural");
    expect(natural.dir).toBeGreaterThan(steady.dir * 1.8);
    expect(natural.dir).toBeGreaterThan(25);
    expect(natural.speed).toBeGreaterThan(steady.speed * 1.3);
  });

  it("natural wind keeps blowing from about the base direction on average", () => {
    const w = new WindField(90, 12, 5, "natural");
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < 400; i++) {
      const s = w.sample((i % 20) * 200 - 2000, Math.floor(i / 20) * 200 - 2000, 10);
      sx += Math.sin(s.fromDir);
      sz += Math.cos(s.fromDir);
    }
    expect(Math.abs(wrapPi(Math.atan2(sx, sz) - 90 * DEG)) / DEG).toBeLessThan(15);
  });

  it("the swirls move: the wind at one spot changes over a minute", () => {
    const w = new WindField(0, 12, 9, "natural");
    const a = w.sample(100, 100, 0);
    const b = w.sample(100, 100, 60);
    expect(Math.abs(a.fromDir - b.fromDir) + Math.abs(a.speed - b.speed)).toBeGreaterThan(0.01);
  });
});
