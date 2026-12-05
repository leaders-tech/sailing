/*
Special rules for the windsurf-like board (YachtSpec.board). Only a spec with `board` set uses them,
so every other yacht sails exactly as before. The rider can twist the board in the air, and
S-turning in the air speeds it up like an air strafe in a video game (the velocity follows the turn
and each turn adds a little speed, capped per jump). Landing keeps the speed:
the board lines its velocity up with where it points instead of slamming. The rider hikes far out,
so it almost never capsizes, and rights it in a second if it does.
Edit this file to change how the board flies and lands. Copy it for another boat with its own rules.
*/

import type { BoatControls, BoatState } from "./boat";
import { clamp, DEG } from "./math";
import type { YachtSpec } from "./yachts";

/** Steering travel that counts as full steering on the water, rad. */
const FULL_RUDDER = 0.5;
/** In the air a short tap is enough: flights are short, so full twist comes at a small tiller angle. */
const FULL_RUDDER_AIR = 0.2;

/**
 * Air control for one physics step. `wet` = how much the water still grips the hull (0 in the air,
 * 1 floating). Does nothing for a yacht without board rules.
 */
export function boardAirStep(spec: YachtSpec, s: BoatState, c: BoatControls, wet: number, dt: number) {
  const rules = spec.board;
  if (!rules || s.capsized) return;
  const air = clamp((0.5 - wet) / 0.4, 0, 1);
  const steer = clamp(c.rudder / (air > 0 ? FULL_RUDDER_AIR : FULL_RUDDER), -1, 1);
  // The rider steers by tilting the rig and pressing the rail, so the board turns even when it is
  // slow (it can tack without much speed); in the air the rider twists it with the feet.
  const want = steer * rules.airTurnRate * (air > 0 ? 1 : 0.5);
  s.yawRate += (want - s.yawRate) * Math.min(1, (3 + 7 * air) * dt);
  if (air <= 0) {
    // Back on the water: the next jump may gain speed again.
    if (wet > 0.8) s.airGain = 0;
    return;
  }

  // Air strafe: the board carries its speed round as it turns (the velocity swings toward where it
  // points), and turning the way the rider steers adds speed, like strafing in a video game. Every
  // S-turn in the air adds a little, up to maxAirGain per jump; flying straight adds nothing.
  const speed = Math.hypot(s.u, s.v);
  if (speed < 0.1) return;
  const v = s.v * Math.exp(-3 * air * dt);
  s.u = Math.sign(s.u || 1) * Math.sqrt(Math.max(0, speed * speed - v * v));
  s.v = v;
  const side = Math.sign(steer);
  const turning = s.yawRate * side > 0 ? Math.min(1, Math.abs(s.yawRate) / rules.airTurnRate) : 0;
  const room = Math.max(0, rules.maxAirGain - (s.airGain ?? 0));
  const gain = Math.min(room, rules.airAccel * turning * Math.abs(steer) * air * dt);
  if (gain <= 0) return;
  const k = (speed + gain) / speed;
  s.u *= k;
  s.v *= k;
  s.airGain = (s.airGain ?? 0) + gain;
}

/**
 * The board touches down after a jump. Instead of slamming, it keeps its speed and the velocity
 * swings round to where the board points (if it points roughly the way it flies), so it can land
 * on a wave face and carry on. Returns false for other yachts (they use slamSpeedFactor).
 */
export function boardLanding(spec: YachtSpec, s: BoatState): boolean {
  if (!spec.board) return false;
  const speed = Math.hypot(s.u, s.v);
  const drift = Math.atan2(Math.abs(s.v), Math.max(1e-6, s.u));
  if (s.u > 0 && drift < 75 * DEG) {
    s.u = speed * 0.99;
    s.v = 0;
  }
  return true;
}

/** Extra righting arm from the rider hanging off the boom, m: full from about 20° of heel. */
export function hikingArm(spec: YachtSpec, heel: number): number {
  const rules = spec.board;
  if (!rules) return 0;
  const a = Math.abs(heel);
  return Math.sign(heel) * rules.hikingArm * clamp(a / (20 * DEG), 0, 1);
}
