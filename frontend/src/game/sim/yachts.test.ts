/*
Unit tests for the yacht line-up: every yacht must sail sensibly, and they must differ the way
the picker promises (Sport 20 quick downwind, Racer 30 quickest upwind).
Edit this file when you add or retune a yacht. Copy a test here for a new yacht.
*/

import { describe, expect, it } from "vitest";
import { apparentWind, createBoatState, idealSheet, stepBoat, vmgToWind, type BoatControls } from "./boat";
import { DEG, KNOT } from "./math";
import { FIRST_25, RACER_30, SPORT_20, YACHTS, type YachtSpec } from "./yachts";

function sail(spec: YachtSpec, twaDeg: number, gennaker = false, windKn = 12) {
  const s = createBoatState(0, 0, twaDeg * DEG);
  const c: BoatControls = { rudder: 0, mainSheet: 0.3, jibSheet: 0.3, gennakerSheet: 0.5, throttle: 0, motorOn: false, gennakerHoist: gennaker ? 1 : 0, jibHoist: gennaker ? 0 : 1 };
  let maxHeel = 0;
  let speed = 0;
  let vmg = 0;
  let n = 0;
  for (let t = 0; t < 80; t += 1 / 120) {
    const aw = apparentWind(s, 0, windKn * KNOT);
    c.mainSheet = idealSheet(aw.awF, aw.awR, spec.main);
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
  });

  it("Racer 30 is the fastest upwind", () => {
    expect(sail(RACER_30, 45).vmgKn).toBeGreaterThan(sail(FIRST_25, 45).vmgKn);
    expect(sail(RACER_30, 45).vmgKn).toBeGreaterThan(sail(SPORT_20, 45).vmgKn);
  });

  it("Sport 20 under gennaker beats the Cruiser 25 downwind", () => {
    expect(sail(SPORT_20, 140, true).kn).toBeGreaterThan(sail(FIRST_25, 140, true).kn);
  });
});
