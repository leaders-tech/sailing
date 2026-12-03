/*
Unit tests for race course rules: marks count only when rounded on the correct side, the clock starts
at the start line, a boat over the line at the gun must go back, and crossing the finish line ends the race.
Edit this file when the racing rules change on purpose.
Copy a test pattern here when you add another course type or rule.
*/

import { describe, expect, it } from "vitest";
import { Course, crossesLine, customCourse, lineAcross, windwardLeewardCourse } from "./course";

/** Sail the boat along a polyline in 1 m steps, half a second per step. Returns marks rounded. */
function sail(course: Course, path: [number, number][]): number[] {
  const events: number[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, z0] = path[i];
    const [x1, z1] = path[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0)));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const e = course.update(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n, 0.5);
      if (e >= 0) events.push(e);
    }
  }
  return events;
}

// Wind from north. Start line along z = 0, windward mark at (0, -650), leeward mark at (0, 70).
const upAndRoundToPort: [number, number][] = [
  [0, 40],
  [0, -20],
  [12, -600],
  [15, -650],
  [0, -668],
  [-15, -650],
  [-10, -500],
];

describe("race course", () => {
  it("starts the practice clock when the boat crosses the start line", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    sail(c, [
      [0, 40],
      [0, 10],
    ]);
    expect(c.phase).toBe("waiting");
    sail(c, [
      [0, 10],
      [0, -10],
    ]);
    expect(c.phase).toBe("racing");
  });

  it("counts a mark rounded on the correct side", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    expect(sail(c, upAndRoundToPort)).toEqual([0]);
    expect(c.nextIndex).toBe(1);
  });

  it("does not count touching the mark and turning back", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    const events = sail(c, [
      [0, 40],
      [0, -20],
      [5, -630],
      [2, -648],
      [8, -630],
      [10, -500],
    ]);
    expect(events).toEqual([]);
    expect(c.nextIndex).toBe(0);
  });

  it("does not count rounding the wrong way", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    const events = sail(c, [
      [0, 40],
      [0, -20],
      [-12, -600],
      [-15, -650],
      [0, -668],
      [15, -650],
      [10, -500],
    ]);
    expect(events).toEqual([]);
  });

  it("sails a whole windward-leeward race and finishes through the line", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    const events = sail(c, [
      ...upAndRoundToPort,
      // Down to the leeward mark, past it on the west side, around below it, back up on the east.
      [-12, 40],
      [-12, 70],
      [0, 88],
      [12, 70],
      [12, 0],
      // Windward again, rounded to port, then down through the finish line.
      [12, -600],
      [15, -650],
      [0, -668],
      [-15, -650],
      [-10, -50],
      [-10, 20],
    ]);
    expect(events).toEqual([0, 1, 2, 3]);
    expect(c.finished).toBe(true);
    expect(c.splits).toHaveLength(4);
    expect(c.splits[3]).toBeGreaterThan(c.splits[0]);
  });

  it("counts down to the gun and sends an early boat back", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    c.startRace(10);
    // Over the line before the gun.
    for (let t = 0; t < 12; t += 0.5) c.update(0, -10, 0.5);
    expect(c.phase).toBe("racing");
    expect(c.overEarly).toBe(true);
    expect(c.status(0, -10).nextName).toContain("Back");
    // Dip back behind the line, then cross properly.
    sail(c, [
      [0, -10],
      [0, 15],
      [0, -15],
    ]);
    expect(c.overEarly).toBe(false);
    expect(c.status(0, -15).nextName).toBe("Windward mark");
  });

  it("a boat behind the line at the gun starts when it crosses", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    c.startRace(5);
    for (let t = 0; t < 6; t += 0.5) c.update(0, 20, 0.5);
    expect(c.overEarly).toBe(false);
    expect(c.status(0, 20).nextName).toBe("Start line");
    sail(c, [
      [0, 20],
      [0, -20],
    ]);
    expect(c.status(0, -20).nextName).toBe("Windward mark");
    expect(c.elapsed).toBeGreaterThan(0);
  });

  it("needs about a half turn for a straight pass and a full turn to come back", () => {
    const c = windwardLeewardCourse(0, 0, 0);
    expect(c.requiredSweep(0)).toBeGreaterThan(Math.PI * 1.8);
    const straight = customCourse(0, 100, [
      { x: 0, z: 0, rounding: "starboard" },
      { x: 0, z: -400, rounding: "port" },
    ]);
    expect(straight.requiredSweep(0)).toBeCloseTo(Math.PI, 1);
  });

  it("detects line crossings only inside the line ends", () => {
    const l = lineAcross(0, 0, 0, 100);
    expect(crossesLine(l, 0, 10, 0, -10)).toBe(true);
    expect(crossesLine(l, 80, 10, 80, -10)).toBe(false);
  });
});
