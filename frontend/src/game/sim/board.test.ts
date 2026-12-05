/*
Unit tests for the Wave Rider board's special rules (sim/board.ts): turning in the air adds speed
only for the board, landings keep its speed, the rider's hiking keeps it upright even in a 60-knot
storm, it pops off wave crests, and every other yacht is untouched by these rules.
Edit this file when board.ts or the Wave Rider in yachts.ts change on purpose.
Copy a test here when you add another boat with special rules.
*/

import { describe, expect, it } from "vitest";
import { boardAirStep, boardLanding, hikingArm } from "./board";
import { computeSailForces, createBoatState, depowerEase, rightingArm, stepBoat, type BoatControls, type BoatState } from "./boat";
import { DEG, KNOT } from "./math";
import { seaTrial } from "./seaTrial";
import { CAT_20, hasSail, SPRINT_20, WAVE_RIDER, YACHTS, type YachtSpec } from "./yachts";

const loose: BoatControls = { rudder: 0, mainSheet: 1, jibSheet: 1, throttle: 0, motorOn: false };

/** Fly for `seconds` with no water grip and no wind, S-turning (rudder left, then right). */
function flyAndStrafe(spec: YachtSpec, seconds: number, turnEvery = 0.4) {
  const s = createBoatState(0, 0, 0);
  s.u = 10;
  const c = { ...loose };
  const dt = 1 / 120;
  for (let t = 0; t < seconds; t += dt) {
    c.rudder = Math.floor(t / turnEvery) % 2 === 0 ? 0.5 : -0.5;
    stepBoat(spec, s, c, 0, 0, dt, { wet: 0 });
  }
  return s;
}

describe("air strafe", () => {
  it("S-turning in the air speeds the board up", () => {
    const s = flyAndStrafe(WAVE_RIDER, 1.2);
    expect(Math.hypot(s.u, s.v)).toBeGreaterThan(10 + 1.5);
  });

  it("only the board gets it: a normal yacht in the air does not speed up by steering", () => {
    for (const y of YACHTS.filter((x) => !x.board)) {
      const s = flyAndStrafe(y, 1.2);
      expect(Math.hypot(s.u, s.v), y.name).toBeLessThanOrEqual(10.01);
    }
  });

  it("one jump can add only so much speed", () => {
    const s = flyAndStrafe(WAVE_RIDER, 6);
    expect(Math.hypot(s.u, s.v)).toBeLessThan(10 + WAVE_RIDER.board!.maxAirGain + 0.3);
    expect(s.airGain).toBeGreaterThan(WAVE_RIDER.board!.maxAirGain - 0.3);
  });

  it("flying straight gives nothing, and the budget refills back on the water", () => {
    const s = createBoatState(0, 0, 0);
    s.u = 10;
    boardAirStep(WAVE_RIDER, s, loose, 0, 0.5);
    expect(s.u).toBe(10);
    s.airGain = 3;
    boardAirStep(WAVE_RIDER, s, loose, 1, 0.01);
    expect(s.airGain).toBe(0);
  });
});

describe("landing", () => {
  it("the board lands without losing speed and carries on where it points", () => {
    const s: BoatState = { ...createBoatState(), u: 10, v: 4 };
    expect(boardLanding(WAVE_RIDER, s)).toBe(true);
    expect(s.v).toBe(0);
    expect(s.u).toBeGreaterThan(Math.hypot(10, 4) * 0.98);
  });

  it("other yachts are not handled here (they slam, see seaway.ts)", () => {
    const s: BoatState = { ...createBoatState(), u: 10, v: 4 };
    expect(boardLanding(SPRINT_20, s)).toBe(false);
    expect([s.u, s.v]).toEqual([10, 4]);
  });
});

describe("one sail and the rider", () => {
  it("has only its one sail: the jib and gennaker make no force", () => {
    expect(hasSail(WAVE_RIDER, "jib")).toBe(false);
    expect(hasSail(WAVE_RIDER, "gennaker")).toBe(false);
    expect(hasSail(SPRINT_20, "gennaker")).toBe(true);
    const s = createBoatState(0, 0, 100 * DEG);
    const f = computeSailForces(WAVE_RIDER, s, { ...loose, mainSheet: 0.3, gennakerHoist: 1 }, 0, 15 * KNOT);
    expect(f.jib.driveForce).toBe(0);
    expect(f.gennaker.driveForce).toBe(0);
    expect(f.main.driveForce).toBeGreaterThan(0);
  });

  it("the rider caps the pull on the rig, so a gale cannot overpower it", () => {
    const s = createBoatState(0, 0, 90 * DEG);
    const f = computeSailForces(WAVE_RIDER, s, { ...loose, mainSheet: 0 }, 0, 60 * KNOT);
    expect(Math.hypot(f.main.driveForce, f.main.sideForce)).toBeLessThanOrEqual(WAVE_RIDER.board!.maxSailForce + 1e-6);
  });

  it("hiking adds a big righting arm for the board and nothing for other yachts", () => {
    expect(hikingArm(WAVE_RIDER, 30 * DEG)).toBeCloseTo(WAVE_RIDER.board!.hikingArm, 6);
    expect(rightingArm(WAVE_RIDER, 90 * DEG)).toBeGreaterThan(2);
    for (const y of YACHTS.filter((x) => !x.board)) {
      expect(hikingArm(y, 30 * DEG), y.name).toBe(0);
      expect(depowerEase(y, 5 * DEG), y.name).toBe(0);
    }
  });
});

describe("Wave Rider at sea", () => {
  it("jumps off waves and still never falls over in a 60-knot storm", () => {
    for (const twa of [60, 100, 140]) {
      const r = seaTrial(WAVE_RIDER, 60, twa, 60);
      expect(r.capsized, `${twa}°`).toBe(false);
      expect(r.landings, `${twa}°`).toBeGreaterThan(5);
    }
  }, 120_000);

  it("is faster than the Cat 20 and the Sprint 20 on a reach in strong wind", () => {
    const board = seaTrial(WAVE_RIDER, 30, 100, 60).speedKn;
    expect(board).toBeGreaterThan(seaTrial(CAT_20, 30, 100, 60).speedKn);
    expect(board).toBeGreaterThan(seaTrial(SPRINT_20, 30, 100, 60).speedKn);
  }, 120_000);

  it("pops off crests far more than a keelboat in the same sea", () => {
    const board = seaTrial(WAVE_RIDER, 30, 100, 60);
    const sprint = seaTrial(SPRINT_20, 30, 100, 60);
    expect(board.airborneSeconds).toBeGreaterThan(sprint.airborneSeconds + 0.5);
  }, 120_000);
});
