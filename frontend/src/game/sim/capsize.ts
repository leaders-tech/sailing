/*
Capsize and recovery: a boat goes over when it heels past capsizeHeel (boat.ts) or pitchpoles
(the bow digs in and the hull flips end over end, see isPitchpole). The crew rights it again when
the player holds the righting key for RIGHTING_SECONDS, like a crew standing on the daggerboard.
Pure TypeScript, so tests can drive it. Edit this file to change how long righting takes or when a
pitchpole counts. Copy RightingCrew for another "hold a key to do it" action.
*/

import type { BoatState } from "./boat";
import { DEG } from "./math";

/** How long the righting key must be held, s. */
export const RIGHTING_SECONDS = 3;
/** Bow-down pitch past which the boat pitchpoles, rad. */
export const PITCHPOLE_PITCH = 62 * DEG;

/** True when the hull has tipped so far bow-down (or stern-down) that it goes end over end. */
export function isPitchpole(pitch: number): boolean {
  return pitch < -PITCHPOLE_PITCH || pitch > PITCHPOLE_PITCH * 1.2;
}

/** Put a capsized boat back on its feet: upright, stopped, ready to sail. */
export function rightBoat(s: BoatState) {
  s.capsized = false;
  s.heel = 0;
  s.heelRate = 0;
  s.u = 0;
  s.v = 0;
  s.yawRate = 0;
}

/** Counts how long the crew has been pulling the boat upright. */
export class RightingCrew {
  /** 0 .. 1: how far the righting has got. */
  progress = 0;

  /**
   * Call every frame. `holding` = the righting key is down. Letting go makes the boat fall back
   * slowly. `seconds` = how long it takes (a board's rider is quicker). Returns true on the frame the
   * boat comes upright (and rights it).
   */
  update(s: BoatState, holding: boolean, dt: number, seconds = RIGHTING_SECONDS): boolean {
    if (!s.capsized) {
      this.progress = 0;
      return false;
    }
    this.progress = holding ? this.progress + dt / seconds : Math.max(0, this.progress - dt / seconds);
    if (this.progress < 1) return false;
    this.progress = 0;
    rightBoat(s);
    return true;
  }
}
