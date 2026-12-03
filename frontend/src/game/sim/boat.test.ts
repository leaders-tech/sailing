/*
Unit tests for the yacht physics: the boat must sail like a real boat on every point of sail.
Edit this file when boat physics or yacht tuning changes on purpose.
Copy a test pattern here when you add another yacht or physics feature.
*/

import { describe, expect, it } from "vitest";
import { apparentWind, computeSailForces, createBoatState, idealSheet, stepBoat, vmgToWind, type BoatControls } from "./boat";
import { DEG, KNOT } from "./math";
import { FIRST_25 } from "./yachts";

interface SailSetup {
  mainHoist?: number;
  jibHoist?: number;
  gennakerHoist?: number;
}

function sailSteady(twaDeg: number, windKnots = 12, seconds = 90, autoTrim = true, setup: SailSetup = {}) {
  const s = createBoatState(0, 0, twaDeg * DEG); // wind from north, heading = TWA
  const c: BoatControls = { rudder: 0, mainSheet: 0.3, jibSheet: 0.3, throttle: 0, motorOn: false, gennakerSheet: 0.5, ...setup };
  const windSpeed = windKnots * KNOT;
  const dt = 1 / 120;
  let heelSum = 0;
  let maxHeel = 0;
  let samples = 0;
  for (let t = 0; t < seconds; t += dt) {
    if (autoTrim) {
      const aw = apparentWind(s, 0, windSpeed);
      c.mainSheet = idealSheet(aw.awF, aw.awR, FIRST_25.main);
      c.jibSheet = idealSheet(aw.awF, aw.awR, FIRST_25.jib);
      c.gennakerSheet = idealSheet(aw.awF, aw.awR, FIRST_25.gennaker);
    }
    // A simple helmsman that holds the heading.
    const err = s.heading - twaDeg * DEG;
    c.rudder = Math.max(-0.5, Math.min(0.5, -err * 2 - s.yawRate * 1.5));
    stepBoat(FIRST_25, s, c, 0, windSpeed, dt);
    maxHeel = Math.max(maxHeel, Math.abs(s.heel));
    if (t > seconds - 20) {
      heelSum += s.heel;
      samples++;
    }
  }
  return { state: s, speedKn: s.u / KNOT, heelDeg: heelSum / samples / DEG, maxHeelDeg: maxHeel / DEG, vmgKn: vmgToWind(s, 0) / KNOT };
}

describe("yacht physics", () => {
  it("cannot sail straight into the wind", () => {
    const { speedKn } = sailSteady(0, 12, 60);
    expect(speedKn).toBeLessThan(0.5);
  });

  it("sails upwind at a realistic speed and makes progress to windward", () => {
    const { speedKn, vmgKn, heelDeg } = sailSteady(45);
    expect(speedKn).toBeGreaterThan(4);
    expect(speedKn).toBeLessThan(7);
    expect(vmgKn).toBeGreaterThan(2.5);
    expect(Math.abs(heelDeg)).toBeGreaterThan(5);
    expect(Math.abs(heelDeg)).toBeLessThan(35);
  });

  it("is fastest on a reach and stays near hull speed", () => {
    const reach = sailSteady(100).speedKn;
    const beat = sailSteady(45).speedKn;
    const run = sailSteady(175).speedKn;
    expect(reach).toBeGreaterThan(beat);
    expect(reach).toBeGreaterThan(run);
    expect(reach).toBeLessThan(8.5);
    expect(run).toBeGreaterThan(3);
  });

  it("heels to leeward on each tack", () => {
    // Wind from north. Heading 50° puts the wind on the port bow (port tack): heel to starboard.
    const portTack = sailSteady(50).heelDeg;
    const starboardTack = sailSteady(-50).heelDeg;
    expect(portTack).toBeGreaterThan(0);
    expect(starboardTack).toBeLessThan(0);
  });

  it("slows down when the sails are let out to flap", () => {
    const trimmed = sailSteady(60, 12, 60).speedKn;
    const s = createBoatState(0, 0, 60 * DEG);
    const c: BoatControls = { rudder: 0, mainSheet: 1, jibSheet: 1, throttle: 0, motorOn: false };
    for (let t = 0; t < 60; t += 1 / 120) {
      c.rudder = Math.max(-0.5, Math.min(0.5, -(s.heading - 60 * DEG) * 2 - s.yawRate * 1.5));
      stepBoat(FIRST_25, s, c, 0, 12 * KNOT, 1 / 120);
    }
    expect(s.u / KNOT).toBeLessThan(trimmed * 0.5);
  });

  it("turns to starboard with positive rudder", () => {
    const s = createBoatState(0, 0, 90 * DEG);
    const c: BoatControls = { rudder: 0.4, mainSheet: 0.5, jibSheet: 0.5, throttle: 0, motorOn: false };
    s.u = 3;
    for (let t = 0; t < 3; t += 1 / 120) stepBoat(FIRST_25, s, c, 0, 12 * KNOT, 1 / 120);
    expect(s.heading).toBeGreaterThan(100 * DEG);
  });

  it("moves under motor with no wind", () => {
    const s = createBoatState();
    const c: BoatControls = { rudder: 0, mainSheet: 1, jibSheet: 1, throttle: 1, motorOn: true };
    for (let t = 0; t < 60; t += 1 / 120) stepBoat(FIRST_25, s, c, 0, 0, 1 / 120);
    expect(s.u / KNOT).toBeGreaterThan(4.5);
    expect(s.u / KNOT).toBeLessThan(7.5);
  });

  it("turns steadily under motor instead of spinning, ahead and astern", () => {
    for (const throttle of [1, 0.3, -1]) {
      const s = createBoatState();
      const c: BoatControls = { rudder: 0.6, mainSheet: 1, jibSheet: 1, throttle, motorOn: true, mainHoist: 0, jibHoist: 0 };
      let maxYawRate = 0;
      for (let t = 0; t < 30; t += 1 / 120) {
        stepBoat(FIRST_25, s, c, 0, 6, 1 / 120);
        maxYawRate = Math.max(maxYawRate, Math.abs(s.yawRate));
      }
      // A 25-footer turns in about one or two boat lengths, never faster than ~25°/s.
      expect(maxYawRate / DEG).toBeLessThan(25);
      expect(maxYawRate / DEG).toBeGreaterThan(5);
    }
  });

  it("tacks through the wind in a few seconds with the helm hard over", () => {
    const s = createBoatState(0, 0, 42 * DEG);
    s.u = 2.4;
    const c: BoatControls = { rudder: -0.49, mainSheet: 0.2, jibSheet: 0.2, throttle: 0, motorOn: false };
    let t = 0;
    for (; t < 15 && s.heading > -35 * DEG; t += 1 / 120) {
      const aw = apparentWind(s, 0, 12 * KNOT);
      c.mainSheet = idealSheet(aw.awF, aw.awR, FIRST_25.main);
      c.jibSheet = idealSheet(aw.awF, aw.awR, FIRST_25.jib);
      stepBoat(FIRST_25, s, c, 0, 12 * KNOT, 1 / 120);
    }
    expect(s.heading).toBeLessThan(-35 * DEG); // came through onto the other tack
    expect(t).toBeLessThan(9);
    expect(s.u).toBeGreaterThan(0.8); // and still moving
  });

  it("does not spin going astern with the rudder centred", () => {
    const s = createBoatState(0, 0, 0.3);
    const c: BoatControls = { rudder: 0, mainSheet: 1, jibSheet: 1, throttle: -1, motorOn: true, mainHoist: 0, jibHoist: 0 };
    for (let t = 0; t < 30; t += 1 / 120) stepBoat(FIRST_25, s, c, 0, 6, 1 / 120);
    expect(Math.abs(s.yawRate) / DEG).toBeLessThan(3);
    expect(s.u / KNOT).toBeGreaterThan(-6.5);
  });

  it("a gennaker makes the boat faster on a broad reach", () => {
    const plain = sailSteady(135, 12).speedKn;
    const genn = sailSteady(135, 12, 90, true, { gennakerHoist: 1, jibHoist: 0 }).speedKn;
    expect(genn).toBeGreaterThan(plain * 1.08);
  });

  it("a gennaker helps on a beam reach too", () => {
    const plain = sailSteady(100, 10).speedKn;
    const genn = sailSteady(100, 10, 90, true, { gennakerHoist: 1, jibHoist: 0 }).speedKn;
    expect(genn).toBeGreaterThan(plain);
  });

  it("a gennaker hurts close-hauled: it flogs and drags", () => {
    const plain = sailSteady(45, 12);
    const genn = sailSteady(45, 12, 90, true, { gennakerHoist: 1 });
    expect(genn.vmgKn).toBeLessThan(plain.vmgKn * 0.9);
    const r = computeSailForces(FIRST_25, plain.state, { rudder: 0, mainSheet: 0.2, jibSheet: 0.2, throttle: 0, motorOn: false, gennakerHoist: 1, gennakerSheet: 0 }, 0, 12 * KNOT);
    expect(r.gennaker.driveForce).toBeLessThan(0);
  });

  it("a lowered main and furled jib give no drive", () => {
    const { speedKn } = sailSteady(90, 12, 60, true, { mainHoist: 0, jibHoist: 0 });
    expect(speedKn).toBeLessThan(1.6);
  });

  it("reefing the main and furling the jib cut heel in strong wind", () => {
    const full = sailSteady(60, 24, 60);
    const reefed = sailSteady(60, 24, 60, true, { mainHoist: 0.55, jibHoist: 0.5 });
    expect(Math.abs(reefed.heelDeg)).toBeLessThan(Math.abs(full.heelDeg) - 3);
  });

  it("stays numerically stable in a 55 knot storm with full sail", () => {
    for (const twa of [50, 90, 150]) {
      const r = sailSteady(twa, 55, 60);
      expect(Number.isFinite(r.speedKn)).toBe(true);
      expect(r.maxHeelDeg).toBeLessThanOrEqual(100);
      expect(Math.abs(r.speedKn)).toBeLessThan(20);
    }
  });

  it("is overpowered in a gale with full sail but manageable when reefed", () => {
    const full = sailSteady(70, 40, 60);
    const reefed = sailSteady(70, 40, 60, true, { mainHoist: 0.45, jibHoist: 0 });
    expect(full.maxHeelDeg).toBeGreaterThan(40);
    expect(reefed.maxHeelDeg).toBeLessThan(full.maxHeelDeg - 10);
  });

  it("loses rudder grip when heeled far over (broaching)", () => {
    const upright = createBoatState(0, 0, 90 * DEG);
    const heeled = createBoatState(0, 0, 90 * DEG);
    heeled.heel = 50 * DEG;
    const c: BoatControls = { rudder: 0.4, mainSheet: 1, jibSheet: 1, throttle: 0, motorOn: false, mainHoist: 0, jibHoist: 0 };
    for (const s of [upright, heeled]) {
      s.u = 4;
      for (let t = 0; t < 1; t += 1 / 120) {
        s.heel = s === heeled ? 50 * DEG : 0;
        stepBoat(FIRST_25, s, c, 0, 0, 1 / 120);
      }
    }
    expect(heeled.heading - 90 * DEG).toBeLessThan((upright.heading - 90 * DEG) * 0.5);
  });
});
