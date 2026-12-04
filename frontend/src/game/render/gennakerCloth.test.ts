/*
Unit tests for the gennaker cloth: a trimmed gennaker must hold a steady, full shape, and it must
still flap when it really luffs (sheet eased far out). Runs the real boat physics and auto-trim
headless, like the game does, and measures how much the cloth moves.
Edit this file when the cloth or the auto-trim changes. Copy it for another cloth (a flag).
*/

import { describe, expect, it } from "vitest";
import { GennakerCloth } from "./gennakerCloth";
import { gennakerGeometry } from "./yachtModel";
import { apparentWind, createBoatState, idealSheet, stepBoat, type BoatControls, type SailForces } from "../sim/boat";
import { approach, clamp, DEG } from "../sim/math";
import { WindField } from "../sim/wind";
import { CAT_20, FIRST_25, type YachtSpec } from "../sim/yachts";

/**
 * Sail at a true wind angle with the gennaker up and return the cloth's RMS wobble in metres:
 * how far, on average, each cloth point strays from its mean position over the last seconds.
 */
function clothWobble(twaDeg: number, windKn: number, gustiness: number, fixedSheet?: number) {
  const spec = FIRST_25;
  const cloth = new GennakerCloth(gennakerGeometry(spec));
  const wind = new WindField(0, windKn, 7);
  wind.gustiness = gustiness;
  const boat = createBoatState(0, 0, twaDeg * DEG);
  const c: BoatControls = { rudder: 0, mainSheet: 0.5, jibSheet: 0.5, throttle: 0, motorOn: false, mainHoist: 1, jibHoist: 1, gennakerHoist: 1, gennakerSheet: 0.5 };
  const dt = 1 / 60;
  const settle = 14;
  let deploy = 0;
  const measure = 3;
  const p = cloth.particles;
  const frames: Float32Array[] = [];
  let forces: SailForces | null = null;
  for (let t = 0; t < settle + measure; t += dt) {
    const w = wind.sample(boat.x, boat.z, t);
    const aw = apparentWind(boat, w.fromDir, w.speed);
    // The same auto-trim as Game.applyAutoTrim.
    c.mainSheet = approach(c.mainSheet, idealSheet(aw.awF, aw.awR, spec.main), 0.6 * dt);
    c.jibSheet = approach(c.jibSheet, idealSheet(aw.awF, aw.awR, spec.jib), 0.6 * dt);
    c.gennakerSheet = fixedSheet ?? approach(c.gennakerSheet ?? 0.5, idealSheet(aw.awF, aw.awR, spec.gennaker), 0.6 * dt);
    for (let k = 0; k < 2; k++) {
      c.rudder = clamp(-((boat.heading - twaDeg * DEG) * 2 + boat.yawRate * 1.5), -0.5, 0.5);
      forces = stepBoat(spec, boat, c, w.fromDir, w.speed, dt / 2);
    }
    const f = forces as SailForces;
    // The crew sets the sail over five seconds, like Game.moveSails.
    deploy = approach(deploy, 1, 0.2 * dt);
    cloth.update({ deploy, sheet: c.gennakerSheet, awa: f.apparent.angle, aws: f.apparent.speed, state: f.gennaker.state, angle: f.gennaker.angle, time: t, dt });
    if (t > settle) frames.push(p.slice());
  }
  cloth.dispose();
  const mean = new Float64Array(p.length);
  for (const fr of frames) for (let i = 0; i < p.length; i++) mean[i] += fr[i] / frames.length;
  let sum = 0;
  for (const fr of frames) {
    for (let i = 0; i < p.length; i += 3) sum += (fr[i] - mean[i]) ** 2 + (fr[i + 1] - mean[i + 1]) ** 2 + (fr[i + 2] - mean[i + 2]) ** 2;
  }
  return Math.sqrt(sum / (frames.length * (p.length / 3)));
}

/**
 * Sail a deep reach, gybe, gybe back (or flog the sail with the sheet let go), then sail on and
 * return the largest number of cloth patches folded through themselves in the last seconds.
 */
function foldsAfter(spec: YachtSpec, twaDeg: number, windKn: number, plan: "gybe" | "luff") {
  const cloth = new GennakerCloth(gennakerGeometry(spec));
  const wind = new WindField(0, windKn, 7);
  wind.gustiness = 0.7;
  const boat = createBoatState(0, 0, twaDeg * DEG);
  const c: BoatControls = { rudder: 0, mainSheet: 0.5, jibSheet: 0.5, throttle: 0, motorOn: false, mainHoist: 1, jibHoist: 1, gennakerHoist: 1, gennakerSheet: 0.5 };
  const dt = 1 / 60;
  let deploy = 0;
  let worst = 0;
  let f: SailForces | null = null;
  for (let t = 0; t < 60; t += dt) {
    let target = twaDeg;
    if (plan === "gybe" && t > 20 && t < 38) target = -twaDeg;
    const w = wind.sample(boat.x, boat.z, t);
    const aw = apparentWind(boat, w.fromDir, w.speed);
    c.mainSheet = approach(c.mainSheet, idealSheet(aw.awF, aw.awR, spec.main), 0.6 * dt);
    c.jibSheet = approach(c.jibSheet, idealSheet(aw.awF, aw.awR, spec.jib), 0.6 * dt);
    const letGo = plan === "luff" && t > 20 && t < 30;
    c.gennakerSheet = letGo ? 1 : approach(c.gennakerSheet ?? 0.5, idealSheet(aw.awF, aw.awR, spec.gennaker), 0.6 * dt);
    for (let k = 0; k < 2; k++) {
      let err = boat.heading - target * DEG;
      err = Math.atan2(Math.sin(err), Math.cos(err));
      c.rudder = clamp(-(err * 2 + boat.yawRate * 1.5), -0.5, 0.5);
      f = stepBoat(spec, boat, c, w.fromDir, w.speed, dt / 2);
    }
    const sf = f as SailForces;
    deploy = approach(deploy, 1, 0.2 * dt);
    cloth.update({ deploy, sheet: c.gennakerSheet, awa: sf.apparent.angle, aws: sf.apparent.speed, state: sf.gennaker.state, angle: sf.gennaker.angle, time: t, dt });
    if (t > 52) worst = Math.max(worst, cloth.foldedPatches);
  }
  cloth.dispose();
  return worst;
}

describe("gennaker cloth", () => {
  // 14 x 18 = 252 patches. Before the untangle pull, up to ~50 patches stayed folded after a gybe.
  it("untangles itself after a gybe or a flogging spell once it fills again", { timeout: 120_000 }, () => {
    expect(foldsAfter(FIRST_25, 140, 18, "gybe")).toBeLessThan(15);
    expect(foldsAfter(CAT_20, 120, 25, "luff")).toBeLessThan(15);
  });

  // Before the fix a trimmed gennaker wobbled 0.3-1 m here; now it breathes a few centimetres.
  it("holds a steady shape on a beam reach and a broad reach with auto-trim", { timeout: 60_000 }, () => {
    expect(clothWobble(90, 15, 0)).toBeLessThan(0.08);
    expect(clothWobble(120, 20, 0.6)).toBeLessThan(0.08);
    expect(clothWobble(100, 10, 0.6)).toBeLessThan(0.08);
  });

  it("stays filled on deep downwind angles in a gusty breeze", { timeout: 60_000 }, () => {
    expect(clothWobble(150, 20, 0.6)).toBeLessThan(0.08);
    expect(clothWobble(160, 14, 0.6)).toBeLessThan(0.08);
  });

  it("still flogs when the sheet is eased far too much or the wind is too far forward", { timeout: 60_000 }, () => {
    expect(clothWobble(90, 15, 0, 1)).toBeGreaterThan(0.25);
    expect(clothWobble(35, 15, 0)).toBeGreaterThan(0.25);
  });
});
