/*
Race bot skipper: decides where to steer and how to set the sails for one computer-sailed yacht,
then runs that yacht's physics. It beats upwind in tacks (tacking on the layline), gybes downwind
at a good VMG angle, rounds each mark on the right side, sets the gennaker on downwind legs, and
times its start behind the line. Pure TypeScript, so it runs in tests and could run on a server.
Edit this file to make bots smarter or sloppier. Copy it as a starting point for another AI sailor.
*/

import { Autopilot } from "./autopilot";
import { apparentWind, createBoatState, depowerEase, idealSheet, stepBoat, type BoatControls, type BoatState, type SailForces, type StepExtras } from "./boat";
import { RIGHTING_SECONDS, rightBoat } from "./capsize";
import { lineSide, type Course, type Line } from "./course";
import { approach, clamp, DEG, noise1, wrapPi } from "./math";
import type { YachtSpec } from "./yachts";

const PHYSICS_DT = 1 / 120;
/** How far from a mark's centre a bot rounds it, m. */
const ROUND_RADIUS = 9;

/** How good a bot is. Small differences make the fleet spread out like a real race. */
export interface BotSkill {
  /** True wind angle it sails upwind, degrees (lower = points higher). */
  beatDeg: number;
  /** True wind angle it sails downwind, degrees. */
  runDeg: number;
  /** How far its sheet trim wanders from perfect, as a fraction of the sheet range. */
  trimError: number;
  /** Shortest time between two tacks or gybes, seconds. */
  minTackGap: number;
}

export const BOT_SKILLS: BotSkill[] = [
  { beatDeg: 42, runDeg: 145, trimError: 0.02, minTackGap: 12 },
  { beatDeg: 44, runDeg: 150, trimError: 0.05, minTackGap: 16 },
  { beatDeg: 46, runDeg: 140, trimError: 0.08, minTackGap: 20 },
];

/** Skill names for BOT_SKILLS (same order), and how many bots a race can have (fleet.ts has their crews). */
export const BOT_SKILL_NAMES = ["Expert", "Good", "Novice"];
export const MAX_BOTS = 5;

/** One bot to race: which yacht it sails and how good it is (index into BOT_SKILLS). */
export interface BotEntry {
  yacht: string;
  skill: number;
}

/** Bearing from (x0, z0) to (x1, z1), radians clockwise from north. */
function bearingTo(x0: number, z0: number, x1: number, z1: number) {
  return Math.atan2(x1 - x0, -(z1 - z0));
}

/** A point on `line`, `t` = 0 at end a, 1 at end b. */
function linePoint(l: Line, t: number) {
  return { x: l.ax + (l.bx - l.ax) * t, z: l.az + (l.bz - l.az) * t };
}

export class BotSkipper {
  readonly name: string;
  readonly spec: YachtSpec;
  readonly course: Course;
  readonly skill: BotSkill;
  boat: BoatState;
  controls: BoatControls;
  forces: SailForces | null = null;
  /** What the bot is trying to do right now, for debugging and the HUD. */
  intent = "";
  private pilot = new Autopilot();
  private sailTarget = { main: 1, jib: 1, gennaker: 0 };
  private accumulator = 0;
  private sinceTack = 99;
  private stuck = 0;
  /** Where along the start line this bot aims (0..1), so the fleet does not pile up. */
  private slot: number;
  private seed: number;
  /** The bot's own count of how far it has gone round the next mark, like Course does. */
  private sweepMark = -1;
  private swept = 0;
  private lastAngle = 0;
  private capsizedFor = 0;

  constructor(name: string, spec: YachtSpec, course: Course, x: number, z: number, heading: number, skill: BotSkill, slot: number, seed = 1) {
    this.name = name;
    this.spec = spec;
    this.course = course;
    this.skill = skill;
    this.slot = slot;
    this.seed = seed;
    this.boat = createBoatState(x, z, heading);
    this.boat.u = 2;
    this.controls = { rudder: 0, mainSheet: 0.4, jibSheet: 0.4, throttle: 0, motorOn: false, mainHoist: 1, jibHoist: 1, gennakerHoist: 0, gennakerSheet: 0.5 };
    this.pilot.engage(heading);
    this.pilot.maxRudder = 28 * DEG;
  }

  /**
   * Advance the bot by `dt` seconds in the wind it feels (`windFrom` radians, `windSpeed` m/s).
   * `extras` are the wave loads (surfing push, sideways push, turning moment). Returns a mark index rounded this step,
   * marks.length on finishing, or -1 (same as Course.update).
   */
  update(windFrom: number, windSpeed: number, dt: number, time: number, extras: StepExtras = {}): number {
    const b = this.boat;
    this.sinceTack += dt;
    // A bot crew that capsized rights the boat after a few seconds, like a player holding the key.
    if (b.capsized) {
      this.capsizedFor += dt;
      if (this.capsizedFor > (this.spec.board?.rightingSeconds ?? RIGHTING_SECONDS) + 1) {
        rightBoat(b);
        this.capsizedFor = 0;
      }
    }
    const heading = this.chooseHeading(windFrom, time);
    // Only hand the new course to the pilot when it really changed, so its I term is not reset.
    if (Math.abs(wrapPi(heading - this.pilot.target)) > 0.5 * DEG) this.pilot.target = wrapPi(heading);
    this.trim(windFrom, windSpeed, time, dt);

    this.accumulator += dt;
    while (this.accumulator >= PHYSICS_DT) {
      const err = wrapPi(this.pilot.target - b.heading);
      if (Math.abs(err) > 30 * DEG || b.u < 0) {
        // A tack, gybe or big turn: put the helm hard over, like a real helmsman, so the boat keeps
        // turning through the wind instead of stopping head to wind. Going backwards the rudder works
        // the other way round.
        const hard = Math.sign(err) * this.pilot.maxRudder * (b.u < 0 ? -1 : 1);
        this.controls.rudder = approach(this.controls.rudder, hard, this.pilot.rudderRate * 1.5 * PHYSICS_DT);
      } else {
        this.controls.rudder = this.pilot.steer(b.heading, b.yawRate, Math.hypot(b.u, b.v), this.controls.rudder, PHYSICS_DT);
      }
      this.forces = stepBoat(this.spec, b, this.controls, windFrom, windSpeed, PHYSICS_DT, extras);
      this.accumulator -= PHYSICS_DT;
    }
    return this.course.update(b.x, b.z, dt);
  }

  /** Unit vector across the start line pointing to the course side (toward the first mark). */
  private courseNormal() {
    const l = this.course.startLine;
    const first = this.course.marks[0] ?? { x: (l.ax + l.bx) / 2, z: (l.az + l.bz) / 2 };
    let nx = -(l.bz - l.az);
    let nz = l.bx - l.ax;
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    const side = Math.sign(lineSide(l, first.x, first.z)) || 1;
    // lineSide is + for points left of a→b, which is the (nx, nz) side; flip if the course is on the other.
    const probe = lineSide(l, (l.ax + l.bx) / 2 + nx, (l.az + l.bz) / 2 + nz);
    if (Math.sign(probe) !== side) {
      nx = -nx;
      nz = -nz;
    }
    return { nx, nz };
  }

  /** The point the bot wants to reach now. */
  private aimPoint(): { x: number; z: number } {
    const c = this.course;
    const b = this.boat;
    const t = c.target();
    const { nx, nz } = this.courseNormal();
    const slotPt = linePoint(c.startLine, this.slot);

    if (c.phase === "countdown") {
      // Wait behind the line, then go for it so as to cross just after the gun.
      const toLine = (slotPt.x - b.x) * nx + (slotPt.z - b.z) * nz; // > 0 while behind the line
      const runIn = Math.max(0, toLine) / 2.6 + 4;
      if (c.countdown <= runIn) {
        this.intent = "Starting";
        return { x: slotPt.x + nx * 15, z: slotPt.z + nz * 15 };
      }
      this.intent = "Waiting behind the line";
      return { x: slotPt.x - nx * 40, z: slotPt.z - nz * 40 };
    }
    if (c.phase === "finished") {
      this.intent = "Finished";
      return { x: b.x + Math.sin(b.heading) * 100, z: b.z - Math.cos(b.heading) * 100 };
    }
    if (t.rounding === "line") {
      if (c.overEarly) {
        this.intent = "Over early, going back";
        return { x: slotPt.x - nx * 25, z: slotPt.z - nz * 25 };
      }
      if (c.nextIndex === 0 && c.started) {
        // Must cross between the start buoys. A boat that slipped past the end of the line
        // goes back behind it first.
        const behind = (slotPt.x - b.x) * nx + (slotPt.z - b.z) * nz > 0;
        if (!behind) {
          this.intent = "Going back to start properly";
          return { x: slotPt.x - nx * 20, z: slotPt.z - nz * 20 };
        }
        this.intent = "Crossing the start line";
        return { x: slotPt.x + nx * 15, z: slotPt.z + nz * 15 };
      }
      this.intent = "Heading for the finish";
      const f = linePoint(c.finishLine, 0.35 + this.slot * 0.3);
      return f;
    }

    // Count how far round the mark the bot has gone. Nearly round: already head for the next leg,
    // so the boat sails out of the rounding instead of circling the mark again.
    const i = c.nextIndex;
    const m = c.marks[i];
    const a = bearingTo(m.x, m.z, b.x, b.z);
    const dir = m.rounding === "port" ? -1 : 1;
    if (this.sweepMark !== i) {
      this.sweepMark = i;
      this.swept = 0;
    } else if (Math.hypot(b.x - m.x, b.z - m.z) > 1.5) {
      this.swept += dir * wrapPi(a - this.lastAngle);
    }
    this.lastAngle = a;
    const need = c.requiredSweep(i);
    const nearlyRound = this.swept > need - Math.min(2.0, need * 0.5) && Math.hypot(b.x - m.x, b.z - m.z) < 45;
    if (nearlyRound) {
      this.intent = "Rounding the mark";
      if (i + 1 < c.marks.length) return this.aimRound(i + 1);
      return linePoint(c.finishLine, 0.35 + this.slot * 0.3);
    }
    return this.aimRound(i);
  }

  /** Aim at the tangent point of a small circle round mark i, on its rounding side, so the boat
   *  sweeps round the mark the right way instead of hitting it. */
  private aimRound(i: number): { x: number; z: number } {
    const b = this.boat;
    const t = this.course.marks[i];
    const dir = t.rounding === "port" ? -1 : 1;
    const d = Math.hypot(b.x - t.x, b.z - t.z);
    const a = bearingTo(t.x, t.z, b.x, b.z);
    const aim = d > ROUND_RADIUS * 1.05 ? a + dir * Math.acos(ROUND_RADIUS / d) : a + dir * 1.2;
    if (i === this.course.nextIndex) this.intent = d < 60 ? "Rounding the mark" : "Sailing to the mark";
    return { x: t.x + Math.sin(aim) * ROUND_RADIUS, z: t.z - Math.cos(aim) * ROUND_RADIUS };
  }

  /** Heading that gets to the aim point fastest, given that a boat cannot sail straight upwind. */
  private chooseHeading(windFrom: number, time: number): number {
    const b = this.boat;
    const aim = this.aimPoint();
    const brg = bearingTo(b.x, b.z, aim.x, aim.z);
    // A slow wander so bots do not sail like robots.
    const wobble = noise1(time * 0.05 + this.seed * 13.1) * 2 * DEG;
    const beat = this.skill.beatDeg * DEG + wobble;
    const run = this.skill.runDeg * DEG + wobble;
    const rel = wrapPi(brg - windFrom); // 0 = the aim point is dead upwind
    let side = Math.sign(wrapPi(b.heading - windFrom)) || Math.sign(rel) || 1; // + = heading right of the wind

    // Recover when stuck head to wind: bear away hard on whichever side is closer.
    const twa = Math.abs(wrapPi(windFrom - b.heading));
    const speed = Math.hypot(b.u, b.v);
    this.stuck = twa < 32 * DEG && speed < 1 ? this.stuck + 1 / 60 : 0;
    if (this.stuck > 3) {
      this.intent = "Getting out of irons";
      return windFrom + side * 75 * DEG;
    }

    if (Math.abs(rel) < beat) {
      // Upwind: stay on this tack until the aim point can be fetched on the other tack (the
      // layline), or until the boat drifts too far off to one side of the direct line.
      if (this.outsideCorridor(aim, windFrom, side)) {
        side = -side;
        this.sinceTack = 0;
      }
      if (this.sinceTack < 0.5) this.intent = "Tacking";
      else if (this.intent !== "Rounding the mark") this.intent = "Beating upwind";
      return windFrom + side * beat;
    }
    if (Math.abs(rel) > run) {
      // Downwind: the same idea with gybes.
      if (this.outsideCorridor(aim, windFrom, side)) {
        side = -side;
        this.sinceTack = 0;
      }
      if (this.intent !== "Rounding the mark") this.intent = "Running downwind";
      return windFrom + side * run;
    }
    // The aim point can be sailed to directly.
    const newSide = Math.sign(rel);
    if (newSide !== Math.sign(wrapPi(b.heading - windFrom)) && Math.abs(rel) < 90 * DEG) this.sinceTack = 0;
    return brg;
  }

  /**
   * True when the boat has gone too far out to the side it is sailing toward, measured across the
   * wind from the aim point: time to tack (or gybe) back. The corridor narrows near the mark.
   */
  private outsideCorridor(aim: { x: number; z: number }, windFrom: number, side: number): boolean {
    if (this.sinceTack < this.skill.minTackGap) return false;
    const b = this.boat;
    const px = Math.cos(windFrom); // across the wind, to the right when facing upwind
    const pz = Math.sin(windFrom);
    const ux = Math.sin(windFrom); // toward the wind
    const uz = -Math.cos(windFrom);
    const lat = (b.x - aim.x) * px + (b.z - aim.z) * pz;
    const along = Math.abs((aim.x - b.x) * ux + (aim.z - b.z) * uz);
    return lat * side > Math.max(40, along * 0.5);
  }

  /** Sheets like a good crew (with a little error), gennaker on downwind legs, reef in a gale. */
  private trim(windFrom: number, windSpeed: number, time: number, dt: number) {
    const b = this.boat;
    const c = this.controls;
    const aw = apparentWind(b, windFrom, windSpeed);
    const err = noise1(time * 0.13 + this.seed * 7.7) * this.skill.trimError;
    const depower = depowerEase(this.spec, b.heel);
    c.mainSheet = approach(c.mainSheet, clamp(idealSheet(aw.awF, aw.awR, this.spec.main) + err + depower, 0, 1), 0.6 * dt);
    c.jibSheet = approach(c.jibSheet, clamp(idealSheet(aw.awF, aw.awR, this.spec.jib) + err, 0, 1), 0.6 * dt);
    c.gennakerSheet = approach(c.gennakerSheet ?? 0.5, clamp(idealSheet(aw.awF, aw.awR, this.spec.gennaker) + err, 0, 1), 0.6 * dt);

    // Gennaker: up on a downwind leg in sensible wind, down before the next mark or when too close.
    const twa = Math.abs(wrapPi(windFrom - b.heading));
    const t = this.course.target();
    const toMark = Math.hypot(t.x - b.x, t.z - b.z);
    const racing = this.course.phase === "racing";
    const windKn = windSpeed / 0.514444;
    const want = racing && twa > 105 * DEG && toMark > 80 && windKn < 24;
    const drop = !racing || twa < 85 * DEG || toMark < 55 || windKn > 26;
    if (want) this.sailTarget.gennaker = 1;
    else if (drop) this.sailTarget.gennaker = 0;
    // The jib hides behind the gennaker, so furl it while the gennaker is up.
    this.sailTarget.jib = this.sailTarget.gennaker > 0.5 ? 0 : 1;
    // Reef in strong wind.
    this.sailTarget.main = windKn > 28 ? 0.6 : 1;
    c.mainHoist = approach(c.mainHoist ?? 1, this.sailTarget.main, 0.22 * dt);
    c.jibHoist = approach(c.jibHoist ?? 1, this.sailTarget.jib, 0.35 * dt);
    c.gennakerHoist = approach(c.gennakerHoist ?? 0, this.sailTarget.gennaker, 0.2 * dt);
  }
}
