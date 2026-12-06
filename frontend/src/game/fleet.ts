/*
The race fleet: computer-sailed yachts (sim/bot.ts) with their 3D models, name tags, wakes, and
the race standings. Game.ts creates a fleet when a race starts and removes it when the race stops.
Each bot has its own yacht and skill (BotEntry), so a room host can pick them for a shared race.
Edit this file to change how many bots race, their names and colours, or how standings are ranked.
Copy it as a starting point for other boats that share the water (multiplayer ghosts, traffic).
*/

import * as THREE from "three";
import type { FoamField } from "./render/foam";
import { createBoatModel, type BoatModel } from "./render/yachtModel";
import type { RemoteState } from "./remoteFleet";
import { sailPitchMoment, sailRollDamping } from "./sim/boat";
import { BOT_SKILLS, BotSkipper, type BotEntry } from "./sim/bot";
import { createFloatState, Hydrostatics, type FloatState } from "./sim/buoyancy";
import { Course } from "./sim/course";
import { clamp, DEG } from "./sim/math";
import { addedWaveResistance } from "./sim/resistance";
import { waveLoads } from "./sim/seaway";
import type { WindField } from "./sim/wind";
import { yachtById, type YachtSpec } from "./sim/yachts";

/** One line of the race standings. */
export interface Standing {
  name: string;
  /** CSS colour for the HUD and map. */
  color: string;
  isPlayer: boolean;
  finished: boolean;
  /** Finish time, s (when finished). */
  time: number;
  /** "Mark 2/3", "Finish", "Start"... */
  leg: string;
  /** Metres to the next mark or line. */
  distance: number;
}

/** Bot crews: name, hull paint and the colour of their name tag. Bot i always gets crew i. */
export const BOT_CREWS = [
  { name: "Albatross", hull: 0x1f6f8b, css: "#38bdf8" },
  { name: "Petrel", hull: 0xc9a227, css: "#facc15" },
  { name: "Tern", hull: 0x2e7d4f, css: "#4ade80" },
  { name: "Gannet", hull: 0x8b3a1f, css: "#fb7185" },
  { name: "Shearwater", hull: 0x5b4b8a, css: "#c4b5fd" },
];
export const PLAYER_COLOR = "#ffffff";
export type { BotEntry };

/** The usual solo race: three bots of every skill in the player's own boat. */
export function defaultBots(yacht: string, count = 3): BotEntry[] {
  return Array.from({ length: count }, (_, i) => ({ yacht, skill: i % BOT_SKILLS.length }));
}

interface Bot {
  skipper: BotSkipper;
  spec: YachtSpec;
  hydro: Hydrostatics;
  model: BoatModel;
  float: FloatState;
  label: THREE.Sprite;
  css: string;
  hull: number;
  /** Set once the finish has been reported. */
  reported: boolean;
}

/** A bot that crossed the finish line this step. */
export interface BotFinish {
  index: number;
  name: string;
  seconds: number;
}

/** A name tag that always faces the camera and keeps the same size on screen. */
export function makeLabel(text: string, css: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.font = "600 34px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 36;
  ctx.fillStyle = "rgba(15, 23, 42, 0.65)";
  ctx.beginPath();
  ctx.roundRect((256 - w) / 2, 8, w, 48, 24);
  ctx.fill();
  ctx.fillStyle = css;
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.16, 0.04, 1);
  sprite.renderOrder = 10;
  return sprite;
}

export class Fleet {
  group = new THREE.Group();
  bots: Bot[] = [];

  /**
   * Bots for a race on `course` (marks and lines are shared; each bot keeps its own progress).
   * They start spread out behind the line near (x, z).
   */
  constructor(entries: BotEntry[], course: Course, countdown: number, startX: number, startZ: number, windFrom: number) {
    const across = { x: Math.cos(windFrom), z: Math.sin(windFrom) };
    const downwind = { x: -Math.sin(windFrom), z: Math.cos(windFrom) };
    const count = Math.min(entries.length, BOT_CREWS.length);
    for (let i = 0; i < count; i++) {
      const crew = BOT_CREWS[i];
      const entry = entries[i];
      const spec = yachtById(entry.yacht);
      const skill = BOT_SKILLS[clamp(Math.round(entry.skill), 0, BOT_SKILLS.length - 1)];
      const own = new Course(course.marks, course.startLine, course.finishLine);
      own.startRace(countdown);
      const off = (i - (count - 1) / 2) * 28 + 14;
      const x = startX + across.x * off + downwind.x * (25 + i * 6);
      const z = startZ + across.z * off + downwind.z * (25 + i * 6);
      // Start on a reach across the wind, alternating sides.
      const heading = windFrom + (i % 2 === 0 ? 1 : -1) * 95 * DEG;
      const skipper = new BotSkipper(crew.name, spec, own, x, z, heading, skill, (0.25 + 0.25 * i) % 1, i + 1);
      const model = createBoatModel(spec, { hull: crew.hull });
      const label = makeLabel(crew.name, crew.css);
      this.group.add(model.group, label);
      this.bots.push({ skipper, spec, hydro: new Hydrostatics(spec), model, float: createFloatState(), label, css: crew.css, hull: crew.hull, reported: false });
    }
  }

  /** Physics and tactics for every bot. Returns the bots that finished this step. */
  simulate(wind: WindField, time: number, dt: number, waterHeight: (x: number, z: number, depth?: number) => number, seaHs = 0): BotFinish[] {
    const finished: BotFinish[] = [];
    const waveTravel = wind.baseDir + Math.PI;
    this.bots.forEach((bot, index) => {
      const b = bot.skipper.boat;
      const w = wind.sample(b.x, b.z, time);
      const l = waveLoads(bot.spec, b.x, b.z, b.heading, waveTravel, waterHeight);
      const waveDrag = addedWaveResistance(bot.spec, seaHs, b.heading, waveTravel);
      bot.skipper.update(w.fromDir, w.speed, dt, time, { waveForce: l.surge, waveSway: l.sway, waveYaw: l.yaw, waveDrag });
      const c = bot.skipper.course;
      if (c.finished && !bot.reported) {
        bot.reported = true;
        finished.push({ index, name: bot.skipper.name, seconds: c.elapsed });
      }
    });
    return finished;
  }

  /** Put every bot back behind the start line (the room host's "reset all"). */
  resetTo(startX: number, startZ: number, windFrom: number) {
    const across = { x: Math.cos(windFrom), z: Math.sin(windFrom) };
    const downwind = { x: -Math.sin(windFrom), z: Math.cos(windFrom) };
    this.bots.forEach((bot, i) => {
      const b = bot.skipper.boat;
      const off = (i - (this.bots.length - 1) / 2) * 28 + 14;
      b.x = startX + across.x * off + downwind.x * (25 + i * 6);
      b.z = startZ + across.z * off + downwind.z * (25 + i * 6);
      b.u = 1;
      b.v = 0;
      b.yawRate = 0;
    });
  }

  /** Each bot as a network boat state, so a room host can show its bots to the other players. */
  netStates(): RemoteState[] {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return this.bots.map((bot) => {
      const s = bot.skipper;
      const b = s.boat;
      const c = s.course;
      const f = s.forces;
      const flog = (st: string | undefined) => (st === "luffing" || st === "eased" ? 1 : 0);
      const leg = c.finished ? c.marks.length + 1 : !c.started || c.overEarly || c.awaitStart ? -1 : c.nextIndex;
      return {
        x: r(b.x),
        z: r(b.z),
        h: r(b.heading),
        heel: r(clamp(b.heel, -1.9, 1.9)),
        u: r(clamp(b.u, -20, 40)),
        sails: [r(f?.main.angle ?? 0), r(f?.jib.angle ?? 0), r(f?.gennaker.angle ?? 0)],
        hoist: [r(s.controls.mainHoist ?? 1), r(s.controls.jibHoist ?? 1), r(s.controls.gennakerHoist ?? 0)],
        flog: [flog(f?.main.state), flog(f?.jib.state), flog(f?.gennaker.state)],
        leg,
      };
    });
  }

  /**
   * Keep boats from sailing through each other: push overlapping hulls apart and slow them a little.
   * `player` is included so the player cannot drive through a bot either.
   */
  separate(player: { x: number; z: number; u: number }, playerLoa: number) {
    const boats = [player, ...this.bots.map((b) => b.skipper.boat)];
    const lengths = [playerLoa, ...this.bots.map((b) => b.spec.loa)];
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const a = boats[i];
        const c = boats[j];
        const minDist = (lengths[i] + lengths[j]) * 0.425;
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d >= minDist || d < 1e-6) continue;
        const push = (minDist - d) / 2;
        a.x -= (dx / d) * push;
        a.z -= (dz / d) * push;
        c.x += (dx / d) * push;
        c.z += (dz / d) * push;
        a.u *= 0.97;
        c.u *= 0.97;
      }
    }
  }

  /** Float, pose, and animate every bot, and draw a small wake near the camera. */
  updateVisuals(time: number, dt: number, waterHeight: (x: number, z: number, depth?: number) => number, foam: FoamField, camX: number, camZ: number) {
    for (const bot of this.bots) {
      const s = bot.skipper;
      const b = s.boat;
      if (dt > 0) {
        const rigDamping = sailRollDamping(bot.spec, s.controls, s.forces?.apparent.speed ?? 0);
        const sailPitch = s.forces && !b.capsized ? sailPitchMoment(bot.spec, s.forces, s.controls, b.heel) : 0;
        bot.hydro.step(bot.float, b.heel, b.x, b.z, b.heading, waterHeight, dt, sailPitch, rigDamping, b.capsized ? 0 : b.u);
      }
      const g = bot.model.group;
      g.position.set(b.x, bot.float.heave, b.z);
      g.rotation.set(bot.float.pitch, -b.heading, -(b.heel + bot.float.roll), "YXZ");
      g.updateMatrixWorld(true);
      const f = s.forces;
      if (f) {
        bot.model.update({
          main: f.main,
          jib: f.jib,
          gennaker: f.gennaker,
          mainSheet: s.controls.mainSheet,
          jibSheet: s.controls.jibSheet,
          gennakerSheet: s.controls.gennakerSheet ?? 0.5,
          mainHoist: s.controls.mainHoist ?? 1,
          jibHoist: s.controls.jibHoist ?? 1,
          gennakerHoist: s.controls.gennakerHoist ?? 0,
          apparentSpeed: f.apparent.speed,
          rudder: s.controls.rudder,
          apparentAngle: f.apparent.angle,
          time,
          dt,
        });
      }
      bot.label.position.set(b.x, bot.float.heave + bot.spec.mastHeight + 2.2, b.z);

      // A light wake: a strip behind the transom and the two quarter lines, only near the camera.
      const speed = Math.max(0, b.u);
      if (dt > 0 && speed > 0.4 && Math.hypot(b.x - camX, b.z - camZ) < 160) {
        const fx = Math.sin(b.heading);
        const fz = -Math.cos(b.heading);
        const rx = Math.cos(b.heading);
        const rz = Math.sin(b.heading);
        const k = (speed / 3) * dt * 60;
        const back = -bot.spec.loa / 2;
        const fast = clamp(speed / 3, 0, 1.6);
        foam.emit({ x: b.x + fx * back, z: b.z + fz * back, vx: 0, vz: 0, size: 0.45 + speed * 0.04, strength: 1.0 * k, maxLife: 0.4 });
        for (const side of [-1, 1]) {
          const lat = side * bot.spec.beam * 0.42;
          foam.emit({ x: b.x + fx * back * 0.95 + rx * lat, z: b.z + fz * back * 0.95 + rz * lat, vx: rx * side * speed * 0.14, vz: rz * side * speed * 0.14, size: 0.36, strength: 0.7 * k * fast, maxLife: 0.9 });
          const bow = bot.spec.loa * 0.3;
          foam.emit({ x: b.x + fx * bow + rx * lat * 0.9, z: b.z + fz * bow + rz * lat * 0.9, vx: rx * side * speed * 0.3, vz: rz * side * speed * 0.3, size: 0.34, strength: 0.45 * k * fast * fast, maxLife: 0.7 });
        }
      }
    }
  }

  /** Race standings, best first. Finished boats by time, then by legs done, then by distance left. */
  standings(player: Course, px: number, pz: number): Standing[] {
    const rows: Standing[] = [];
    const add = (name: string, color: string, isPlayer: boolean, c: Course, x: number, z: number) => {
      const st = c.status(x, z);
      const notStarted = !c.started || st.overEarly || c.awaitStart;
      const leg = c.finished ? "Finished" : notStarted ? "Start" : st.nextIndex >= st.total ? "Finish" : `Mark ${st.nextIndex + 1}/${st.total}`;
      rows.push({ name, color, isPlayer, finished: c.finished, time: c.finished ? c.elapsed : 0, leg, distance: st.distance });
    };
    add("You", PLAYER_COLOR, true, player, px, pz);
    for (const bot of this.bots) add(bot.skipper.name, bot.css, false, bot.skipper.course, bot.skipper.boat.x, bot.skipper.boat.z);
    const progress = (r: Standing, c: Course) => (r.finished ? 1e9 - r.time : (c.started && !c.overEarly && !c.awaitStart ? c.nextIndex + 1 : 0) * 1e5 - r.distance);
    const courses = [player, ...this.bots.map((b) => b.skipper.course)];
    const keyed = rows.map((r, i) => ({ r, k: progress(r, courses[i]) }));
    keyed.sort((a, b) => b.k - a.k);
    return keyed.map((e) => e.r);
  }

  /** Where every bot is, for the map. */
  positions() {
    return this.bots.map((b) => ({ x: b.skipper.boat.x, z: b.skipper.boat.z, heading: b.skipper.boat.heading, color: b.css, name: b.skipper.name }));
  }

  dispose() {
    for (const bot of this.bots) {
      bot.model.dispose();
      bot.label.material.map?.dispose();
      bot.label.material.dispose();
    }
    this.group.clear();
    this.bots = [];
  }
}
