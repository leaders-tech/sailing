/*
Unit tests for hull buoyancy: the boat must float on its waterline, rise when heeled instead of
sinking, and follow the slope of the water in pitch and roll.
Edit this file when the buoyancy model or hull shape changes on purpose.
Copy a test pattern here when you add another hull or a new float motion.
*/

import { describe, expect, it } from "vitest";
import { createFloatState, Hydrostatics, type FloatState } from "./buoyancy";
import { hullShape } from "./hull";
import { DEG } from "./math";
import { FIRST_25 } from "./yachts";

function settle(hydro: Hydrostatics, heel: number, water: (x: number, z: number) => number, seconds = 12, heading = 0): FloatState {
  const s = createFloatState();
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) hydro.step(s, heel, 0, 0, heading, water, dt);
  return s;
}

describe("hydrostatics", () => {
  const hydro = new Hydrostatics(FIRST_25);
  const flat = () => 0;

  it("floats level on the design waterline in calm water", () => {
    const s = settle(hydro, 0, flat);
    expect(Math.abs(s.heave)).toBeLessThan(0.01);
    expect(Math.abs(s.pitch)).toBeLessThan(0.3 * DEG);
    expect(Math.abs(s.roll)).toBeLessThan(0.1 * DEG);
  });

  it("supports the boat's weight with the displaced water", () => {
    const s = settle(hydro, 0, flat);
    const r = hydro.evaluate(s, 0, new Float64Array(hydro.columns.length));
    expect(r.force).toBeCloseTo(FIRST_25.mass * 9.81, -2);
  });

  it("rises with a raised sea level", () => {
    const s = settle(hydro, 0, () => 0.6);
    expect(s.heave).toBeCloseTo(0.6, 1);
  });

  it("does not sink when heeled: the lee deck edge stays dry at 25 degrees", () => {
    const heel = 25 * DEG;
    const s = settle(hydro, heel, flat);
    expect(s.heave).toBeGreaterThan(-0.05);
    const shape = hullShape(FIRST_25);
    const sMid = 0.55;
    const b = shape.halfBeam(sMid);
    const deck = shape.sheer(sMid);
    const leeEdgeY = b * Math.sin(-heel) + deck * Math.cos(heel) + s.heave;
    expect(leeEdgeY).toBeGreaterThan(0);
  });

  it("only puts the deck edge in the water at extreme heel", () => {
    const heel = 55 * DEG;
    const s = settle(hydro, heel, flat);
    const shape = hullShape(FIRST_25);
    const b = shape.halfBeam(0.55);
    const leeEdgeY = b * Math.sin(-heel) + shape.sheer(0.55) * Math.cos(heel) + s.heave;
    expect(leeEdgeY).toBeLessThan(0.05);
  });

  it("pitches bow up when the water is higher under the bow", () => {
    // Heading 0: the bow points to -z, so water rising toward -z lifts the bow.
    const s = settle(hydro, 0, (_x, z) => -0.04 * z);
    expect(s.pitch).toBeGreaterThan(1 * DEG);
  });

  it("rolls starboard side up when the water is higher on starboard", () => {
    // Heading 0: starboard is +x.
    const s = settle(hydro, 0, (x) => 0.12 * x);
    expect(s.roll).toBeLessThan(-0.5 * DEG);
  });

  it("is not pushed off the physics heel in calm water", () => {
    const s = settle(hydro, 20 * DEG, flat);
    expect(Math.abs(s.roll)).toBeLessThan(0.1 * DEG);
  });

  it("damps out motion after a drop", () => {
    const s = createFloatState();
    s.heave = 0.5;
    s.pitch = 5 * DEG;
    for (let t = 0; t < 10; t += 1 / 60) hydro.step(s, 0, 0, 0, 0, flat, 1 / 60);
    expect(Math.abs(s.heave)).toBeLessThan(0.02);
    expect(Math.abs(s.heaveVel)).toBeLessThan(0.02);
    expect(Math.abs(s.pitch)).toBeLessThan(0.3 * DEG);
  });
});
