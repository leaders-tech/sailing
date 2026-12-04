/*
Sea trial: sails one yacht for a while in a wind and a random sea, coupled like the game loop
(buoyancy -> wave loads -> boat physics), with a simple helmsman and auto-trim, and measures how
much the hull rolls, pitches and heaves. Used by tests to check that big boats ride steadier than
small ones. Edit this file when the game loop's physics coupling (Game.simulate) changes.
Copy it to measure another motion (yaw, speed) in a seaway.
*/

import { apparentWind, createBoatState, depowerEase, idealSheet, sailRollDamping, stepBoat, type BoatControls } from "./boat";
import { createFloatState, Hydrostatics } from "./buoyancy";
import { DEG, KNOT } from "./math";
import { waterGrip, waveLoads } from "./seaway";
import { WaveSet } from "./waves";
import type { YachtSpec } from "./yachts";

export interface SeaTrialResult {
  /** Standard deviation of roll around its mean (heel + wave roll), degrees. */
  rollStd: number;
  /** Largest swing of roll away from its mean, degrees. */
  rollMax: number;
  /** Standard deviation and largest absolute value of pitch, degrees. */
  pitchStd: number;
  pitchMax: number;
  /** Standard deviation of the physics heel alone and of the extra wave roll alone, degrees. */
  heelStd: number;
  waveRollStd: number;
  /** Standard deviation of the roll and pitch rates, degrees per second: how quick and jerky the motion is. */
  rollRateStd: number;
  pitchRateStd: number;
  /** Standard deviation of heave, m. */
  heaveStd: number;
  capsized: boolean;
}

/** Sail `spec` for `seconds` at true wind angle `twaDeg` in `windKn` (wind from north, steady). */
export function seaTrial(spec: YachtSpec, windKn: number, twaDeg: number, seconds = 90, seed = 7): SeaTrialResult {
  const wind = windKn * KNOT;
  const waves = new WaveSet(0, wind, seed);
  const water = (t: number) => (x: number, z: number, depth = 0) => waves.pressureHeightAt(x, z, t, depth);
  const hydro = new Hydrostatics(spec);
  const fl = createFloatState();
  const s = createBoatState(0, 0, twaDeg * DEG);
  s.u = 2;
  const c: BoatControls = { rudder: 0, mainSheet: 0.4, jibSheet: 0.4, throttle: 0, motorOn: false };
  const frame = 1 / 30;
  const physics = 1 / 120;
  const rolls: number[] = [];
  const pitches: number[] = [];
  const heaves: number[] = [];
  const heels: number[] = [];
  const waveRolls: number[] = [];
  const rollRates: number[] = [];
  const pitchRates: number[] = [];
  let forward = 0;
  let awSpeed = wind;
  for (let t = 0; t < seconds; t += frame) {
    const wh = water(t);
    const bowDown = -forward * (spec.main.ceHeight * 0.9 + 0.4);
    hydro.step(fl, s.heel, s.x, s.z, s.heading, wh, frame, bowDown, sailRollDamping(spec, c, awSpeed));
    const grip = waterGrip(fl.wet);
    const loads = waveLoads(spec, s.x, s.z, s.heading, Math.PI, wh);
    for (let k = 0; k < frame / physics - 1e-6; k++) {
      const aw = apparentWind(s, 0, wind);
      c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
      c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
      const err = s.heading - twaDeg * DEG;
      c.rudder = Math.max(-0.5, Math.min(0.5, -err * 2 - s.yawRate * 1.5));
      const f = stepBoat(spec, s, c, 0, wind, physics, { waveForce: loads.surge, waveSway: loads.sway, waveYaw: loads.yaw, wet: grip });
      forward = s.capsized ? 0 : f.forward;
      awSpeed = s.capsized ? 0 : f.apparent.speed;
    }
    if (t > 20) {
      rolls.push((s.heel + fl.roll) / DEG);
      pitches.push(fl.pitch / DEG);
      heels.push(s.heel / DEG);
      waveRolls.push(fl.roll / DEG);
      rollRates.push((s.heelRate + fl.rollVel) / DEG);
      pitchRates.push(fl.pitchVel / DEG);
      heaves.push(fl.heave - waves.heightAt(s.x, s.z, t));
    }
  }
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const std = (a: number[]) => {
    const m = mean(a);
    return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
  };
  const rollMean = mean(rolls);
  return {
    rollStd: std(rolls),
    rollMax: Math.max(...rolls.map((r) => Math.abs(r - rollMean))),
    pitchStd: std(pitches),
    pitchMax: Math.max(...pitches.map(Math.abs)),
    heelStd: std(heels),
    waveRollStd: std(waveRolls),
    rollRateStd: std(rollRates),
    pitchRateStd: std(pitchRates),
    heaveStd: std(heaves),
    capsized: Boolean(s.capsized),
  };
}
