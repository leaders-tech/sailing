/*
Heading-hold autopilot: a PID controller that moves the rudder to keep a compass course.
Pure TypeScript, used by Game.ts and by the tests. Edit this file to tune how the autopilot steers.
Copy it as a starting point for another helper that drives a boat control (a wind-vane pilot, a bot helmsman).
*/

import { clamp, DEG, wrapPi } from "./math";

export class Autopilot {
  engaged = false;
  /** Course to hold, radians clockwise from north. */
  target = 0;
  /** Largest rudder angle the pilot uses, radians. */
  maxRudder = 30 * DEG;
  /** How fast the pilot can move the rudder, radians per second (like a real drive unit). */
  rudderRate = 1.2;
  // PID gains. P turns toward the course, D stops the turn in time, I trims out steady weather helm.
  kp = 1.4;
  ki = 0.12;
  kd = 2.2;
  private integral = 0;

  /** Lock the current heading. */
  engage(heading: number) {
    this.engaged = true;
    this.target = wrapPi(heading);
    this.integral = 0;
  }

  disengage() {
    this.engaged = false;
    this.integral = 0;
  }

  /** Move the target course by `deltaDeg` degrees (+ = to starboard). */
  nudge(deltaDeg: number) {
    this.target = wrapPi(this.target + deltaDeg * DEG);
  }

  /** Heading error, radians: + means the boat must turn to starboard. */
  error(heading: number): number {
    return wrapPi(this.target - heading);
  }

  /**
   * New rudder angle for this step. `speed` is boat speed in m/s: at low speed the rudder
   * works poorly, so the pilot uses more of it.
   */
  steer(heading: number, yawRate: number, speed: number, currentRudder: number, dt: number): number {
    const err = this.error(heading);
    // Only integrate when close to the course, so a big turn does not wind up the I term.
    if (Math.abs(err) < 20 * DEG) this.integral = clamp(this.integral + err * dt, -0.25, 0.25);
    const gain = clamp(2.5 / Math.max(speed, 1.2), 0.6, 1.6);
    const want = clamp(gain * (this.kp * err + this.ki * this.integral - this.kd * yawRate), -this.maxRudder, this.maxRudder);
    const step = this.rudderRate * dt;
    return clamp(want, currentRudder - step, currentRudder + step);
  }
}
