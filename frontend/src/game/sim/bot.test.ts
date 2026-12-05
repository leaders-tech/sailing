/*
Unit tests for the race bots: a bot must start, round every mark on the correct side, and finish.
Edit this file when bot behaviour changes on purpose. Copy a test here for a new course shape.
*/

import { describe, expect, it } from "vitest";
import { BOT_SKILLS, BotSkipper } from "./bot";
import { customCourse, windwardLeewardCourse, type Course } from "./course";
import { DEG, KNOT } from "./math";
import { CAT_20, FIRST_25, RACER_40, SKIFF_18, SPORT_20, SPRINT_20, RACER_30, type YachtSpec } from "./yachts";

function race(course: Course, spec: YachtSpec, windKn = 12, windFrom = 0, startX = 0, startZ = 60, limit = 1500) {
  course.startRace(30);
  const bot = new BotSkipper("Test", spec, course, startX, startZ, 90 * DEG, BOT_SKILLS[0], 0.5);
  const rounded: number[] = [];
  let t = 0;
  for (; t < limit && !course.finished; t += 1 / 30) {
    const r = bot.update(windFrom, windKn * KNOT, 1 / 30, t);
    if (r >= 0) rounded.push(r);
  }
  return { bot, rounded, t };
}

describe("race bot", () => {
  it("starts, rounds every mark of a windward-leeward course in order, and finishes", () => {
    const course = windwardLeewardCourse(0, 0, 0, 400);
    const { rounded, t } = race(course, FIRST_25);
    expect(course.finished).toBe(true);
    expect(rounded).toEqual([0, 1, 2, 3]);
    // Up, down, up, down (~1.7 km) plus the start: about 16 minutes for a good crew in 12 knots.
    expect(t).toBeLessThan(1150);
  });

  it("does not start early", () => {
    const course = windwardLeewardCourse(0, 0, 0, 400);
    course.startRace(30);
    const bot = new BotSkipper("Test", FIRST_25, course, 0, 60, 90 * DEG, BOT_SKILLS[1], 0.4);
    for (let t = 0; t < 31; t += 1 / 30) bot.update(0, 12 * KNOT, 1 / 30, t);
    expect(course.overEarly).toBe(false);
  });

  it("a bot past the end of the start line comes back and starts between the buoys", () => {
    // The line runs from x = -60 to 60 at z = 0; the bot begins upwind of it, beyond the end.
    const course = windwardLeewardCourse(0, 0, 0, 300);
    const { rounded } = race(course, FIRST_25, 12, 0, -110, -30);
    expect(course.finished).toBe(true);
    expect(rounded).toEqual([0, 1, 2, 3]);
  });

  it("a fleet of three bots spread across the line all finish", () => {
    for (let i = 0; i < 3; i++) {
      const course = windwardLeewardCourse(0, 0, 0, 300);
      course.startRace(30);
      const bot = new BotSkipper("B" + i, FIRST_25, course, (i - 1) * 28 + 14, 25 + i * 6, (i % 2 === 0 ? 1 : -1) * 95 * DEG, BOT_SKILLS[i], 0.25 + 0.25 * i, i + 1);
      for (let t = 0; t < 1300 && !course.finished; t += 1 / 30) bot.update(0, 12 * KNOT, 1 / 30, t);
      expect(course.finished, "bot " + i).toBe(true);
    }
  }, 30000);

  it("sails every yacht round a course in other winds, including starboard roundings", () => {
    for (const spec of [SPORT_20, SPRINT_20, RACER_30, SKIFF_18, CAT_20, RACER_40]) {
      const course = windwardLeewardCourse(0, 0, 70 * DEG, 350);
      const { rounded } = race(course, spec, 9, 70 * DEG, -60, 20);
      expect(course.finished, spec.name).toBe(true);
      expect(rounded, spec.name).toEqual([0, 1, 2, 3]);
    }
    const custom = customCourse(0, 0, [
      { x: 200, z: -250, rounding: "starboard" },
      { x: -150, z: -150, rounding: "port" },
    ]);
    const { rounded } = race(custom, FIRST_25, 14, 0, -20, 20);
    expect(custom.finished).toBe(true);
    expect(rounded).toEqual([0, 1, 2]);
    // Long simulation: give it room on a busy machine.
  }, 30000);
});
