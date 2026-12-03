/*
Race course logic: a start line, marks that must be rounded on the correct side, a finish line,
the race clock, a start countdown, and split times. Pure TypeScript so races against bots and other
players can reuse it later.
Edit this file to change the racing rules or add course types. Copy windwardLeewardCourse() as a
starting point for another course shape.

How rounding is checked ("string test"): while a mark is the next mark, the game adds up how far the
boat has travelled around it (the angle of the line from the mark to the boat). Leaving a mark to port
means going around it anticlockwise. The mark is rounded once the boat has swept around it far enough
to be heading off toward the next point, so touching the buoy or turning back on the wrong side does
not count, and a loop the wrong way has to be undone.
*/

import { wrapPi } from "./math";

export type Rounding = "port" | "starboard";

export interface Mark {
  name: string;
  x: number;
  z: number;
  /** Size of the zone drawn around the mark, m (not used for rounding). */
  radius: number;
  /** Which side of the boat the mark must stay on while rounding it. */
  rounding: Rounding;
}

export interface Line {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export type RacePhase = "waiting" | "countdown" | "racing" | "finished";

export interface CourseStatus {
  phase: RacePhase;
  /** Index of the next mark; equals marks.length when only the finish is left. */
  nextIndex: number;
  nextName: string;
  nextRounding: Rounding | "line";
  distance: number;
  /** Bearing to the next target, radians clockwise from north. */
  bearing: number;
  /** Where the next target is. */
  targetX: number;
  targetZ: number;
  /** Seconds since the start gun (or since the boat crossed the line in practice). */
  elapsed: number;
  /** Seconds left before the start gun (countdown only). */
  countdown: number;
  /** Crossed the line too early: must go back behind it and start again. */
  overEarly: boolean;
  /** Times at which each mark was rounded. */
  splits: number[];
  total: number;
  finished: boolean;
  started: boolean;
}

/** Signed side of point (x, z) relative to the line a→b: + on one side, - on the other. */
export function lineSide(l: Line, x: number, z: number): number {
  return (l.bx - l.ax) * (z - l.az) - (l.bz - l.az) * (x - l.ax);
}

/** True when the move from (x0, z0) to (x1, z1) passes through the line segment. */
export function crossesLine(l: Line, x0: number, z0: number, x1: number, z1: number): boolean {
  const s0 = lineSide(l, x0, z0);
  const s1 = lineSide(l, x1, z1);
  if (s0 === s1 || (s0 > 0 && s1 > 0) || (s0 < 0 && s1 < 0)) return false;
  // Where along the segment the crossing happens (0 = a, 1 = b).
  const dx = x1 - x0;
  const dz = z1 - z0;
  const ex = l.bx - l.ax;
  const ez = l.bz - l.az;
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((l.ax - x0) * dz - (l.az - z0) * dx) / den;
  return t >= 0 && t <= 1;
}

function lineCentre(l: Line) {
  return { x: (l.ax + l.bx) / 2, z: (l.az + l.bz) / 2 };
}

/** Bearing from (x0, z0) to (x1, z1), radians clockwise from north. */
function bearing(x0: number, z0: number, x1: number, z1: number) {
  return Math.atan2(x1 - x0, -(z1 - z0));
}

export class Course {
  marks: Mark[];
  startLine: Line;
  finishLine: Line;
  phase: RacePhase = "waiting";
  /** Race mode has a start countdown; practice starts the clock when the boat crosses the line. */
  raceMode = false;
  nextIndex = 0;
  elapsed = 0;
  countdown = 0;
  overEarly = false;
  splits: number[] = [];
  /** Angle swept around the next mark, radians, in its rounding direction. */
  private swept = 0;
  private lastAngle = 0;
  private hasLast = false;
  private prevX = NaN;
  private prevZ = NaN;
  /** Waiting for the boat to cross the start line after the gun. */
  private awaitStart = false;
  /** Which side of the start line the first mark is on. */
  private courseSide: number;

  constructor(marks: Mark[], startLine: Line, finishLine: Line = startLine) {
    this.marks = marks;
    this.startLine = startLine;
    this.finishLine = finishLine;
    const first = marks[0] ?? lineCentre(finishLine);
    this.courseSide = Math.sign(lineSide(startLine, first.x, first.z)) || 1;
  }

  get finished() {
    return this.phase === "finished";
  }

  get started() {
    return this.phase === "racing" || this.phase === "finished";
  }

  /** Back to the start: practice mode, clock stopped. */
  reset() {
    this.phase = "waiting";
    this.raceMode = false;
    this.nextIndex = 0;
    this.elapsed = 0;
    this.countdown = 0;
    this.overEarly = false;
    this.splits = [];
    this.swept = 0;
    this.hasLast = false;
  }

  /** Start a race with a countdown, in seconds, to the start gun. */
  startRace(countdown = 30) {
    this.reset();
    this.raceMode = true;
    this.phase = "countdown";
    this.countdown = countdown;
  }

  /** The points before and after mark i, used to know how far the boat must go around it. */
  private legEnds(i: number) {
    const before = i === 0 ? lineCentre(this.startLine) : this.marks[i - 1];
    const after = i === this.marks.length - 1 ? lineCentre(this.finishLine) : this.marks[i + 1];
    return { before, after };
  }

  /**
   * How far (radians) a boat must sweep around mark i in its rounding direction, measured from the
   * direction of the previous point. A straight pass is about PI, a full turn back about 2 PI.
   */
  requiredSweep(i: number): number {
    const m = this.marks[i];
    const { before, after } = this.legEnds(i);
    const aIn = bearing(m.x, m.z, before.x, before.z);
    const aOut = bearing(m.x, m.z, after.x, after.z);
    const dir = m.rounding === "port" ? -1 : 1;
    let need = (dir * (aOut - aIn)) % (Math.PI * 2);
    if (need < 0) need += Math.PI * 2;
    if (need < 0.2) need += Math.PI * 2; // the course comes straight back past the mark
    return need;
  }

  /** How much the boat must sweep before the mark counts: a little short of the full amount. */
  private sweepThreshold(i: number) {
    const need = this.requiredSweep(i);
    return Math.max(need * 0.5, need - 0.75);
  }

  private beginLeg(x: number, z: number) {
    this.hasLast = false;
    this.swept = 0;
    if (this.nextIndex < this.marks.length) {
      // Measure the sweep from the direction of the previous point, not from where the boat
      // happens to be, so a boat that starts a little to one side is not counted wrongly.
      const m = this.marks[this.nextIndex];
      const { before } = this.legEnds(this.nextIndex);
      const dir = m.rounding === "port" ? -1 : 1;
      const aIn = bearing(m.x, m.z, before.x, before.z);
      const now = bearing(m.x, m.z, x, z);
      this.swept = dir * wrapPi(now - aIn);
      this.lastAngle = now;
      this.hasLast = true;
    }
  }

  /**
   * Advance the race by dt seconds with the boat at (x, z).
   * Returns the index of a mark rounded this step, marks.length when the boat finishes, or -1.
   */
  update(x: number, z: number, dt: number): number {
    const px = Number.isNaN(this.prevX) ? x : this.prevX;
    const pz = Number.isNaN(this.prevZ) ? z : this.prevZ;
    this.prevX = x;
    this.prevZ = z;
    const side = Math.sign(lineSide(this.startLine, x, z));
    let result = -1;

    if (this.phase === "countdown") {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        // Start gun. A boat already on the course side is over early and must dip back.
        this.phase = "racing";
        this.elapsed = -this.countdown;
        this.countdown = 0;
        this.overEarly = side === this.courseSide;
        this.nextIndex = 0;
        this.beginLeg(x, z);
        if (!this.overEarly) this.awaitStart = true;
      }
      return -1;
    }

    if (this.phase === "waiting") {
      // Practice: the clock starts when the boat crosses the start line toward the first mark.
      if (crossesLine(this.startLine, px, pz, x, z) && side === this.courseSide) {
        this.phase = "racing";
        this.elapsed = 0;
        this.nextIndex = 0;
        this.beginLeg(x, z);
      }
      return -1;
    }

    if (this.phase !== "racing") return -1;
    this.elapsed += dt;

    // Race start: after the gun the boat must cross the line from the pre-start side.
    if (this.overEarly || this.awaitStart) {
      if (this.overEarly && side === -this.courseSide) this.overEarly = false;
      if (!this.overEarly && crossesLine(this.startLine, px, pz, x, z) && side === this.courseSide) {
        this.awaitStart = false;
        this.beginLeg(x, z);
      }
      return -1;
    }

    if (this.nextIndex < this.marks.length) {
      const m = this.marks[this.nextIndex];
      const d = Math.hypot(x - m.x, z - m.z);
      // Very close to the buoy the angle jumps around, so skip those samples.
      if (d > 1.5) {
        const a = bearing(m.x, m.z, x, z);
        if (this.hasLast) {
          const dir = m.rounding === "port" ? -1 : 1;
          this.swept += dir * wrapPi(a - this.lastAngle);
        }
        this.lastAngle = a;
        this.hasLast = true;
      }
      if (this.swept >= this.sweepThreshold(this.nextIndex)) {
        result = this.nextIndex;
        this.splits.push(this.elapsed);
        this.nextIndex++;
        this.beginLeg(x, z);
      }
      return result;
    }

    // All marks rounded: cross the finish line (either way) to finish.
    if (crossesLine(this.finishLine, px, pz, x, z)) {
      this.phase = "finished";
      this.splits.push(this.elapsed);
      return this.marks.length;
    }
    return -1;
  }

  /** Where the boat should head now. */
  target(): { x: number; z: number; name: string; rounding: Rounding | "line" } {
    if (this.phase === "waiting" || this.phase === "countdown" || this.overEarly || this.awaitStart) {
      const c = lineCentre(this.startLine);
      return { ...c, name: this.overEarly ? "Back behind the start line" : "Start line", rounding: "line" };
    }
    if (this.nextIndex < this.marks.length) {
      const m = this.marks[this.nextIndex];
      return { x: m.x, z: m.z, name: m.name, rounding: m.rounding };
    }
    const c = lineCentre(this.finishLine);
    return { ...c, name: "Finish line", rounding: "line" };
  }

  status(x: number, z: number): CourseStatus {
    const t = this.target();
    const dx = t.x - x;
    const dz = t.z - z;
    return {
      phase: this.phase,
      nextIndex: this.nextIndex,
      nextName: t.name,
      nextRounding: t.rounding,
      distance: Math.hypot(dx, dz),
      bearing: Math.atan2(dx, -dz),
      targetX: t.x,
      targetZ: t.z,
      elapsed: this.elapsed,
      countdown: this.countdown,
      overEarly: this.overEarly,
      splits: [...this.splits],
      total: this.marks.length,
      finished: this.finished,
      started: this.started,
    };
  }
}

/** A start line across the wind (or across `dir`), centred at (x, z). */
export function lineAcross(x: number, z: number, dir: number, length = 120): Line {
  const px = Math.cos(dir);
  const pz = Math.sin(dir);
  return { ax: x - (px * length) / 2, az: z - (pz * length) / 2, bx: x + (px * length) / 2, bz: z + (pz * length) / 2 };
}

/**
 * A windward-leeward course for a wind blowing from `windFrom` (radians): start line at (x, z),
 * windward mark, leeward mark just below the line, windward again, then finish through the start line.
 * All marks are left to port.
 */
export function windwardLeewardCourse(x: number, z: number, windFrom: number, legLength = 650): Course {
  const ux = Math.sin(windFrom);
  const uz = -Math.cos(windFrom);
  const windward = { x: x + ux * legLength, z: z + uz * legLength };
  const leeward = { x: x - ux * 70, z: z - uz * 70 };
  const marks: Mark[] = [
    { name: "Windward mark", ...windward, radius: 22, rounding: "port" },
    { name: "Leeward mark", ...leeward, radius: 22, rounding: "port" },
    { name: "Windward mark", ...windward, radius: 22, rounding: "port" },
  ];
  const line = lineAcross(x, z, windFrom);
  return new Course(marks, line, line);
}

/**
 * A course through marks the player placed on the map, in order. The start/finish line is laid
 * across the way to the first mark, `lead` metres ahead of the boat.
 */
export function customCourse(boatX: number, boatZ: number, points: { x: number; z: number; rounding: Rounding }[], lead = 50): Course {
  const first = points[0];
  const dir = Math.atan2(first.x - boatX, -(first.z - boatZ));
  const cx = boatX + Math.sin(dir) * lead;
  const cz = boatZ - Math.cos(dir) * lead;
  const marks: Mark[] = points.map((p, i) => ({ name: `Mark ${i + 1}`, x: p.x, z: p.z, radius: 22, rounding: p.rounding }));
  const line = lineAcross(cx, cz, dir, 100);
  return new Course(marks, line, line);
}
