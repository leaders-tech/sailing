/*
Sea trial: sails one yacht for a while in a wind and a random sea, coupled like the game loop
(buoyancy -> wave loads -> boat physics), with a simple helmsman and auto-trim, and measures how
much the hull rolls, pitches and heaves. Used by tests to check that big boats ride steadier than
small ones. Edit this file when the game loop's physics coupling (Game.simulate) changes.
Copy it to measure another motion (yaw, speed) in a seaway.
*/

import { apparentWind, createBoatState, depowerEase, idealSheet, sailPitchMoment, sailRollDamping, stepBoat, type BoatControls, type SailForces } from "./boat";
import { boardLanding } from "./board";
import { createFloatState, Hydrostatics } from "./buoyancy";
import { addedWaveResistance } from "./resistance";
import { isPitchpole } from "./capsize";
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
  /** Mean pitch (bow-up +), degrees, and mean boat speed, knots, after the first 20 s. */
  pitchMean: number;
  speedKn: number;
  capsized: boolean;
  /** True when the boat went over end over end (bow dug in), not sideways. */
  pitchpoled: boolean;
  /** Board only: how many times it landed after a jump. All boats: seconds spent clear of the water. */
  landings: number;
  airborneSeconds: number;
}

export interface SeaTrialOptions {
  /** Fly the gennaker (and furl the jib). Default false. */
  gennaker?: boolean;
  /** Flat water instead of the wind's sea. Default false. */
  calm?: boolean;
}

/** Sail `spec` for `seconds` at true wind angle `twaDeg` in `windKn` (wind from north, steady). */
export function seaTrial(spec: YachtSpec, windKn: number, twaDeg: number, seconds = 90, seed = 7, opts: SeaTrialOptions = {}): SeaTrialResult {
  const wind = windKn * KNOT;
  const waves = new WaveSet(0, wind, seed);
  const water = (t: number) => (x: number, z: number, depth = 0) => (opts.calm ? 0 : waves.pressureHeightAt(x, z, t, depth));
  const hydro = new Hydrostatics(spec);
  const fl = createFloatState();
  const s = createBoatState(0, 0, twaDeg * DEG);
  s.u = 2;
  const c: BoatControls = { rudder: 0, mainSheet: 0.4, jibSheet: 0.4, throttle: 0, motorOn: false };
  if (opts.gennaker) {
    c.gennakerHoist = 1;
    c.jibHoist = 0;
  }
  const frame = 1 / 30;
  const physics = 1 / 120;
  const rolls: number[] = [];
  const pitches: number[] = [];
  const heaves: number[] = [];
  const speeds: number[] = [];
  const heels: number[] = [];
  const waveRolls: number[] = [];
  const rollRates: number[] = [];
  const pitchRates: number[] = [];
  let forces: SailForces | null = null;
  let pitchpoled = false;
  let landings = 0;
  let airborne = 0;
  for (let t = 0; t < seconds; t += frame) {
    const wh = water(t);
    const sailPitch = forces ? sailPitchMoment(spec, forces, c, s.heel) : 0;
    hydro.step(fl, s.heel, s.x, s.z, s.heading, wh, frame, sailPitch, sailRollDamping(spec, c, forces?.apparent.speed ?? wind), s.u);
    // Like the game: a buried bow flips the boat end over end.
    if (!s.capsized && isPitchpole(fl.pitch)) {
      s.capsized = true;
      pitchpoled = true;
    }
    // A board lands without losing speed (sim/board.ts). Other yachts keep the old trial coupling.
    if (fl.landing > 0) boardLanding(spec, s);
    if (fl.landing > 0 && spec.board) landings++;
    const grip = waterGrip(fl.wet);
    const waveDrag = opts.calm ? 0 : addedWaveResistance(spec, waves.hs, s.heading, Math.PI);
    const loads = waveLoads(spec, s.x, s.z, s.heading, Math.PI, wh);
    for (let k = 0; k < frame / physics - 1e-6; k++) {
      const aw = apparentWind(s, 0, wind);
      c.mainSheet = Math.min(1, idealSheet(aw.awF, aw.awR, spec.main) + depowerEase(spec, s.heel));
      c.jibSheet = idealSheet(aw.awF, aw.awR, spec.jib);
      c.gennakerSheet = idealSheet(aw.awF, aw.awR, spec.gennaker);
      const err = s.heading - twaDeg * DEG;
      c.rudder = Math.max(-0.5, Math.min(0.5, -err * 2 - s.yawRate * 1.5));
      const f = stepBoat(spec, s, c, 0, wind, physics, { waveForce: loads.surge, waveSway: loads.sway, waveYaw: loads.yaw, wet: grip, waveDrag });
      forces = s.capsized ? null : f;
    }
    if (t > 20) {
      rolls.push((s.heel + fl.roll) / DEG);
      pitches.push(fl.pitch / DEG);
      heels.push(s.heel / DEG);
      waveRolls.push(fl.roll / DEG);
      rollRates.push((s.heelRate + fl.rollVel) / DEG);
      pitchRates.push(fl.pitchVel / DEG);
      heaves.push(fl.heave - (opts.calm ? 0 : waves.heightAt(s.x, s.z, t)));
      speeds.push(Math.hypot(s.u, s.v) / KNOT);
      if (fl.wet < 0.05) airborne += frame;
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
    pitchMean: mean(pitches),
    speedKn: mean(speeds),
    capsized: Boolean(s.capsized),
    pitchpoled,
    landings,
    airborneSeconds: airborne,
  };
}
