/*
Unit tests for capsizing and righting: a catamaran pressed too hard goes over and stays over,
a pitchpole counts as a capsize, and holding the righting key brings the boat back up.
Edit this file when capsize.ts or the capsize rules in boat.ts change on purpose.
Copy a test here for another "hold a key" action.
*/

import { describe, expect, it } from "vitest";
import { capsizeHeel, createBoatState, rightingArm, stepBoat, type BoatControls } from "./boat";
import { createFloatState, Hydrostatics } from "./buoyancy";
import { isPitchpole, RIGHTING_SECONDS, RightingCrew } from "./capsize";
import { DEG, KNOT } from "./math";
import { CAT_20, FIRST_25 } from "./yachts";

const sheeted: BoatControls = { rudder: 0, mainSheet: 0.1, jibSheet: 0.1, throttle: 0, motorOn: false };

describe("capsize", () => {
  it("a catamaran's righting arm turns negative once it heels far enough", () => {
    expect(rightingArm(CAT_20, 20 * DEG)).toBeGreaterThan(0);
    expect(rightingArm(CAT_20, 80 * DEG)).toBeLessThan(0);
    // A keelboat stays stable far past that.
    expect(rightingArm(FIRST_25, 80 * DEG)).toBeGreaterThan(0);
  });

  it("a catamaran sheeted in hard on a reach in a gale goes over", () => {
    const s = createBoatState(0, 0, 100 * DEG);
    s.u = 5;
    for (let t = 0; t < 30 && !s.capsized; t += 1 / 120) stepBoat(CAT_20, s, sheeted, 0, 30 * KNOT, 1 / 120);
    expect(s.capsized).toBe(true);
  });

  it("a capsized boat has no drive, lies on its side and stops", () => {
    const s = createBoatState(0, 0, 100 * DEG);
    s.capsized = true;
    s.heel = capsizeHeel(CAT_20) + 0.05;
    s.u = 6;
    let f = stepBoat(CAT_20, s, sheeted, 0, 20 * KNOT, 1 / 120);
    for (let t = 0; t < 10; t += 1 / 120) f = stepBoat(CAT_20, s, sheeted, 0, 20 * KNOT, 1 / 120);
    expect(f.forward).toBe(0);
    expect(s.u).toBeLessThan(0.1);
    expect(Math.abs(s.heel / DEG - 90)).toBeLessThan(5);
    expect(s.capsized).toBe(true);
  });

  it("a steep bow-down pitch is a pitchpole", () => {
    expect(isPitchpole(-20 * DEG)).toBe(false);
    expect(isPitchpole(-70 * DEG)).toBe(true);
  });

  it("the hull can pitch far bow-down when pushed hard", () => {
    const hydro = new Hydrostatics(CAT_20);
    const f = createFloatState();
    // A huge bow-down push from the rig, like a catamaran stuffing its bows into a wave.
    for (let i = 0; i < 120; i++) hydro.step(f, 0, 0, 0, 0, () => 0, 1 / 60, -60000);
    expect(f.pitch).toBeLessThan(-40 * DEG);
  });
});

describe("righting the boat", () => {
  it("comes back up after holding the key for the full time", () => {
    const s = createBoatState(0, 0, 0);
    s.capsized = true;
    s.heel = 90 * DEG;
    const crew = new RightingCrew();
    let done = false;
    let t = 0;
    for (; t < 10 && !done; t += 1 / 60) done = crew.update(s, true, 1 / 60);
    expect(done).toBe(true);
    expect(t).toBeGreaterThan(RIGHTING_SECONDS - 0.1);
    expect(s.capsized).toBe(false);
    expect(s.heel).toBe(0);
  });

  it("letting go early does not right it", () => {
    const s = createBoatState(0, 0, 0);
    s.capsized = true;
    const crew = new RightingCrew();
    for (let t = 0; t < RIGHTING_SECONDS * 0.6; t += 1 / 60) crew.update(s, true, 1 / 60);
    for (let t = 0; t < 1; t += 1 / 60) crew.update(s, false, 1 / 60);
    expect(s.capsized).toBe(true);
    expect(crew.progress).toBeLessThan(0.5);
  });

  it("counts real seconds, so a slow computer with long frames rights just as fast", () => {
    // The game passes real frame time here (not the capped game step): 1 fps still takes 3 s.
    const s = createBoatState(0, 0, 0);
    s.capsized = true;
    const crew = new RightingCrew();
    let frames = 0;
    while (s.capsized && frames < 10) {
      crew.update(s, true, 1);
      frames++;
    }
    expect(frames).toBe(RIGHTING_SECONDS);
  });

  it("does nothing to an upright boat", () => {
    const s = createBoatState(0, 0, 0);
    s.u = 3;
    const crew = new RightingCrew();
    expect(crew.update(s, true, 5)).toBe(false);
    expect(s.u).toBe(3);
  });
});
