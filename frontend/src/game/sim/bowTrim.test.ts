/*
Unit tests for how the bow trims at speed: the sails' drive pushes the bow down, but head sails lift
it and the moving hull's dynamic lift holds it near its running trim. Planing boats must run a few
degrees bow-up, displacement keelboats about level, and a boat stuffed hard in a storm must still
be able to pitchpole.
Edit this file when sailPitchMoment (boat.ts), runningTrim or the dynamic lift (buoyancy.ts) change on purpose.
Copy a test here to lock in another pitch behaviour.
*/

import { describe, expect, it } from "vitest";
import { computeSailForces, createBoatState, sailPitchMoment, type SailForces, type SailResult } from "./boat";
import { createFloatState, Hydrostatics, runningTrim } from "./buoyancy";
import { DEG, KNOT } from "./math";
import { seaTrial } from "./seaTrial";
import { CAT_20, FIRST_25, RACER_30, RACER_40, SKIFF_18, SPORT_20, SPRINT_20 } from "./yachts";

const quiet: SailResult = { angle: 0, aoa: 0, state: "luffing", driveForce: 0, sideForce: 0 };

function only(which: "main" | "jib" | "gennaker", drive: number, side = 0): SailForces {
  const f: SailForces = {
    forward: drive,
    side,
    heelMoment: 0,
    yawMoment: 0,
    main: quiet,
    jib: quiet,
    gennaker: quiet,
    apparent: { speed: 8, angle: 2 },
  };
  f[which] = { ...quiet, state: "good", driveForce: drive, sideForce: side };
  return f;
}

describe("sail pitch moment", () => {
  it("drive tips the bow down, but a gennaker's pull tips it far less than the main's", () => {
    const main = sailPitchMoment(SPORT_20, only("main", 1000), {}, 0);
    const genn = sailPitchMoment(SPORT_20, only("gennaker", 1000), {}, 0);
    expect(main).toBeLessThan(0);
    expect(genn).toBeLessThan(0);
    expect(genn).toBeGreaterThan(main * 0.85);
  });

  it("a heeled rig's centre of effort is lower, so it tips the bow less", () => {
    const upright = sailPitchMoment(FIRST_25, only("main", 1000), {}, 0);
    const heeled = sailPitchMoment(FIRST_25, only("main", 1000), {}, 30 * DEG);
    expect(heeled).toBeGreaterThan(upright);
  });

  it("a heeled head sail presses its side of the bow down a little", () => {
    const upright = sailPitchMoment(SPORT_20, only("jib", 0, 800), {}, 0);
    const heeled = sailPitchMoment(SPORT_20, only("jib", 0, 800), {}, 20 * DEG);
    expect(upright).toBeGreaterThan(0); // jib lift
    expect(heeled).toBeLessThan(upright);
  });

  it("matches the forces the boat really makes on a broad reach with the gennaker", () => {
    const s = createBoatState(0, 0, 135 * DEG);
    s.u = 6;
    const c = { rudder: 0, mainSheet: 0.6, jibSheet: 0.5, gennakerSheet: 0.4, throttle: 0, motorOn: false, mainHoist: 1, jibHoist: 0, gennakerHoist: 1 };
    const f = computeSailForces(SPRINT_20, s, c, 0, 18 * KNOT);
    expect(f.forward).toBeGreaterThan(0);
    expect(sailPitchMoment(SPRINT_20, f, c, 0)).toBeLessThan(0);
  });
});

describe("running trim of a moving hull", () => {
  it("is level at rest, a little bow-up at hull speed, and more for a planing hull", () => {
    expect(runningTrim(FIRST_25, 0)).toBe(0);
    expect(runningTrim(FIRST_25, 0.45) / DEG).toBeGreaterThan(1.5);
    expect(runningTrim(SPRINT_20, 0.8) / DEG).toBeGreaterThan(4);
    expect(runningTrim(CAT_20, 1) / DEG).toBeLessThan(2.5);
  });

  it("lifts the bow of a hull moving through flat water", () => {
    const hydro = new Hydrostatics(SPRINT_20);
    const f = createFloatState();
    for (let t = 0; t < 10; t += 1 / 60) hydro.step(f, 0, 0, 0, 0, () => 0, 1 / 60, 0, 0, 8);
    expect(f.pitch / DEG).toBeGreaterThan(3);
    expect(f.pitch / DEG).toBeLessThan(6);
  });

  it("a buried bow loses its lift: a huge bow-down push still sinks it at speed", () => {
    const hydro = new Hydrostatics(CAT_20);
    const f = createFloatState();
    for (let t = 0; t < 3; t += 1 / 60) hydro.step(f, 0, 0, 0, 0, () => 0, 1 / 60, -150000, 0, 10);
    expect(f.pitch).toBeLessThan(-40 * DEG);
  });
});

describe("bow trim under sail", () => {
  it("planing monohulls run bow-up downwind in a breeze, never digging in", () => {
    for (const y of [SPORT_20, SPRINT_20, SKIFF_18, RACER_40]) {
      for (const kn of [18, 25]) {
        const r = seaTrial(y, kn, 135, 40, 7, { gennaker: true, calm: true });
        expect(r.speedKn, `${y.name} ${kn} kn`).toBeGreaterThan(9);
        expect(r.pitchMean, `${y.name} ${kn} kn`).toBeGreaterThan(0);
        expect(r.pitchMean, `${y.name} ${kn} kn`).toBeLessThan(6);
      }
    }
  }, 120_000);

  it("the catamaran stays about level at full speed", () => {
    for (const kn of [18, 25]) {
      const r = seaTrial(CAT_20, kn, 135, 40, 7, { gennaker: true, calm: true });
      expect(r.speedKn).toBeGreaterThan(15);
      expect(r.pitchMean).toBeGreaterThan(-0.5);
      expect(r.pitchMean).toBeLessThan(4);
    }
  }, 60_000);

  it("displacement keelboats stay about level at hull speed", () => {
    for (const y of [FIRST_25, RACER_30]) {
      const r = seaTrial(y, 18, 135, 40, 7, { gennaker: true, calm: true });
      expect(r.pitchMean, y.name).toBeGreaterThan(-1.5);
      expect(r.pitchMean, y.name).toBeLessThan(3);
    }
  }, 60_000);

  it("in a real sea the Sprint 20 still runs bow-up on average", () => {
    const r = seaTrial(SPRINT_20, 18, 135, 60, 7, { gennaker: true });
    expect(r.capsized).toBe(false);
    expect(r.pitchMean).toBeGreaterThan(0);
  }, 60_000);

  it("boats overpowered under gennaker in a storm can still pitchpole", () => {
    expect(seaTrial(SPORT_20, 60, 140, 90, 7, { gennaker: true }).pitchpoled).toBe(true);
    expect(seaTrial(CAT_20, 50, 140, 90, 7, { gennaker: true }).pitchpoled).toBe(true);
  }, 60_000);
});
