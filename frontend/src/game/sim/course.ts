/*
Training course logic: an ordered list of marks to round, with a timer.
Pure TypeScript so races against bots and other players can reuse it later.
Edit this file to change how marks are passed or to add course types.
*/

export interface Mark {
  name: string;
  x: number;
  z: number;
  /** How close the boat must get, m. */
  radius: number;
}

export interface CourseStatus {
  nextIndex: number;
  nextName: string;
  distance: number;
  /** Bearing to the next mark, radians clockwise from north. */
  bearing: number;
  elapsed: number;
  finished: boolean;
  started: boolean;
  total: number;
}

export class Course {
  marks: Mark[];
  nextIndex = 0;
  elapsed = 0;
  started = false;
  finished = false;

  constructor(marks: Mark[]) {
    this.marks = marks;
  }

  reset() {
    this.nextIndex = 0;
    this.elapsed = 0;
    this.started = false;
    this.finished = false;
  }

  /** Returns the index of a mark passed this step, or -1. */
  update(x: number, z: number, dt: number, moving: boolean): number {
    if (this.finished) return -1;
    if (!this.started && moving) this.started = true;
    if (this.started) this.elapsed += dt;
    const m = this.marks[this.nextIndex];
    if (Math.hypot(m.x - x, m.z - z) < m.radius) {
      const passed = this.nextIndex;
      this.nextIndex++;
      if (this.nextIndex >= this.marks.length) {
        this.finished = true;
        this.nextIndex = this.marks.length - 1;
      }
      return passed;
    }
    return -1;
  }

  status(x: number, z: number): CourseStatus {
    const m = this.marks[this.nextIndex];
    const dx = m.x - x;
    const dz = m.z - z;
    return {
      nextIndex: this.nextIndex,
      nextName: m.name,
      distance: Math.hypot(dx, dz),
      bearing: Math.atan2(dx, -dz),
      elapsed: this.elapsed,
      finished: this.finished,
      started: this.started,
      total: this.marks.length,
    };
  }
}

/** A windward-leeward course laid out for a wind blowing from `windFrom` (radians). */
export function windwardLeewardCourse(startX: number, startZ: number, windFrom: number, legLength = 650): Mark[] {
  const ux = Math.sin(windFrom);
  const uz = -Math.cos(windFrom);
  return [
    { name: "Windward mark", x: startX + ux * legLength, z: startZ + uz * legLength, radius: 22 },
    { name: "Leeward mark", x: startX - ux * 60, z: startZ - uz * 60, radius: 22 },
    { name: "Windward mark", x: startX + ux * legLength, z: startZ + uz * legLength, radius: 22 },
    { name: "Finish", x: startX + uz * 30, z: startZ - ux * 30, radius: 25 },
  ];
}
