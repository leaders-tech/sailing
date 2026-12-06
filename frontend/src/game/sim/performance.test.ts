/*
Regression tests for how fast boats sail, speed up and slow down in real water (resistance.ts):
top speeds per yacht in realistic ranges, heavy boats taking many seconds to get going from rest,
coasting with the sails down, drag that does not depend on the drawn bow-up trim, and the Wave
Rider board pinned to its own unchanged arcade numbers.
Edit this file when resistance.ts or a yacht's numbers change on purpose.
Copy a test here to lock in another speed or acceleration number.
*/

import { describe, expect, it } from "vitest";
import { apparentWind, createBoatState, depowerEase, idealSheet, stepBoat, type BoatControls } from "./boat";
import { createFloatState, Hydrostatics } from "./buoyancy";
import { DEG, KNOT } from "./math";
import { hullResistance, ittcFriction } from "./resistance";
import { seaTrial } from "./seaTrial";
import { waterGrip } from "./seaway";
import { CAT_20, FIRST_25, RACER_30, RACER_40, SKIFF_18, SPORT_20, SPRINT_20, WAVE_RIDER, YACHTS, type YachtSpec } from "./yachts";

/** Start from rest on a beam reach in flat water with auto-trim; then drop every sail and coast. */
function fromRest(spec: YachtSpec, kn: number) {
  const twa = 95 * DEG;
  const s = createBoatState(0, 0, twa);
  const c: BoatControls = { rudder: 0, mainSheet: 0.5, jibSheet: 0.5, throttle: 0, motorOn: false };
  const steer = () => (c.rudder = Math.max(-0.5, Math.min(0.5, -(s.heading - twa) * 2 - s.yawRate * 1.5)));
  const speeds: number[] = [];
  const dt = 1 / 120;
  for (let t = 0; t < 120; t += dt) {
    const aw = apparentWind(s, 0, kn * KNOT);
    c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
    c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
    steer();
    stepBoat(spec, s, c, 0, kn * KNOT, dt);
    speeds.push(Math.hypot(s.u, s.v));
  }
  const top = speeds.slice(-1200).reduce((a, b) => a + b, 0) / 1200;
  const t90 = speeds.findIndex((v) => v >= 0.9 * top) * dt;
  c.mainHoist = 0;
  c.jibHoist = 0;
  const before = Math.hypot(s.u, s.v);
  for (let t = 0; t < 10; t += dt) {
    steer();
    stepBoat(spec, s, c, 0, 0, dt);
  }
  return { topKn: top / KNOT, t90, coast: Math.hypot(s.u, s.v) / before };
}

describe("top speeds in real water", () => {
  const reach = (y: YachtSpec) => seaTrial(y, 18, 100, 60, 7, { calm: true }).speedKn;
  const broad = (y: YachtSpec) => seaTrial(y, 25, 135, 60, 7, { gennaker: true, calm: true }).speedKn;

  it("displacement keelboats stay near hull speed, even pressed in 25 knots", () => {
    expect(reach(FIRST_25)).toBeGreaterThan(6.2);
    expect(reach(FIRST_25)).toBeLessThan(7);
    expect(broad(FIRST_25)).toBeLessThan(7.6);
    expect(reach(RACER_30)).toBeGreaterThan(7);
    expect(reach(RACER_30)).toBeLessThan(8);
    expect(broad(RACER_30)).toBeLessThan(8.7);
    expect(reach(RACER_40)).toBeGreaterThan(8.6);
    expect(reach(RACER_40)).toBeLessThan(10.2);
  }, 120_000);

  it("planing boats and the cat reach realistic downwind speeds in 25 knots", () => {
    const bounds: [YachtSpec, number, number][] = [
      [SPORT_20, 14, 19.5],
      [SPRINT_20, 16, 22],
      [SKIFF_18, 16, 21],
      [CAT_20, 19, 24],
    ];
    for (const [y, lo, hi] of bounds) {
      const kn = broad(y);
      expect(kn, y.name).toBeGreaterThan(lo);
      expect(kn, y.name).toBeLessThan(hi);
    }
  }, 120_000);
});

describe("speeding up and slowing down", () => {
  it("heavy keelboats take many seconds to get going from rest in a moderate breeze", () => {
    const cruiser = fromRest(FIRST_25, 10);
    const racer30 = fromRest(RACER_30, 10);
    const racer40 = fromRest(RACER_40, 10);
    for (const r of [cruiser, racer30, racer40]) expect(r.t90).toBeGreaterThan(12);
    expect(racer40.t90).toBeGreaterThan(cruiser.t90);
    // Light boats get going much quicker.
    expect(fromRest(SKIFF_18, 10).t90).toBeLessThan(cruiser.t90 * 0.6);
  }, 60_000);

  it("with the sails down a heavy boat coasts on, a light boat stops sooner", () => {
    const cruiser = fromRest(FIRST_25, 10).coast;
    const racer40 = fromRest(RACER_40, 10).coast;
    const skiff = fromRest(SKIFF_18, 10).coast;
    const cat = fromRest(CAT_20, 10).coast;
    expect(cruiser).toBeGreaterThan(0.5);
    expect(cruiser).toBeLessThan(0.7);
    expect(racer40).toBeGreaterThan(cruiser);
    expect(skiff).toBeLessThan(cruiser);
    expect(cat).toBeLessThan(skiff);
  }, 60_000);
});

describe("resistance model", () => {
  it("uses the ITTC-57 friction line", () => {
    // Re = 1e7: 0.075 / (7 - 2)² = 0.003, plus the 0.0004 roughness allowance.
    expect(ittcFriction(1e7 * 1.19e-6, 1)).toBeCloseTo(0.0034, 5);
    expect(ittcFriction(10, 10)).toBeLessThan(ittcFriction(1, 10));
  });

  it("grows steeply past hull speed for a displacement hull", () => {
    const hull = 0.4 * Math.sqrt(9.81 * FIRST_25.lwl);
    const at = (k: number) => hullResistance(FIRST_25, hull * k, 0);
    expect(at(1.15) / at(1)).toBeGreaterThan(3);
    expect(at(0.5) / at(1)).toBeLessThan(0.2);
    // Heeled hulls drag more.
    expect(hullResistance(FIRST_25, hull, 25 * DEG)).toBeGreaterThan(at(1));
  });

  it("the drawn bow-up trim does not lift any hull out of the water, so drag is unchanged", () => {
    for (const y of YACHTS) {
      const hydro = new Hydrostatics(y);
      const still = createFloatState();
      const moving = createFloatState();
      const fast = 0.9 * Math.sqrt(9.81 * y.lwl);
      for (let t = 0; t < 8; t += 1 / 60) {
        hydro.step(still, 0, 0, 0, 0, () => 0, 1 / 60, 0, 0, 0);
        hydro.step(moving, 0, 0, 0, 0, () => 0, 1 / 60, 0, 0, fast);
      }
      expect(moving.pitch, y.name).toBeGreaterThan(still.pitch);
      expect(waterGrip(moving.wet), y.name).toBe(1);
      expect(waterGrip(still.wet), y.name).toBe(1);
    }
  });
});

describe("Wave Rider keeps its arcade numbers", () => {
  it("sails exactly as before the real-water resistance", () => {
    const r = fromRest(WAVE_RIDER, 10);
    expect(r.topKn).toBeCloseTo(15.69, 1);
    expect(r.t90).toBeCloseTo(12.1, 0);
    expect(r.coast).toBeCloseTo(0.282, 2);
    expect(seaTrial(WAVE_RIDER, 18, 100, 60, 7, { calm: true }).speedKn).toBeCloseTo(19.24, 1);
    expect(seaTrial(WAVE_RIDER, 20, 100, 60).speedKn).toBeCloseTo(19.58, 1);
    expect(seaTrial(WAVE_RIDER, 30, 100, 60).speedKn).toBeCloseTo(22.94, 1);
  }, 60_000);
});
