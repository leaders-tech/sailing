/*
Unit tests for the boat in a seaway: waves turning the boat (stronger downwind and in a storm),
a hull in the air keeping its speed with no water grip, the hull-speed wall of displacement boats,
and the slam of landing after a jump.
Edit this file when seaway.ts or the water forces in boat.ts change on purpose.
Copy a test here when you add another sea effect.
*/

import { describe, expect, it } from "vitest";
import { apparentWind, createBoatState, depowerEase, hullSpeed, idealSheet, stepBoat, waveDragShare, type BoatControls } from "./boat";
import { DEG, KNOT } from "./math";
import { slamSpeedFactor, waterGrip, waveLoads } from "./seaway";
import { seaStateForWind, WaveSet } from "./waves";
import { CAT_20, FIRST_25, RACER_30, type YachtSpec } from "./yachts";

/** Largest wave turning moment over two minutes of sea at one heading. */
function maxWaveYaw(windKn: number, headingDeg: number) {
  const waves = new WaveSet(0, seaStateForWind(windKn * KNOT), 7);
  let max = 0;
  for (let t = 0; t < 120; t += 0.25) {
    // Waves run toward PI (south) for a north wind.
    const l = waveLoads(FIRST_25, 0, 0, headingDeg * DEG, Math.PI, (x, z) => waves.heightAt(x, z, t));
    max = Math.max(max, Math.abs(l.yaw));
  }
  return max;
}

function controls(): BoatControls {
  return { rudder: 0, mainSheet: 0.4, jibSheet: 0.4, throttle: 0, motorOn: false };
}

/** Top speed reached on a reach in `windKn` with auto-trim. */
function topSpeed(spec: YachtSpec, windKn: number) {
  const s = createBoatState(0, 0, 110 * DEG);
  const c = controls();
  let top = 0;
  for (let t = 0; t < 60; t += 1 / 120) {
    const aw = apparentWind(s, 0, windKn * KNOT);
    c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
    c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
    c.rudder = Math.max(-0.5, Math.min(0.5, -(s.heading - 110 * DEG) * 2 - s.yawRate * 1.5));
    stepBoat(spec, s, c, 0, windKn * KNOT, 1 / 120);
    if (t > 30) top = Math.max(top, s.u);
  }
  return top;
}

describe("waves push the boat around", () => {
  it("turns the boat much harder in a storm than in a breeze", () => {
    expect(maxWaveYaw(45, 160)).toBeGreaterThan(maxWaveYaw(12, 160) * 2.5);
  });

  it("turns the boat harder running with the sea than beating into it", () => {
    expect(maxWaveYaw(30, 170)).toBeGreaterThan(maxWaveYaw(30, 40) * 1.5);
  });

  it("gives no load on flat water", () => {
    const l = waveLoads(FIRST_25, 3, 4, 1, Math.PI, () => 0);
    expect(Math.abs(l.surge) + Math.abs(l.sway) + Math.abs(l.yaw)).toBe(0);
  });

  it("surfs: water higher under the stern pushes the boat forward", () => {
    // Heading north (-z): the stern is at +z, where the water is higher.
    const l = waveLoads(FIRST_25, 0, 0, 0, Math.PI, (_x, z) => z * 0.1);
    expect(l.surge).toBeGreaterThan(0);
  });

  it("a wave moment turns the boat off its course with the helm centred", () => {
    const s = createBoatState(0, 0, 0);
    s.u = 3;
    for (let t = 0; t < 3; t += 1 / 120) stepBoat(FIRST_25, s, controls(), Math.PI, 0.1, 1 / 120, { waveYaw: 6000 });
    expect(s.heading).toBeGreaterThan(5 * DEG);
  });
});

describe("airborne hull", () => {
  it("keeps its speed in the air but slows down in the water", () => {
    const air = createBoatState(0, 0, 0);
    const water = createBoatState(0, 0, 0);
    air.u = water.u = 6;
    for (let t = 0; t < 0.6; t += 1 / 120) {
      stepBoat(FIRST_25, air, controls(), 0, 0.01, 1 / 120, { wet: 0 });
      stepBoat(FIRST_25, water, controls(), 0, 0.01, 1 / 120, { wet: 1 });
    }
    expect(air.u).toBeGreaterThan(5.9);
    expect(water.u).toBeLessThan(air.u - 0.3);
  });

  it("the rudder does not steer while the boat flies", () => {
    const air = createBoatState(0, 0, 0);
    air.u = 6;
    const c = controls();
    c.rudder = 30 * DEG;
    for (let t = 0; t < 0.5; t += 1 / 120) stepBoat(FIRST_25, air, c, 0, 0.01, 1 / 120, { wet: 0 });
    expect(Math.abs(air.heading)).toBeLessThan(0.2 * DEG);
  });

  it("water grip stays full while floating and fades out as the hull leaves the water", () => {
    expect(waterGrip(1)).toBe(1);
    expect(waterGrip(0.5)).toBe(1);
    expect(waterGrip(0)).toBe(0);
    expect(waterGrip(0.15)).toBeGreaterThan(0);
    expect(waterGrip(0.15)).toBeLessThan(1);
  });

  it("a hard landing costs more speed than a soft one", () => {
    expect(slamSpeedFactor(0.3)).toBe(1);
    expect(slamSpeedFactor(5)).toBeLessThan(slamSpeedFactor(2));
    expect(slamSpeedFactor(5)).toBeGreaterThan(0.3);
  });
});

describe("hull speed", () => {
  it("displacement wave drag climbs like a wall past hull speed", () => {
    expect(waveDragShare(FIRST_25, 0.55)).toBeGreaterThan(waveDragShare(FIRST_25, 0.4) * 10);
    // A planing or catamaran hull gets a soft cap instead.
    expect(waveDragShare(CAT_20, 0.9)).toBeLessThan(CAT_20.waveDragCap!);
  });

  it("a displacement boat stays near hull speed even in a gale", () => {
    for (const spec of [FIRST_25, RACER_30]) {
      expect(topSpeed(spec, 40), spec.name).toBeLessThan(hullSpeed(spec) * 1.35);
    }
  });

  it("a catamaran can sail far past its displacement hull speed", () => {
    expect(topSpeed(CAT_20, 20)).toBeGreaterThan(hullSpeed(CAT_20) * 2);
  });
});
