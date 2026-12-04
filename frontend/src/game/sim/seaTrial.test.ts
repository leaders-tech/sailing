/*
Unit tests for how boats move in a seaway: realistic, size-scaled rolling and pitching. A big,
heavy yacht must ride steadier and move more slowly than a small light one, and no boat may rock
wildly or capsize in normal sailing (a fresh breeze with its real sea).
Edit this file when buoyancy.ts, seaway.ts, the heel physics in boat.ts, or the wave model change on purpose.
Copy a test here to check another motion in waves.
*/

import { describe, expect, it } from "vitest";
import { rollGyradius } from "./hull";
import { seaTrial, type SeaTrialResult } from "./seaTrial";
import { RACER_40, SKIFF_18, YACHTS } from "./yachts";

/** Natural roll period in calm water, s (with 15% added inertia from the water). */
function rollPeriod(spec: (typeof YACHTS)[number]) {
  return (2 * Math.PI * rollGyradius(spec) * Math.sqrt(1.15)) / Math.sqrt(9.81 * spec.gm);
}

describe("motion in a seaway", () => {
  const upwind = new Map<string, SeaTrialResult>();
  const reach = new Map<string, SeaTrialResult>();
  for (const y of YACHTS) {
    upwind.set(y.id, seaTrial(y, 20, 45, 60));
    reach.set(y.id, seaTrial(y, 20, 95, 60));
  }

  it("no yacht rocks wildly or capsizes in 20 knots and its 2 m sea", () => {
    for (const y of YACHTS) {
      for (const r of [upwind.get(y.id)!, reach.get(y.id)!]) {
        expect(r.capsized, y.name).toBe(false);
        expect(r.rollStd, y.name).toBeLessThan(6);
        expect(r.rollMax, y.name).toBeLessThan(16);
        expect(r.pitchMax, y.name).toBeLessThan(16);
      }
    }
  });

  it("the big Racer 40 rides steady: a few degrees of roll and pitch", () => {
    for (const r of [upwind.get(RACER_40.id)!, reach.get(RACER_40.id)!]) {
      expect(r.rollMax).toBeLessThan(10);
      expect(r.pitchMax).toBeLessThan(10);
      expect(r.pitchStd).toBeLessThan(3);
    }
  });

  it("a big yacht moves more slowly than a small light skiff", () => {
    const big = upwind.get(RACER_40.id)!;
    const small = upwind.get(SKIFF_18.id)!;
    expect(big.pitchRateStd).toBeLessThan(small.pitchRateStd * 0.75);
    expect(big.rollRateStd).toBeLessThan(small.rollRateStd * 0.85);
  });

  it("natural roll periods grow with size, like real yachts with their tall rigs", () => {
    expect(rollPeriod(RACER_40)).toBeGreaterThan(3.5);
    expect(rollPeriod(SKIFF_18)).toBeLessThan(2.6);
    expect(rollPeriod(RACER_40)).toBeGreaterThan(rollPeriod(SKIFF_18) * 1.4);
  });
}, 180_000);
