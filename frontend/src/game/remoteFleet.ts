/*
Other players' boats in a multiplayer room (and the host's race bots, with negative ids): their 3D
yachts in the colours each player chose, name tags and wakes. Boat states arrive
about ten times a second over the websocket; each boat is drawn a little in the past (DELAY) and
smoothly interpolated between the two states around that moment, so it glides instead of jumping.
Edit this file to change how remote boats look or move. Copy it for other networked objects.
*/

import * as THREE from "three";
import type { BoatColors } from "../shared/types";
import { BOT_CREWS, makeLabel } from "./fleet";
import { toLook } from "./shop/colors";
import type { FoamField } from "./render/foam";
import { createBoatModel, type BoatModel } from "./render/yachtModel";
import { apparentWind, computeSailForces, createBoatState, idealSheet, sailPitchMoment, sailRollDamping, type SailResult } from "./sim/boat";
import { createFloatState, Hydrostatics, type FloatState } from "./sim/buoyancy";
import { DEG, wrapPi } from "./sim/math";
import type { WindField } from "./sim/wind";
import { yachtById, type YachtSpec } from "./sim/yachts";

/** What one player sends about their boat (see Game.netState and backend/ws/rooms.py). */
export interface RemoteState {
  x: number;
  z: number;
  /** Heading, radians clockwise from north. */
  h: number;
  heel: number;
  /** Forward speed, m/s. */
  u: number;
  /** Main, jib, gennaker angle (radians, + = starboard). */
  sails: number[];
  /** Main, jib, gennaker hoist 0..1. */
  hoist: number[];
  /** 1 when that sail flaps. */
  flog: number[];
  /** Race progress: -1 before the start, then the next mark index, marks.length = to the finish. */
  leg: number;
}

interface Snapshot {
  t: number;
  s: RemoteState;
}

/** How far in the past remote boats are drawn, s. Bigger = smoother on a bad network, but later. */
export const DELAY = 0.2;
/** Colours for other players' name tags and map dots. */
const COLORS = ["#f472b6", "#fb923c", "#a78bfa", "#2dd4bf", "#f87171", "#a3e635", "#e879f9", "#fde047"];

/** Bot i in a room has id -(i + 1). */
export function isBotId(id: number) {
  return id < 0;
}

/** Name-tag colour for a player or a bot. A player with a painted hull gets that colour. */
function tagColor(id: number, colors: BoatColors | null) {
  if (isBotId(id)) return BOT_CREWS[(-id - 1) % BOT_CREWS.length].css;
  return colors?.hull && colors.hull !== "#eeeeea" && colors.hull !== "#22252b" ? colors.hull : COLORS[id % COLORS.length];
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * The state at time `t` from a list of snapshots (oldest first): interpolated between the two around
 * `t`, or pushed forward from the newest one (for at most half a second) if `t` is past it.
 */
export function sampleSnapshots(snaps: Snapshot[], t: number): RemoteState | null {
  if (snaps.length === 0) return null;
  const last = snaps[snaps.length - 1];
  if (t >= last.t) {
    const ahead = Math.min(t - last.t, 0.5);
    const s = last.s;
    return { ...s, x: s.x + Math.sin(s.h) * s.u * ahead, z: s.z - Math.cos(s.h) * s.u * ahead };
  }
  if (t <= snaps[0].t) return snaps[0].s;
  let i = snaps.length - 2;
  while (i > 0 && snaps[i].t > t) i--;
  const a = snaps[i];
  const b = snaps[i + 1];
  const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  const mix = (p: number[], q: number[]) => p.map((v, j) => lerp(v, q[j], k));
  return {
    x: lerp(a.s.x, b.s.x, k),
    z: lerp(a.s.z, b.s.z, k),
    h: a.s.h + wrapPi(b.s.h - a.s.h) * k,
    heel: lerp(a.s.heel, b.s.heel, k),
    u: lerp(a.s.u, b.s.u, k),
    sails: mix(a.s.sails, b.s.sails),
    hoist: mix(a.s.hoist, b.s.hoist),
    flog: k < 0.5 ? a.s.flog : b.s.flog,
    leg: b.s.leg,
  };
}

interface RemoteBoat {
  id: number;
  name: string;
  spec: YachtSpec;
  /** Colours the model was built with, as a key to notice changes. */
  lookKey: string;
  color: string;
  model: BoatModel;
  label: THREE.Sprite;
  hydro: Hydrostatics;
  float: FloatState;
  snaps: Snapshot[];
  shown: RemoteState | null;
}

export class RemoteFleet {
  group = new THREE.Group();
  private boats = new Map<number, RemoteBoat>();

  /** Add a player (or a bot), or rebuild their boat if they switched yachts or colours. */
  setPlayer(id: number, name: string, yachtId: string, colors: BoatColors | null = null) {
    const old = this.boats.get(id);
    const lookKey = isBotId(id) ? "bot" : `${colors?.hull ?? ""}|${colors?.sail ?? ""}`;
    if (old && old.spec.id === yachtId && old.name === name && old.lookKey === lookKey) return;
    const snaps = old?.snaps ?? [];
    if (old) this.removeBoat(old);
    const spec = yachtById(yachtId);
    const color = tagColor(id, colors);
    const look = isBotId(id) ? { hull: BOT_CREWS[(-id - 1) % BOT_CREWS.length].hull } : toLook(colors);
    const model = createBoatModel(spec, look);
    const label = makeLabel(name, color);
    this.group.add(model.group, label);
    this.boats.set(id, { id, name, spec, lookKey, color, model, label, hydro: new Hydrostatics(spec), float: createFloatState(), snaps, shown: null });
  }

  /** Remove every bot (negative id), e.g. when the host's race ends or the host changes. */
  clearBots() {
    for (const id of [...this.boats.keys()]) if (isBotId(id)) this.remove(id);
  }

  remove(id: number) {
    const b = this.boats.get(id);
    if (b) this.removeBoat(b);
    this.boats.delete(id);
  }

  clear() {
    for (const b of this.boats.values()) this.removeBoat(b);
    this.boats.clear();
  }

  get size() {
    return this.boats.size;
  }

  /** A new state from the network. `now` is local time in seconds. */
  receive(id: number, name: string, yachtId: string, s: RemoteState, colors: BoatColors | null = null, now = performance.now() / 1000) {
    this.setPlayer(id, name, yachtId, colors);
    const b = this.boats.get(id)!;
    b.snaps.push({ t: now, s });
    // Keep about two seconds of history.
    while (b.snaps.length > 25) b.snaps.shift();
  }

  /** Move and animate every remote boat. */
  updateVisuals(time: number, dt: number, wind: WindField, waterHeight: (x: number, z: number, depth?: number) => number, foam: FoamField, now = performance.now() / 1000) {
    for (const b of this.boats.values()) {
      const s = sampleSnapshots(b.snaps, now - DELAY);
      b.shown = s;
      b.model.group.visible = s !== null;
      b.label.visible = s !== null;
      if (!s) continue;
      // The sails' look comes from the angles they sent; the wind is the same for everyone.
      const w = wind.sample(s.x, s.z, time);
      const boat = createBoatState(s.x, s.z, s.h);
      boat.u = s.u;
      const aw = apparentWind(boat, w.fromDir, w.speed);
      if (dt > 0) {
        const sails = { mainHoist: s.hoist[0], jibHoist: s.hoist[1], gennakerHoist: s.hoist[2] };
        const rigDamping = sailRollDamping(b.spec, sails, aw.speed);
        // Their sheets are not sent: assume well-trimmed sails to work out how the rig tips the hull.
        boat.heel = s.heel;
        const trimmed = {
          ...sails,
          rudder: 0,
          throttle: 0,
          motorOn: false,
          mainSheet: idealSheet(aw.awF, aw.awR, b.spec.main),
          jibSheet: idealSheet(aw.awF, aw.awR, b.spec.jib),
          gennakerSheet: idealSheet(aw.awF, aw.awR, b.spec.gennaker),
        };
        const sailPitch = sailPitchMoment(b.spec, computeSailForces(b.spec, boat, trimmed, w.fromDir, w.speed), sails, s.heel);
        b.hydro.step(b.float, s.heel, s.x, s.z, s.h, waterHeight, dt, sailPitch, rigDamping, s.u);
      }
      const g = b.model.group;
      g.position.set(s.x, b.float.heave, s.z);
      g.rotation.set(b.float.pitch, -s.h, -(s.heel + b.float.roll), "YXZ");
      g.updateMatrixWorld(true);
      const sail = (i: number): SailResult => ({
        angle: s.sails[i],
        aoa: s.flog[i] > 0.5 ? 0 : 12 * DEG,
        state: s.flog[i] > 0.5 ? "luffing" : "good",
        driveForce: 0,
        sideForce: 0,
      });
      b.model.update({
        main: sail(0),
        jib: sail(1),
        gennaker: sail(2),
        mainSheet: 0.4,
        jibSheet: 0.4,
        gennakerSheet: 0.5,
        mainHoist: s.hoist[0],
        jibHoist: s.hoist[1],
        gennakerHoist: s.hoist[2],
        apparentSpeed: aw.speed,
        rudder: 0,
        apparentAngle: aw.angle,
        time,
        dt,
      });
      b.label.position.set(s.x, b.float.heave + b.spec.mastHeight + 2.2, s.z);
      if (dt > 0 && s.u > 0.4) {
        const back = -b.spec.loa / 2;
        const k = (s.u / 3) * dt * 60;
        foam.emit({ x: s.x + Math.sin(s.h) * back, z: s.z - Math.cos(s.h) * back, vx: 0, vz: 0, size: 0.45 + s.u * 0.04, strength: 1.0 * k, maxLife: 0.4 });
      }
    }
  }

  /** Where every remote boat is drawn now, for the map, standings and collisions. */
  list() {
    const out: { id: number; name: string; color: string; spec: YachtSpec; state: RemoteState }[] = [];
    for (const b of this.boats.values()) if (b.shown) out.push({ id: b.id, name: b.name, color: b.color, spec: b.spec, state: b.shown });
    return out;
  }

  positions() {
    return this.list().map((b) => ({ x: b.state.x, z: b.state.z, heading: b.state.h, color: b.color, name: b.name }));
  }

  private removeBoat(b: RemoteBoat) {
    this.group.remove(b.model.group, b.label);
    b.model.dispose();
    b.label.material.map?.dispose();
    b.label.material.dispose();
  }

  dispose() {
    this.clear();
  }
}
