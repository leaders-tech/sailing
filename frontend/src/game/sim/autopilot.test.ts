/*
Unit tests for the heading-hold autopilot: it must hold a course, follow a new target, and not oscillate.
Edit this file when the autopilot tuning changes on purpose.
Copy a test pattern here when you add another steering helper.
*/

import { describe, expect, it } from "vitest";
import { Autopilot } from "./autopilot";
import { apparentWind, createBoatState, idealSheet, stepBoat, type BoatControls } from "./boat";
import { DEG, wrapPi } from "./math";
import { WindField } from "./wind";
import { FIRST_25 } from "./yachts";

function run(startDeg: number, targetDeg: number, seconds: number, windKn = 14) {
  const wind = new WindField(0, windKn, 3);
  const s = createBoatState(0, 0, startDeg * DEG);
  s.u = 2.5;
  const c: BoatControls = { rudder: 0, mainSheet: 0.3, jibSheet: 0.3, throttle: 0, motorOn: false };
  const ap = new Autopilot();
  ap.engage(s.heading);
  ap.target = targetDeg * DEG;
  const dt = 1 / 120;
  const errors: number[] = [];
  for (let t = 0; t < seconds; t += dt) {
    const w = wind.sample(s.x, s.z, t);
    const aw = apparentWind(s, w.fromDir, w.speed);
    c.mainSheet = idealSheet(aw.awF, aw.awR, FIRST_25.main);
    c.jibSheet = idealSheet(aw.awF, aw.awR, FIRST_25.jib);
    c.rudder = ap.steer(s.heading, s.yawRate, Math.hypot(s.u, s.v), c.rudder, dt);
    stepBoat(FIRST_25, s, c, w.fromDir, w.speed, dt);
    errors.push(Math.abs(wrapPi(ap.target - s.heading)) / DEG);
  }
  return { s, errors };
}

describe("autopilot", () => {
  it("holds a close-hauled course in gusty wind", () => {
    const { errors } = run(50, 50, 60);
    const late = errors.slice(-120 * 30);
    expect(Math.max(...late)).toBeLessThan(4);
  });

  it("turns to a new course and settles without big overshoot", () => {
    const { errors } = run(60, 100, 40);
    const after = errors.slice(120 * 15);
    expect(Math.max(...after)).toBeLessThan(3);
    // No wild swings past the target on the way.
    const overshoot = errors.slice(120 * 3, 120 * 15);
    expect(Math.max(...overshoot)).toBeLessThan(25);
  });

  it("nudges the target and wraps around north", () => {
    const ap = new Autopilot();
    ap.engage(355 * DEG);
    ap.nudge(10);
    expect(ap.target / DEG).toBeCloseTo(5, 5);
    ap.nudge(-1);
    expect(ap.target / DEG).toBeCloseTo(4, 5);
  });

  it("never moves the rudder faster than its drive allows", () => {
    const ap = new Autopilot();
    ap.engage(0);
    ap.target = 90 * DEG;
    const r = ap.steer(0, 0, 3, 0, 0.1);
    expect(r).toBeCloseTo(ap.rudderRate * 0.1, 5);
  });
});
