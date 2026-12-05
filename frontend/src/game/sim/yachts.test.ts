/*
Unit tests for the yacht line-up: every yacht must sail sensibly, and they must differ the way
the boat shop promises (Cat 20 fastest on a reach and hardly heels, Skiff 18 planes downwind,
Sprint 20 planes downwind nearly as fast as the cat,
Racer 40 quickest monohull upwind). Shop prices and stats must be sane.
Edit this file when you add or retune a yacht. Copy a test here for a new yacht.
*/

import { describe, expect, it } from "vitest";
import { apparentWind, createBoatState, depowerEase, idealSheet, stepBoat, vmgToWind, type BoatControls } from "./boat";
import { buildHullColumns } from "./buoyancy";
import { DEG, KNOT, wrapPi } from "./math";
import { CAT_20, FIRST_25, RACER_30, RACER_40, SKIFF_18, SPORT_20, SPRINT_20, YACHTS, type YachtSpec } from "./yachts";

function sail(spec: YachtSpec, twaDeg: number, gennaker = false, windKn = 12) {
  const s = createBoatState(0, 0, twaDeg * DEG);
  const c: BoatControls = { rudder: 0, mainSheet: 0.3, jibSheet: 0.3, gennakerSheet: 0.5, throttle: 0, motorOn: false, gennakerHoist: gennaker ? 1 : 0, jibHoist: gennaker ? 0 : 1 };
  let maxHeel = 0;
  let speed = 0;
  let vmg = 0;
  let n = 0;
  for (let t = 0; t < 80; t += 1 / 120) {
    const aw = apparentWind(s, 0, windKn * KNOT);
    // Like auto-trim: ease the main when the boat heels too far (a catamaran as soon as a hull flies).
    c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
    c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
    c.gennakerSheet = idealSheet(aw.awF, aw.awR, spec.gennaker);
    c.rudder = Math.max(-0.5, Math.min(0.5, -(s.heading - twaDeg * DEG) * 2 - s.yawRate * 1.5));
    stepBoat(spec, s, c, 0, windKn * KNOT, 1 / 120);
    maxHeel = Math.max(maxHeel, Math.abs(s.heel));
    if (t > 60) {
      speed += Math.hypot(s.u, s.v);
      vmg += vmgToWind(s, 0);
      n++;
    }
  }
  return { kn: speed / n / KNOT, vmgKn: vmg / n / KNOT, maxHeelDeg: maxHeel / DEG };
}

describe("yacht line-up", () => {
  it("every yacht sails upwind, reaches and runs without capsizing", () => {
    for (const y of YACHTS) {
      const up = sail(y, 45);
      const reach = sail(y, 100);
      const run = sail(y, 140, true);
      expect(up.vmgKn, y.name).toBeGreaterThan(2.5);
      expect(reach.kn, y.name).toBeGreaterThan(5);
      expect(run.kn, y.name).toBeGreaterThan(5);
      for (const r of [up, reach, run]) expect(r.maxHeelDeg, y.name).toBeLessThan(45);
    }
  }, 60_000);

  it("Racer 30 is the fastest upwind", () => {
    expect(sail(RACER_30, 45).vmgKn).toBeGreaterThan(sail(FIRST_25, 45).vmgKn);
    expect(sail(RACER_30, 45).vmgKn).toBeGreaterThan(sail(SPORT_20, 45).vmgKn);
  });

  it("Sport 20 under gennaker beats the Cruiser 25 downwind", () => {
    expect(sail(SPORT_20, 140, true).kn).toBeGreaterThan(sail(FIRST_25, 140, true).kn);
  });
});

/** Sail close-hauled, then tack onto the other board. Returns seconds to settle and speed after. */
function tack(spec: YachtSpec, windKn = 12) {
  const s = createBoatState(0, 0, 45 * DEG);
  s.u = 3;
  const c: BoatControls = { rudder: 0, mainSheet: 0.1, jibSheet: 0.2, throttle: 0, motorOn: false };
  let target = 45 * DEG;
  let settled = -1;
  for (let t = 0; t < 60; t += 1 / 120) {
    if (t > 25) target = -45 * DEG;
    const aw = apparentWind(s, 0, windKn * KNOT);
    c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
    c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
    c.rudder = Math.max(-0.42, Math.min(0.42, -wrapPi(s.heading - target) * 2 - s.yawRate * 1.2));
    stepBoat(spec, s, c, 0, windKn * KNOT, 1 / 120);
    if (t > 25 && settled < 0 && Math.abs(wrapPi(s.heading - target)) < 10 * DEG) settled = t - 25;
  }
  return { seconds: settled, kn: Math.hypot(s.u, s.v) / KNOT };
}

describe("new boats", () => {
  it("Cat 20 is the fastest boat on a reach", () => {
    const cat = sail(CAT_20, 100).kn;
    // The Wave Rider board is in a class of its own (see board.test.ts).
    for (const y of YACHTS) if (y !== CAT_20 && !y.board) expect(cat, y.name).toBeGreaterThan(sail(y, 100).kn + 1);
  });

  it("Cat 20 barely heels, even in a breeze", () => {
    expect(sail(CAT_20, 45).maxHeelDeg).toBeLessThan(12);
    expect(sail(CAT_20, 100, false, 16).maxHeelDeg).toBeLessThan(15);
    expect(sail(CAT_20, 45).maxHeelDeg).toBeLessThan(sail(SPORT_20, 45).maxHeelDeg);
  });

  it("every boat, the catamaran too, can tack", () => {
    for (const y of YACHTS) {
      const r = tack(y);
      expect(r.seconds, y.name).toBeGreaterThan(0);
      expect(r.seconds, y.name).toBeLessThan(25);
      expect(r.kn, y.name).toBeGreaterThan(2.5);
    }
  });

  it("Skiff 18 planes downwind in a breeze, faster than the heavier monohulls", () => {
    const skiff = sail(SKIFF_18, 140, true, 18).kn;
    for (const y of [FIRST_25, SPORT_20, RACER_30, RACER_40]) expect(skiff, y.name).toBeGreaterThan(sail(y, 140, true, 18).kn);
  });

  it("Racer 40 is the fastest monohull upwind", () => {
    const big = sail(RACER_40, 45).vmgKn;
    for (const y of [FIRST_25, SPORT_20, SKIFF_18, RACER_30]) expect(big, y.name).toBeGreaterThan(sail(y, 45).vmgKn);
  });

  it("Sprint 20 planes downwind nearly as fast as the Cat 20 and beats every monohull there", () => {
    const sprint = sail(SPRINT_20, 140, true, 18).kn;
    const cat = sail(CAT_20, 140, true, 18).kn;
    expect(sprint).toBeGreaterThan(cat * 0.85);
    for (const y of [FIRST_25, SPORT_20, SKIFF_18, RACER_30, RACER_40]) expect(sprint, y.name).toBeGreaterThan(sail(y, 140, true, 18).kn);
  });

  it("Sprint 20 is a monohull: it heels more than the cat and is slower upwind than the Racer 40", () => {
    expect(SPRINT_20.hulls ?? 1).toBe(1);
    expect(sail(SPRINT_20, 45).maxHeelDeg).toBeGreaterThan(sail(CAT_20, 45).maxHeelDeg);
    expect(sail(SPRINT_20, 45).vmgKn).toBeLessThan(sail(RACER_40, 45).vmgKn);
  });

  it("the catamaran floats on two hulls", () => {
    const cols = buildHullColumns(CAT_20);
    const port = cols.filter((c) => c.x < -0.5).length;
    const starboard = cols.filter((c) => c.x > 0.5).length;
    expect(port).toBe(starboard);
    expect(cols.filter((c) => Math.abs(c.x) < 0.5).length).toBe(0);
  });
});

describe("boat shop data", () => {
  it("has unique ids, every boat free, and stats from 1 to 10", () => {
    expect(new Set(YACHTS.map((y) => y.id)).size).toBe(YACHTS.length);
    expect(YACHTS.every((y) => y.price === 0)).toBe(true);
    for (const y of YACHTS) {
      for (const v of Object.values(y.stats)) {
        expect(v, y.name).toBeGreaterThanOrEqual(1);
        expect(v, y.name).toBeLessThanOrEqual(10);
      }
    }
  });
});
