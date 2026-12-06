/*
The game: owns the renderer, scene, physics loop, controls, effects, and camera, and sends
telemetry to the React HUD several times per second. The physics step couples the hull's buoyancy
(heave, pitch, how wet it is) with the boat physics: waves push and turn the boat, a hull flying off
a crest has no water grip and slams when it lands, a buried bow can pitchpole, and a capsized boat
waits for the crew (hold U). The camera can dive under the water.
Edit this file to change key bindings, game rules, or how systems are wired together.
*/

import * as THREE from "three";
import { CameraRig, type CameraMode } from "./cameraRig";
import type { BoatColors } from "../shared/types";
import { defaultBots, Fleet, PLAYER_COLOR, type BotEntry, type Standing } from "./fleet";
import { RemoteFleet, type RemoteState } from "./remoteFleet";
import { noColors, toLook } from "./shop/colors";
import { Input } from "./input";
import { Environment } from "./render/environment";
import { FoamField } from "./render/foam";
import { MarkBuoys } from "./render/marks";
import { Ocean } from "./render/ocean";
import { Spray } from "./render/spray";
import { createBoatModel, type BoatModel } from "./render/yachtModel";
import { Autopilot } from "./sim/autopilot";
import { createFloatState, Hydrostatics } from "./sim/buoyancy";
import { hullOffsets, hullShape, type HullShape } from "./sim/hull";
import { apparentWind, createBoatState, depowerEase, hullSpeed, idealSheet, sailPitchMoment, sailRollDamping, stepBoat, vmgToWind, type BoatControls, type SailForces, type SailState } from "./sim/boat";
import { boardLanding } from "./sim/board";
import { addedWaveResistance } from "./sim/resistance";
import { isPitchpole, RightingCrew } from "./sim/capsize";
import { Course, customCourse, windwardLeewardCourse, type Line, type Mark, type RacePhase, type Rounding } from "./sim/course";
import { approach, clamp, DEG, KNOT, wrap360, wrapPi } from "./sim/math";
import { slamSpeedFactor, waterGrip, waveLoads } from "./sim/seaway";
import { stormFactor, WaveSet } from "./sim/waves";
import { WindField, type WindMode } from "./sim/wind";
import { FIRST_25, hasSail, yachtById, type YachtSpec } from "./sim/yachts";

export interface Telemetry {
  speedKn: number;
  headingDeg: number;
  cogDeg: number;
  twsKn: number;
  twdDeg: number;
  twaDeg: number;
  awsKn: number;
  awaDeg: number;
  vmgKn: number;
  heelDeg: number;
  leewayDeg: number;
  rudderDeg: number;
  mainSheet: number;
  jibSheet: number;
  gennakerSheet: number;
  mainState: SailState;
  jibState: SailState;
  gennakerState: SailState;
  mainAoaDeg: number;
  jibAoaDeg: number;
  gennakerAoaDeg: number;
  /** Which sails this boat has at all (a windsurf board has only its one sail). */
  sailPlan: { jib: boolean; gennaker: boolean };
  /** How much of each sail is set now (0..1) and where it is heading. */
  sails: { main: number; jib: number; gennaker: number; mainTarget: number; jibTarget: number; gennakerTarget: number };
  autoTrim: boolean;
  autopilot: { engaged: boolean; targetDeg: number };
  /** The boat lies on its side; rightingProgress (0..1) fills while U is held. */
  capsized: boolean;
  rightingProgress: number;
  /** Riding down a wave face faster than the boat could sail on flat water. */
  surfing: boolean;
  /** The hull is in the air off a wave. */
  airborne: boolean;
  /** The camera is under the water surface. */
  underwater: boolean;
  windMode: WindMode;
  motorOn: boolean;
  throttle: number;
  camera: CameraMode;
  paused: boolean;
  course: {
    phase: RacePhase;
    raceMode: boolean;
    custom: boolean;
    nextName: string;
    rounding: Rounding | "line";
    distance: number;
    bearingDeg: number;
    elapsed: number;
    countdown: number;
    overEarly: boolean;
    splits: number[];
    markNames: string[];
    finished: boolean;
    started: boolean;
    index: number;
    total: number;
    /** Race order with the bots, best first (empty when not racing against bots). */
    standings: Standing[];
  };
  /** Multiplayer room this game is in (null when sailing solo). */
  room: { kind: "open" | "race"; host: boolean } | null;
  /** Short news for the player ("Windward mark rounded"), empty when none. */
  message: string;
  hint: string;
  fps: number;
}

const PHYSICS_DT = 1 / 120;
const TRACK_MAX = 6000;
/** Strongest wind the player can set: a violent storm. */
const MAX_WIND_KN = 60;

/** Everything the map needs to draw, read straight from the game each map frame. */
export interface MapData {
  boat: { x: number; z: number; heading: number };
  track: number[]; // x0, z0, x1, z1, ...
  marks: Mark[];
  startLine: Line;
  finishLine: Line;
  target: { x: number; z: number };
  nextIndex: number;
  windFromDeg: number;
  windKn: number;
  /** Marks the player is placing for their own course. */
  draft: { x: number; z: number; rounding: Rounding }[];
  /** Bot yachts in the race. */
  others: { x: number; z: number; heading: number; color: string; name: string }[];
}
const START = { x: 0, z: 140 };

/** Things the page needs to hear about: rewards, and actions a multiplayer room must share. */
export type GameEvent =
  | { type: "finished"; seconds: number; place: number; boats: number; multiplayer: boolean }
  | { type: "wind"; dirDeg: number; kn: number; mode: WindMode }
  | { type: "raceRequest" }
  | { type: "botFinished"; index: number; seconds: number };

/** A finisher in a multiplayer race, as the server reports it. */
export interface RoomResult {
  id: number;
  name: string;
  seconds: number;
  place: number;
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig: CameraRig;
  private input: Input;
  private env: Environment;
  private ocean: Ocean;
  private foam: FoamField;
  private spray: Spray;
  private yacht: BoatModel;
  private buoys: MarkBuoys;
  /** The player's chosen paint (see shop/colors.ts). */
  private paint: BoatColors = noColors();
  private crew = new RightingCrew();
  /** Real seconds since the last frame (not capped like the game step). */
  private realDt = 0;
  /** Smoothed wave turning moment (N·m) and the surfing glow (0..1) for the water near the bow. */
  private waveYaw = 0;
  private surf = 0;
  private underwater = false;
  private fog = new THREE.FogExp2(0x0b3d4c, 0);
  private underwaterColor = new THREE.Color(0x0b3d4c);
  private wind = new WindField(0, 12, 7);
  private waves: WaveSet;
  private course: Course;
  /** Bot yachts racing against the player; null outside a race. */
  private fleet: Fleet | null = null;
  /** Other players' boats in a multiplayer room. */
  readonly remote = new RemoteFleet();
  /** The multiplayer room we are in, or null when sailing solo. */
  private room: { kind: "open" | "race"; host: boolean } | null = null;
  private roomResults: RoomResult[] = [];
  /** Room clock = roomClockBase + performance.now() / 1000. */
  private roomClockBase = 0;
  /** Set by the page to hear about finishes and room actions. */
  onEvent: ((e: GameEvent) => void) | null = null;
  private customCourseActive = false;
  /** Marks placed on the map for the player's own course. */
  private draft: { x: number; z: number; rounding: Rounding }[] = [];
  private track: number[] = [];
  private trackTimer = 0;
  private message = "";
  private messageTimer = 0;
  private spec: YachtSpec = FIRST_25;
  private boat = createBoatState(START.x, START.z, 40 * DEG);
  private controls: BoatControls = {
    rudder: 0,
    mainSheet: 0.35,
    jibSheet: 0.35,
    throttle: 0,
    motorOn: false,
    mainHoist: 1,
    jibHoist: 1,
    gennakerHoist: 0,
    gennakerSheet: 0.5,
  };
  /** Where each sail is going: 1 = fully set, 0 = down / furled / stowed. */
  private sailTarget = { main: 1, jib: 1, gennaker: 0 };
  private forces: SailForces | null = null;
  private autoTrim = true;
  private autopilot = new Autopilot();
  private paused = false;
  private time = 0;
  private accumulator = 0;
  private lastFrame = performance.now();
  private telemetryTimer = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 60;
  private windNow = { fromDir: 0, speed: 0 };
  // Boat motion on the waves (visual): heave, pitch, and wave roll from hull buoyancy.
  private hydro: Hydrostatics;
  private hullShape: HullShape;
  private float = createFloatState();
  private lastBowImmersion = 0;
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private onTelemetry: (t: Telemetry) => void;
  private helmLocal = new THREE.Vector3();
  private tmpV = new THREE.Vector3();

  constructor(container: HTMLElement, onTelemetry: (t: Telemetry) => void) {
    this.container = container;
    this.onTelemetry = onTelemetry;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.55;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft was removed in three r18x; radius softens it
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 30000);
    this.rig = new CameraRig(this.camera);
    this.input = new Input(this.renderer.domElement);

    this.env = new Environment(this.renderer, this.scene);
    this.env.setSun(this.renderer, this.scene, 24, 200);

    this.waves = new WaveSet(this.wind.baseDir, this.wind.baseSpeed);
    this.foam = new FoamField();
    this.ocean = new Ocean(this.waves, this.env.cubeTarget.texture, this.foam.texture, this.renderer.capabilities.getMaxAnisotropy());
    this.ocean.material.uniforms.uSunDir.value.copy(this.env.sunDir);
    this.ocean.material.uniforms.uHorizon.value.copy(this.env.horizon);
    this.scene.add(this.ocean.mesh);

    this.hydro = new Hydrostatics(this.spec);
    this.hullShape = hullShape(this.spec);
    // Fog is always set (so materials never recompile), but only thick under the water.
    this.scene.fog = this.fog;
    this.yacht = createBoatModel(this.spec, toLook(this.paint));
    this.scene.add(this.yacht.group);
    this.spray = new Spray();
    this.scene.add(this.spray.points);

    this.course = windwardLeewardCourse(START.x, START.z - 40, this.wind.baseDir);
    this.buoys = new MarkBuoys(this.course);
    this.scene.add(this.buoys.group);
    this.scene.add(this.remote.group);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.syncWindUniforms();
    this.renderer.setAnimationLoop(() => this.frame());
    // Dev only: lets browser checks move the camera or read the boat from the console.
    if (import.meta.env.DEV) (window as unknown as { __windward?: Game }).__windward = this;
  }

  // ---- Actions the HUD can call ----

  get yachtId() {
    return this.spec.id;
  }

  /** The player's hull and sail colours (sent to other players in a room). */
  get colors(): BoatColors {
    return this.paint;
  }

  /** Repaint the player's boat. */
  setColors(colors: BoatColors) {
    if (colors.hull === this.paint.hull && colors.sail === this.paint.sail) return;
    this.paint = { ...colors };
    this.rebuildModel();
  }

  private rebuildModel() {
    this.scene.remove(this.yacht.group);
    this.yacht.dispose();
    this.yacht = createBoatModel(this.spec, toLook(this.paint));
    this.scene.add(this.yacht.group);
  }

  /** Swap to another yacht from sim/yachts.ts, keeping the boat where it is. */
  setYacht(id: string) {
    const spec = yachtById(id);
    if (spec.id === this.spec.id) return;
    this.spec = spec;
    this.rebuildModel();
    this.hydro = new Hydrostatics(spec);
    this.hullShape = hullShape(spec);
    this.settleFloat();
    this.clearFleet();
    this.boat.u = 0;
    this.boat.v = 0;
    this.boat.yawRate = 0;
    this.boat.heel = 0;
    this.boat.heelRate = 0;
    this.boat.capsized = false;
  }

  toggleAutoTrim() {
    this.autoTrim = !this.autoTrim;
  }

  /** Lock the current heading, or hand the helm back to the player. */
  toggleAutopilot() {
    if (this.autopilot.engaged) this.autopilot.disengage();
    else this.autopilot.engage(this.boat.heading);
  }

  /** Move the autopilot course by `deltaDeg` (engages it on the current heading first if needed). */
  nudgeAutopilot(deltaDeg: number) {
    if (!this.autopilot.engaged) this.autopilot.engage(this.boat.heading);
    this.autopilot.nudge(deltaDeg);
  }

  togglePause() {
    this.paused = !this.paused;
  }

  cycleCamera() {
    this.rig.cycle();
  }

  /** Main: full → reefed → down → full. */
  cycleMain() {
    const t = this.sailTarget;
    t.main = t.main > 0.9 ? 0.6 : t.main > 0.1 ? 0 : 1;
  }

  /** Jib: out → half furled → furled → out. */
  cycleJib() {
    if (!hasSail(this.spec, "jib")) return this.say(`The ${this.spec.name} has only one sail.`);
    const t = this.sailTarget;
    t.jib = t.jib > 0.9 ? 0.5 : t.jib > 0.1 ? 0 : 1;
  }

  /** Gennaker: set it from the bow hatch, or take it back in. */
  toggleGennaker() {
    if (!hasSail(this.spec, "gennaker")) return this.say(`The ${this.spec.name} has only one sail.`);
    this.sailTarget.gennaker = this.sailTarget.gennaker > 0.5 ? 0 : 1;
  }

  toggleMotor() {
    this.controls.motorOn = !this.controls.motorOn;
    if (!this.controls.motorOn) this.controls.throttle = 0;
  }

  /** Rotate the wind by `deltaDeg` and/or change its speed by `deltaKn`. */
  changeWind(deltaDeg: number, deltaKn: number) {
    this.wind.baseDir = wrapPi(this.wind.baseDir + deltaDeg * DEG);
    this.wind.baseSpeed = clamp(this.wind.baseSpeed + deltaKn * KNOT, 2 * KNOT, MAX_WIND_KN * KNOT);
    this.syncWindUniforms();
  }

  get windMode(): WindMode {
    return this.wind.mode;
  }

  /** Wind keys: solo they change the wind; in a room only the host may, and everyone gets it. */
  private playerWind(deltaDeg: number, deltaKn: number, mode: WindMode = this.wind.mode) {
    if (this.room && !this.room.host) {
      this.say("Only the room's host can change the wind.");
      return;
    }
    this.changeWind(deltaDeg, deltaKn);
    this.wind.mode = mode;
    if (this.room) this.onEvent?.({ type: "wind", dirDeg: wrap360(this.wind.baseDir / DEG), kn: this.wind.baseSpeed / KNOT, mode });
  }

  /** Switch between steady wind and natural wind that changes across the map (V). */
  toggleWindMode() {
    const mode: WindMode = this.wind.mode === "steady" ? "natural" : "steady";
    this.playerWind(0, 0, mode);
    if (!this.room || this.room.host)
      this.say(mode === "natural" ? "Natural wind: it bends, gusts and swirls across the map. Watch the map (N)." : "Steady wind: the same everywhere.");
  }

  /** Lay a fresh windward-leeward course with its start line just ahead of the boat. */
  resetCourse() {
    const w = this.wind.baseDir;
    this.setCourse(windwardLeewardCourse(this.boat.x + Math.sin(w) * 40, this.boat.z - Math.cos(w) * 40, w), false);
  }

  /** Sail the marks placed on the map, in order. */
  useDraftCourse(): boolean {
    if (this.draft.length === 0) return false;
    this.setCourse(customCourse(this.boat.x, this.boat.z, this.draft), true);
    return true;
  }

  /** Start a race against three bots on the current course: 30 second countdown to the gun. */
  startRace() {
    if (this.room) return; // In a room the host starts a shared race instead.
    this.clearFleet();
    this.course.startRace(30);
    const l = this.course.startLine;
    this.fleet = new Fleet(defaultBots(this.spec.id), this.course, 30, (l.ax + l.bx) / 2, (l.az + l.bz) / 2, this.wind.baseDir);
    this.scene.add(this.fleet.group);
    this.say("Race starts in 30 seconds. Be behind the start line at the gun!");
  }

  /** Stop racing and go back to practice on the same course. */
  stopRace() {
    this.course.reset();
    this.clearFleet();
  }

  private clearFleet() {
    if (!this.fleet) return;
    this.scene.remove(this.fleet.group);
    this.fleet.dispose();
    this.fleet = null;
  }

  private setCourse(course: Course, custom: boolean) {
    this.clearFleet();
    this.course = course;
    this.customCourseActive = custom;
    this.scene.remove(this.buoys.group);
    this.buoys.dispose();
    this.buoys = new MarkBuoys(this.course);
    this.scene.add(this.buoys.group);
  }

  // ---- Multiplayer rooms ----

  get inRoom() {
    return this.room !== null;
  }

  /**
   * Join a shared world: everyone in the room uses the same wind (direction, speed, seed) and the
   * same clock, so wind gusts and waves match on every screen. Race rooms lay the shared course.
   */
  enterRoom(kind: "open" | "race", host: boolean, clock: number, wind: { dir: number; kn: number; seed: number; mode?: WindMode }, slot: number) {
    this.clearFleet();
    this.remote.clear();
    this.room = { kind, host };
    this.roomResults = [];
    this.time = clock;
    this.roomClockBase = clock - performance.now() / 1000;
    this.wind.seed = wind.seed;
    this.applyRoomWind(wind.dir, wind.kn, wind.mode ?? "steady");
    this.waves.build(this.wind.baseDir, wind.seed);
    this.ocean.setWaves(this.waves);
    this.setCourse(windwardLeewardCourse(START.x, START.z - 40, this.wind.baseDir), false);
    this.placeAtStart(slot);
    this.say(kind === "race" ? "You joined a race room. The host starts the race." : "You joined an open world. Sail anywhere!");
  }

  /** Put the boat in its own spot behind the start line, so nobody starts inside another boat. */
  private placeAtStart(slot: number) {
    const w = this.wind.baseDir;
    const across = ((slot % 8) - 3.5) * 22;
    const b = this.boat;
    b.x = START.x + Math.cos(w) * across - Math.sin(w) * 30;
    b.z = START.z + Math.sin(w) * across + Math.cos(w) * 30;
    b.heading = w + Math.PI / 2;
    b.u = 1;
    b.v = 0;
    b.yawRate = 0;
    b.heel = 0;
    b.heelRate = 0;
    b.capsized = false;
    this.settleFloat();
    this.autopilot.disengage();
  }

  /** Start the hull floating at the local water level, so it does not drop or pop out of the sea. */
  private settleFloat() {
    this.float = createFloatState();
    this.float.heave = this.waterHeight(this.boat.x, this.boat.z);
  }

  /** The room's host sent us (or everyone) back to the start line. */
  resetToStart(slot: number, all: boolean) {
    this.placeAtStart(slot);
    if (all && this.fleet) {
      const l = this.course.startLine;
      this.fleet.resetTo((l.ax + l.bx) / 2, (l.az + l.bz) / 2, this.wind.baseDir);
    }
    this.say(all ? "The host sent everyone back to the start." : "The host sent you back to the start.");
  }

  leaveRoom() {
    this.room = null;
    this.clearFleet();
    this.remote.clear();
    this.roomResults = [];
    this.course.reset();
  }

  setRoomHost(host: boolean) {
    if (this.room) this.room.host = host;
  }

  /** The room's wind (from the host): direction the wind blows from, degrees, knots, and mode. */
  applyRoomWind(dirDeg: number, kn: number, mode?: WindMode) {
    if (mode) this.wind.mode = mode;
    this.wind.baseDir = wrapPi(dirDeg * DEG);
    this.wind.baseSpeed = clamp(kn, 2, MAX_WIND_KN) * KNOT;
    this.syncWindUniforms();
  }

  /**
   * The host started a race: lay the shared course and count down to the gun. `bots` is non-empty
   * only on the host's computer, which sails them and sends their boats to the others.
   */
  startRoomRace(countdown: number, bots: BotEntry[] = []) {
    this.roomResults = [];
    this.setCourse(windwardLeewardCourse(START.x, START.z - 40, this.wind.baseDir), false);
    this.course.startRace(countdown);
    if (bots.length > 0 && this.room?.host) {
      const l = this.course.startLine;
      this.fleet = new Fleet(bots, this.course, countdown, (l.ax + l.bx) / 2, (l.az + l.bz) / 2, this.wind.baseDir);
      this.scene.add(this.fleet.group);
    }
    this.say(`Race starts in ${Math.round(countdown)} seconds. Be behind the start line at the gun!`);
  }

  /** The host's bots as boat states for the other players (empty for everyone else). */
  botStates(): RemoteState[] {
    return this.room?.host && this.fleet ? this.fleet.netStates() : [];
  }

  setRoomResults(results: RoomResult[]) {
    this.roomResults = results;
  }

  /** This boat's state to send to the other players (see RemoteState). */
  netState(): RemoteState {
    const b = this.boat;
    const f = this.forces;
    const flog = (st: SailState | undefined) => (st === "luffing" || st === "eased" ? 1 : 0);
    const c = this.course;
    const leg = c.finished ? c.marks.length + 1 : !c.started || c.overEarly || c.awaitStart ? -1 : c.nextIndex;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return {
      x: r(b.x),
      z: r(b.z),
      h: r(b.heading),
      heel: r(b.heel),
      u: r(clamp(b.u, -20, 40)),
      sails: [r(f?.main.angle ?? 0), r(f?.jib.angle ?? 0), r(f?.gennaker.angle ?? 0)],
      hoist: [r(this.controls.mainHoist ?? 1), r(this.controls.jibHoist ?? 1), r(this.controls.gennakerHoist ?? 0)],
      flog: [flog(f?.main.state), flog(f?.jib.state), flog(f?.gennaker.state)],
      leg: this.room?.kind === "race" && (c.phase === "racing" || c.phase === "finished") ? leg : -1,
    };
  }

  /** Standings for a multiplayer race: this boat and every other player, best first. */
  private roomStandings(): Standing[] {
    const c = this.course;
    const finishOf = (id: number) => this.roomResults.find((r) => r.id === id);
    const targetFor = (leg: number) => {
      if (leg < 0) return { x: (c.startLine.ax + c.startLine.bx) / 2, z: (c.startLine.az + c.startLine.bz) / 2 };
      if (leg < c.marks.length) return c.marks[leg];
      return { x: (c.finishLine.ax + c.finishLine.bx) / 2, z: (c.finishLine.az + c.finishLine.bz) / 2 };
    };
    const rows: { row: Standing; key: number }[] = [];
    const add = (name: string, color: string, isPlayer: boolean, leg: number, x: number, z: number, finishSeconds: number | null) => {
      const t = targetFor(leg);
      const distance = Math.hypot(t.x - x, t.z - z);
      const finished = finishSeconds !== null;
      const legName = finished ? "Finished" : leg < 0 ? "Start" : leg >= c.marks.length ? "Finish" : `Mark ${leg + 1}/${c.marks.length}`;
      const key = finished ? 1e9 - finishSeconds : (leg + 1) * 1e5 - distance;
      rows.push({ row: { name, color, isPlayer, finished, time: finishSeconds ?? 0, leg: legName, distance }, key });
    };
    const me = this.netState();
    add("You", PLAYER_COLOR, true, me.leg, this.boat.x, this.boat.z, c.finished ? c.elapsed : null);
    for (const p of this.remote.list()) {
      const done = finishOf(p.id);
      add(p.name, p.color, false, p.state.leg, p.state.x, p.state.z, done ? done.seconds : null);
    }
    // The host sails the bots itself (bot i has id -(i + 1) in the results).
    if (this.fleet) {
      const states = this.fleet.netStates();
      this.fleet.bots.forEach((bot, i) => {
        const done = finishOf(-(i + 1));
        const s = states[i];
        add(bot.skipper.name, bot.css, false, s.leg, s.x, s.z, done ? done.seconds : bot.skipper.course.finished ? bot.skipper.course.elapsed : null);
      });
    }
    rows.sort((a, b) => b.key - a.key);
    return rows.map((r) => r.row);
  }

  // ---- Map ----

  mapData(): MapData {
    const t = this.course.target();
    return {
      boat: { x: this.boat.x, z: this.boat.z, heading: this.boat.heading },
      track: this.track,
      marks: this.course.marks,
      startLine: this.course.startLine,
      finishLine: this.course.finishLine,
      target: { x: t.x, z: t.z },
      nextIndex: this.course.nextIndex,
      windFromDeg: wrap360(this.wind.baseDir / DEG),
      windKn: this.wind.baseSpeed / KNOT,
      draft: this.draft,
      others: [...(this.fleet?.positions() ?? []), ...this.remote.positions()],
    };
  }

  /** Wind at a point right now (for the map's wind arrows). */
  windAt(x: number, z: number) {
    return this.wind.sample(x, z, this.time);
  }

  addDraftMark(x: number, z: number) {
    this.draft.push({ x, z, rounding: "port" });
  }

  removeDraftMark(index: number) {
    this.draft.splice(index, 1);
  }

  toggleDraftSide(index: number) {
    const m = this.draft[index];
    if (m) m.rounding = m.rounding === "port" ? "starboard" : "port";
  }

  clearDraft() {
    this.draft.length = 0;
  }

  private say(text: string) {
    this.message = text;
    this.messageTimer = 5;
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.input.dispose();
    this.foam.dispose();
    this.spray.dispose();
    this.yacht.dispose();
    this.clearFleet();
    this.remote.dispose();
    this.buoys.dispose();
    this.env.dispose();
    this.ocean.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- Internals ----

  private resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private syncWindUniforms() {
    const travel = this.wind.baseDir + Math.PI;
    this.ocean.material.uniforms.uWindDir.value.set(Math.sin(travel), -Math.cos(travel));
  }

  /** Sea height at a point; with `depth` > 0 the height a hull feels that deep (short chop fades out). */
  private waterHeight = (x: number, z: number, depth = 0) =>
    depth > 0 ? this.waves.pressureHeightAt(x, z, this.time, depth) : this.waves.heightAt(x, z, this.time);

  private handleKeys(dt: number) {
    const inp = this.input;
    const c = this.controls;
    if (inp.wasPressed("KeyP") || inp.wasPressed("Escape")) this.togglePause();
    if (inp.wasPressed("KeyC")) this.cycleCamera();
    if (inp.wasPressed("KeyT")) this.toggleAutoTrim();
    if (inp.wasPressed("KeyM")) this.toggleMotor();
    if (inp.wasPressed("BracketLeft")) this.playerWind(-10, 0);
    if (inp.wasPressed("BracketRight")) this.playerWind(10, 0);
    const big = inp.isDown("ShiftLeft", "ShiftRight") ? 5 : 1;
    if (inp.wasPressed("Minus")) this.playerWind(0, -2 * big);
    if (inp.wasPressed("Equal")) this.playerWind(0, 2 * big);
    if (inp.wasPressed("KeyR") && inp.isDown("ShiftLeft", "ShiftRight") && !this.room) this.resetCourse();
    if (inp.wasPressed("KeyV")) this.toggleWindMode();
    if (inp.wasPressed("KeyG") && this.room) this.onEvent?.({ type: "raceRequest" });
    else if (inp.wasPressed("KeyG")) {
      if (this.course.phase === "countdown" || (this.course.raceMode && this.course.phase === "racing")) this.stopRace();
      else this.startRace();
    }
    if (this.paused) return;

    // Autopilot: K locks the heading, , and . move the course 1° (Shift: 10°).
    const shift = inp.isDown("ShiftLeft", "ShiftRight");
    if (inp.wasPressed("KeyK")) this.toggleAutopilot();
    if (inp.wasPressed("Comma")) this.nudgeAutopilot(shift ? -10 : -1);
    if (inp.wasPressed("Period")) this.nudgeAutopilot(shift ? 10 : 1);

    // Tiller: hold to turn, release and it slowly centres. Shift = fine control.
    // Steering by hand always takes the helm back from the autopilot.
    const fine = shift ? 0.35 : 1;
    const turnRate = 0.9 * fine;
    const maxRudder = 35 * DEG;
    const steerLeft = inp.isDown("KeyA", "ArrowLeft");
    const steerRight = inp.isDown("KeyD", "ArrowRight");
    if ((steerLeft || steerRight) && this.autopilot.engaged) this.autopilot.disengage();
    if (steerLeft) c.rudder = Math.max(-maxRudder, c.rudder - turnRate * dt);
    else if (steerRight) c.rudder = Math.min(maxRudder, c.rudder + turnRate * dt);
    else if (!this.autopilot.engaged) c.rudder = approach(c.rudder, 0, 0.5 * dt);
    if (inp.isDown("Space")) {
      this.autopilot.disengage();
      c.rudder = approach(c.rudder, 0, 3 * dt);
    }

    // Hoist, reef, and furl: 1 main, 2 jib, 3 gennaker.
    if (inp.wasPressed("Digit1")) this.cycleMain();
    if (inp.wasPressed("Digit2")) this.cycleJib();
    if (inp.wasPressed("Digit3")) this.toggleGennaker();

    // Sheets. Touching a sheet turns auto-trim off for that moment.
    const sheetRate = 0.32 * fine;
    const trimMain = inp.isDown("KeyW") ? -1 : inp.isDown("KeyS") ? 1 : 0;
    const trimJib = inp.isDown("ArrowUp") ? -1 : inp.isDown("ArrowDown") ? 1 : 0;
    const trimGenn = shift ? 0 : inp.isDown("KeyR") ? -1 : inp.isDown("KeyF") ? 1 : 0;
    if ((trimMain || trimJib || trimGenn) && this.autoTrim) this.autoTrim = false;
    c.mainSheet = clamp(c.mainSheet + trimMain * sheetRate * dt, 0, 1);
    c.jibSheet = clamp(c.jibSheet + trimJib * sheetRate * dt, 0, 1);
    c.gennakerSheet = clamp((c.gennakerSheet ?? 0.5) + trimGenn * sheetRate * dt, 0, 1);

    if (c.motorOn) {
      if (inp.isDown("KeyE")) c.throttle = clamp(c.throttle + 0.6 * dt, -1, 1);
      if (inp.isDown("KeyQ")) c.throttle = clamp(c.throttle - 0.6 * dt, -1, 1);
      if (inp.isDown("KeyX")) c.throttle = approach(c.throttle, 0, 2 * dt);
    }
  }

  private applyAutoTrim(dt: number) {
    if (!this.autoTrim) return;
    const aw = apparentWind(this.boat, this.windNow.fromDir, this.windNow.speed);
    const main = idealSheet(aw.awF, aw.awR, this.spec.main);
    const jib = idealSheet(aw.awF, aw.awR, this.spec.jib);
    // Ease the main a bit more when heeling too much, like a real crew would.
    const depower = depowerEase(this.spec, this.boat.heel);
    this.controls.mainSheet = approach(this.controls.mainSheet, clamp(main + depower, 0, 1), 0.6 * dt);
    this.controls.jibSheet = approach(this.controls.jibSheet, jib, 0.6 * dt);
    const genn = idealSheet(aw.awF, aw.awR, this.spec.gennaker);
    this.controls.gennakerSheet = approach(this.controls.gennakerSheet ?? 0.5, clamp(genn + depower * 0.5, 0, 1), 0.6 * dt);
  }

  /** Sails go up and down at the speed a crew could manage. */
  private moveSails(dt: number) {
    const c = this.controls;
    const t = this.sailTarget;
    c.mainHoist = approach(c.mainHoist ?? 1, t.main, 0.22 * dt);
    c.jibHoist = approach(c.jibHoist ?? 1, t.jib, 0.35 * dt);
    c.gennakerHoist = approach(c.gennakerHoist ?? 0, t.gennaker, 0.2 * dt);
  }

  private frame() {
    const now = performance.now();
    // Game time steps are capped at 0.1 s, so on a very slow computer the game runs in slow motion.
    // Things the player does by holding a key for some seconds (righting) use real time instead.
    this.realDt = Math.min((now - this.lastFrame) / 1000, 1);
    const dt = Math.min(this.realDt, 0.1);
    this.lastFrame = now;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime > 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    this.handleKeys(dt);
    this.rig.handleInput(this.input.dragX, this.input.dragY, this.input.wheel);

    if (!this.paused) this.simulate(dt);
    this.updateVisuals(this.paused ? 0 : dt);

    this.telemetryTimer -= dt;
    if (this.telemetryTimer <= 0) {
      this.telemetryTimer = 0.1;
      this.onTelemetry(this.telemetry());
    }
    this.input.endFrame();
  }

  private simulate(dt: number) {
    // In a room the clock follows real time, so gusts and waves stay in step with the other
    // players even when this computer draws slowly (frame steps are capped at 0.1 s).
    if (this.room) this.time = this.roomClockBase + performance.now() / 1000;
    else this.time += dt;
    const b = this.boat;

    // The sea follows the wind slowly: waves need time to build up or die down.
    if (Math.abs(this.waves.windSpeed - this.wind.baseSpeed) > 0.01) {
      this.waves.setWind(approach(this.waves.windSpeed, this.wind.baseSpeed, dt * 0.4));
      this.ocean.setWaves(this.waves);
    }

    this.windNow = this.wind.sample(b.x, b.z, this.time);
    this.applyAutoTrim(dt);
    this.moveSails(dt);

    // Float the hull on the waves first: how wet it is decides how much the water grips it.
    // The sails' drive pushes the bow down (a pressed catamaran can bury its bows and pitchpole);
    // head sails lift it a little, and the moving hull's dynamic lift holds it near its running trim.
    const fl = this.float;
    const sailPitch = this.forces && !b.capsized ? sailPitchMoment(this.spec, this.forces, this.controls, b.heel) : 0;
    // The sails damp the roll (they swing through the air like a paddle when the hull rolls).
    const rigDamping = b.capsized ? 0 : sailRollDamping(this.spec, this.controls, this.forces?.apparent.speed ?? 0);
    this.hydro.step(fl, b.heel, b.x, b.z, b.heading, this.waterHeight, dt, sailPitch, rigDamping, b.capsized ? 0 : b.u);
    const grip = waterGrip(fl.wet);
    // Landing after a jump: the water brakes the hull hard (a board lands and keeps its speed).
    if (fl.landing > 0 && !boardLanding(this.spec, b)) {
      const keep = slamSpeedFactor(fl.landing);
      b.u *= keep;
      b.v *= keep;
      if (fl.landing > 2.5 && b.u > 2) this.say("Slam! The hull lands hard and loses speed.");
    }
    if (!b.capsized && isPitchpole(fl.pitch)) {
      b.capsized = true;
      this.say("Pitchpole! The bow dug in and the boat flipped. Hold U to right it.");
    }

    // Waves push the boat along (surfing), sideways, and turn it (more running with a big sea).
    const loads = waveLoads(this.spec, b.x, b.z, b.heading, this.wind.baseDir + Math.PI, this.waterHeight);
    this.waveYaw += (loads.yaw - this.waveYaw) * (1 - Math.exp(-dt / 0.25));
    const surfing = loads.surge > 0.025 * this.spec.mass * 9.81 && b.u > hullSpeed(this.spec) * 0.85 && grip > 0.5 && !b.capsized;
    this.surf = approach(this.surf, surfing ? 1 : 0, dt * (surfing ? 2 : 0.7));

    const wasCapsized = b.capsized;
    this.accumulator += dt;
    while (this.accumulator >= PHYSICS_DT) {
      if (this.autopilot.engaged) {
        this.controls.rudder = this.autopilot.steer(b.heading, b.yawRate, Math.hypot(b.u, b.v), this.controls.rudder, PHYSICS_DT);
      }
      this.forces = stepBoat(this.spec, b, this.controls, this.windNow.fromDir, this.windNow.speed, PHYSICS_DT, {
        waveForce: loads.surge,
        waveDrag: addedWaveResistance(this.spec, this.waves.hs, b.heading, this.wind.baseDir + Math.PI),
        waveSway: loads.sway,
        waveYaw: this.waveYaw,
        wet: grip,
      });
      this.accumulator -= PHYSICS_DT;
    }
    if (b.capsized && !wasCapsized) {
      this.autopilot.disengage();
      this.say("Capsized! Hold U for a few seconds to right the boat.");
    }
    // The crew rights the boat while U is held.
    if (this.crew.update(b, this.input.isDown("KeyU"), this.realDt, this.spec.board?.rightingSeconds)) {
      fl.pitch = 0;
      fl.pitchVel = 0;
      fl.roll = 0;
      fl.rollVel = 0;
      this.say("Back on her feet! Trim the sails and sail on.");
    }

    if (this.fleet) {
      for (const f of this.fleet.simulate(this.wind, this.time, dt, this.waterHeight, this.waves.hs)) {
        if (!this.course.finished) this.say(`${f.name} has finished.`);
        if (this.room) this.onEvent?.({ type: "botFinished", index: f.index, seconds: f.seconds });
      }
      this.fleet.separate(b, this.spec.loa);
    }
    // Other players: push our own boat out of theirs (each player does the same on their side).
    for (const o of this.remote.list()) {
      const dx = b.x - o.state.x;
      const dz = b.z - o.state.z;
      const d = Math.hypot(dx, dz);
      const minDist = (this.spec.loa + o.spec.loa) * 0.42;
      if (d > 0.01 && d < minDist) {
        b.x += (dx / d) * (minDist - d) * 0.5;
        b.z += (dz / d) * (minDist - d) * 0.5;
        b.u *= 0.97;
      }
    }

    const wasPhase = this.course.phase;
    const wasOver = this.course.overEarly;
    const passed = this.course.update(b.x, b.z, dt);
    if (passed >= 0 && passed < this.course.marks.length) this.say(`${this.course.marks[passed].name} rounded at ${clock(this.course.elapsed)}.`);
    if (passed === this.course.marks.length) {
      const order = this.room?.kind === "race" ? this.roomStandings() : this.fleet ? this.fleet.standings(this.course, b.x, b.z) : [];
      const place = order.findIndex((r) => r.isPlayer) + 1;
      this.say(place ? `Finished ${ordinal(place)} in ${clock(this.course.elapsed)}!` : `Finished in ${clock(this.course.elapsed)}!`);
      const multiplayer = this.room?.kind === "race" && this.course.raceMode;
      this.onEvent?.({
        type: "finished",
        seconds: this.course.elapsed,
        place: place || 1,
        boats: this.fleet ? this.fleet.bots.length + 1 : 1,
        multiplayer: Boolean(multiplayer),
      });
    }
    if (wasPhase === "countdown" && this.course.phase === "racing") {
      this.say(this.course.overEarly ? "Over early! Sail back behind the start line, then start again." : "Start! Cross the line and race.");
    }
    if (wasPhase === "waiting" && this.course.phase === "racing") this.say("Clock started. Round the marks in order.");
    if (wasOver && !this.course.overEarly) this.say("Clear. Now cross the start line.");
    if (this.messageTimer > 0) this.messageTimer -= dt;

    // Track for the map: a point every second when the boat has moved.
    this.trackTimer -= dt;
    if (this.trackTimer <= 0) {
      this.trackTimer = 1;
      const n = this.track.length;
      if (n < 2 || Math.hypot(this.track[n - 2] - b.x, this.track[n - 1] - b.z) > 2) {
        this.track.push(b.x, b.z);
        if (this.track.length > TRACK_MAX * 2) this.track.splice(0, 2);
      }
    }
  }

  private updateVisuals(dt: number) {
    const b = this.boat;
    const t = this.time;
    const fx = Math.sin(b.heading);
    const fz = -Math.cos(b.heading);
    const rx = Math.cos(b.heading);
    const rz = Math.sin(b.heading);

    // The hull floats on the waves (buoyancy is stepped with the physics in simulate()).
    const L = 2.9;
    const hBow = this.waterHeight(b.x + fx * L, b.z + fz * L);
    const fl = this.float;

    const g = this.yacht.group;
    g.position.set(b.x, fl.heave, b.z);
    g.rotation.set(fl.pitch, -b.heading, -(b.heel + fl.roll), "YXZ");
    g.updateMatrixWorld(true);

    if (this.forces) {
      this.yacht.update({
        main: this.forces.main,
        jib: this.forces.jib,
        gennaker: this.forces.gennaker,
        mainSheet: this.controls.mainSheet,
        jibSheet: this.controls.jibSheet,
        gennakerSheet: this.controls.gennakerSheet ?? 0.5,
        mainHoist: this.controls.mainHoist ?? 1,
        jibHoist: this.controls.jibHoist ?? 1,
        gennakerHoist: this.controls.gennakerHoist ?? 0,
        apparentSpeed: this.forces.apparent.speed,
        rudder: this.controls.rudder,
        apparentAngle: this.forces.apparent.angle,
        time: t,
        dt,
      });
    }

    if (dt > 0) this.emitEffects(dt, hBow, fx, fz, rx, rz);
    const surfAt = this.ocean.material.uniforms.uSurf.value as THREE.Vector4;
    surfAt.set(b.x + fx * this.spec.loa * 0.6, b.z + fz * this.spec.loa * 0.6, this.surf, this.spec.loa * 1.6);
    this.spray.update(dt, this.waterHeight, (x, z) => this.foam.emit({ x, z, vx: 0, vz: 0, size: 0.7, strength: 0.9, maxLife: 0.25 }));
    this.fleet?.updateVisuals(t, dt, this.waterHeight, this.foam, this.camera.position.x, this.camera.position.z);
    this.remote.updateVisuals(t, dt, this.wind, this.waterHeight, this.foam);
    this.foam.update(this.renderer, b.x, b.z, dt, t);
    this.ocean.material.uniforms.uFoam.value = this.foam.texture;
    this.foam.originUniform(this.ocean.material.uniforms.uFoamOrigin.value);

    this.buoys.update(t, this.course.target(), this.waterHeight, this.camera.position);
    this.env.follow(b.x, 0, b.z);
    this.rig.update(dt || 1 / 60, g, b.heading, this.yacht.helmPosition(this.helmLocal), this.waterHeight);
    this.ocean.update(t, this.camera);
    this.env.sky.position.copy(this.camera.position);
    this.updateUnderwater();
    this.renderer.render(this.scene, this.camera);
  }

  /** Under the surface: murky blue fog, no sky, and the ocean seen from below. */
  private updateUnderwater() {
    const cam = this.camera.position;
    const depth = this.waterHeight(cam.x, cam.z) - cam.y;
    const under = depth > 0.02;
    this.underwater = under;
    this.env.sky.visible = !under;
    this.scene.background = under ? this.underwaterColor : null;
    // Deeper and in a storm (stirred-up water) it gets darker and murkier.
    const storm = stormFactor(this.waves.seaState);
    this.fog.color.setRGB(0.03 * (1 - 0.4 * storm), 0.2 - Math.min(0.12, depth * 0.01) - 0.06 * storm, 0.25 - Math.min(0.12, depth * 0.01) - 0.06 * storm);
    this.underwaterColor.copy(this.fog.color);
    this.fog.density = under ? 0.03 + 0.04 * storm : 0;
    this.ocean.material.uniforms.uUnderColor.value.copy(this.fog.color);
  }

  private emitEffects(dt: number, hBow: number, fx: number, fz: number, rx: number, rz: number) {
    const b = this.boat;
    const speed = Math.max(0, b.u);
    const rnd = () => Math.random() - 0.5;
    // Emission is per frame, so scale by frame time to look the same at any frame rate.
    const s = (speed / 3) * dt * 60;

    if (speed > 0.25 && !b.capsized) {
      const shape = this.hullShape;
      const half = this.spec.loa / 2;
      const along = (sh: number) => half - sh * this.spec.loa; // station -> metres forward of centre
      const m = this.yacht.group.matrixWorld;
      const p = this.tmpV;
      // Is this hull point (local: x starboard, y up, z aft) in the water right now? Wake only comes
      // from parts that touch the water: a stern or rudder lifted clear by a wave leaves nothing.
      const wet = (x: number, y: number, z: number) => {
        p.set(x, y, z).applyMatrix4(m);
        return p.y < this.waterHeight(p.x, p.z) + 0.04;
      };
      const emitAt = (fwd: number, lat: number, vOut: number, side: number, size: number, strength: number, maxLife: number, swirl = 0) =>
        this.foam.emit({
          x: b.x + fx * fwd + rx * lat,
          z: b.z + fz * fwd + rz * lat,
          vx: rx * (side * vOut + swirl) + rnd() * 0.1,
          vz: rz * (side * vOut + swirl) + rnd() * 0.1,
          size,
          strength,
          maxLife,
        });
      const fast = clamp(speed / 3, 0, 1.6);
      // A catamaran leaves two wakes, one from each hull (and one from each rudder).
      for (const off of hullOffsets(this.spec)) {
        const stern = along(1);
        const transomHalf = shape.halfBeam(1) * 0.85;
        // 1. The transom's two bottom corners: where the water lets go of the hull it leaves two
        //    turbulent streaks (only while the transom edge is in the water).
        for (const side of [-1, 1]) {
          if (wet(off + side * transomHalf, -0.05, half)) {
            emitAt(stern - 0.1 - Math.random() * 0.25, off + side * transomHalf, speed * 0.05, side, 0.34 + speed * 0.03, 0.7 * s, 0.5);
          }
        }
        // 2. The rudder: a narrow strip of churned water with eddies peeling off left and right
        //    (a little vortex street), stronger when the rudder is turned.
        const rudderZ = -this.spec.rudderX;
        if (wet(off, -0.15, rudderZ)) {
          const bite = 1 + Math.abs(this.controls.rudder) * 3;
          const swirlSide = Math.sin(this.time * (4 + speed)) > 0 ? 1 : -1;
          emitAt(-rudderZ - 0.35 - Math.random() * 0.3, off + rnd() * 0.2, 0, 1, 0.32 + speed * 0.03, 0.9 * s * bite, 0.45, swirlSide * speed * 0.12);
        }
        for (const side of [-1, 1]) {
          // 3. Thin lines from the stern quarters, spreading out so the two lines diverge behind the boat.
          const qx = off + side * shape.halfBeam(0.97) * 0.92;
          if (wet(qx, -0.03, half * 0.94)) emitAt(along(0.97), qx, speed * 0.14, side, 0.36, 0.75 * s * fast, 0.9);
          // Breaking bow wave at the shoulder: a short streak pushed outward (Kelvin arm).
          const bx = off + side * shape.halfBeam(0.2) * 0.95;
          if (wet(bx, 0, -half * 0.6)) emitAt(along(0.2), bx, speed * 0.3, side, 0.34, 0.45 * s * fast * fast, 0.7);
          // Wash hugging the hull side between the shoulder and the quarter.
          const st = 0.3 + Math.random() * 0.6;
          const wx = off + side * shape.halfBeam(st) * 0.9;
          if (wet(wx, 0, -half + st * this.spec.loa)) emitAt(along(st), wx, 0.15, side, 0.3, 0.3 * s * fast, 0.35);
          // 4. A little foam where the stem cuts the water.
          if (wet(off, 0.05, -half + 0.15)) emitAt(along(0.03), off + side * 0.12, speed * 0.2, side, 0.3, 0.4 * s * fast * fast, 0.3);
        }
      }
      // Surfing: the bow wave turns into a sheet of white water rolling off both sides and the face
      // curls ahead of the bow.
      if (this.surf > 0.05) {
        for (const side of [-1, 1]) {
          emitAt(along(0.1) + Math.random() * 2, side * (this.spec.beam * 0.5 + Math.random() * 1.2), speed * 0.35, side, 0.6, 1.4 * s * this.surf, 1.2);
          emitAt(along(-0.15) + rnd() * 2, side * Math.random() * this.spec.beam, 0, side, 0.7, 0.8 * s * this.surf, 0.8, side * speed * 0.15);
        }
      }
    }

    // Storm: the wind rips spray (spindrift) off the tops of the breaking crests around the boat.
    const storm = stormFactor(this.waves.seaState);
    if (storm > 0.01) {
      const crestLevel = 0.3 * this.waves.hs;
      const wx = -Math.sin(this.windNow.fromDir) * this.windNow.speed;
      const wz = Math.cos(this.windNow.fromDir) * this.windNow.speed;
      let tries = storm * 140 * dt;
      while (tries > 0) {
        if (tries < 1 && Math.random() > tries) break;
        tries -= 1;
        const r = 8 + Math.random() * 55;
        const a = Math.random() * Math.PI * 2;
        const x = b.x + Math.cos(a) * r;
        const z = b.z + Math.sin(a) * r;
        const h = this.waterHeight(x, z);
        if (h < crestLevel) continue;
        for (let k = 0; k < 4; k++) {
          this.spray.emit(
            x + rnd() * 1.5,
            h + 0.1,
            z + rnd() * 1.5,
            wx * (0.35 + Math.random() * 0.25),
            0.8 + Math.random() * 1.8,
            wz * (0.35 + Math.random() * 0.25),
            1.0 + Math.random() * 0.8,
            0.25 + Math.random() * 0.35,
          );
        }
      }
    }

    // Spray from the bow: steady when fast, a burst when the bow slams into a wave.
    const g = this.yacht.group;
    const bowLocal = this.tmpV.set(0, 0, -this.spec.loa / 2 + 0.3);
    const bowWorld = bowLocal.applyMatrix4(g.matrixWorld);
    const immersion = hBow - bowWorld.y;
    const slam = Math.max(0, (immersion - this.lastBowImmersion) / dt);
    this.lastBowImmersion = immersion;
    const rate = Math.max(0, (speed - 2.2) * 14) * clamp(immersion + 0.6, 0, 1.5) + Math.min(slam, 3) * speed * 25;
    let count = rate * dt;
    while (count > 0) {
      if (count < 1 && Math.random() > count) break;
      count -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const out = 0.8 + speed * 0.35 + Math.random() * 1.2;
      const up = 0.8 + speed * 0.3 + slam * 1.2 + Math.random() * 1.5;
      this.spray.emit(
        bowWorld.x + rx * side * 0.35 - fx * Math.random() * 1.2,
        Math.max(bowWorld.y, hBow) + 0.05,
        bowWorld.z + rz * side * 0.35 - fz * Math.random() * 1.2,
        rx * side * out + fx * speed * 0.75,
        up,
        rz * side * out + fz * speed * 0.75,
        1.2 + Math.random() * 0.6,
        0.12 + Math.random() * 0.25,
      );
    }
  }

  private telemetry(): Telemetry {
    const b = this.boat;
    const f = this.forces;
    const aw = apparentWind(b, this.windNow.fromDir, this.windNow.speed);
    const twa = wrapPi(this.windNow.fromDir - b.heading);
    const vx = b.u * Math.sin(b.heading) + b.v * Math.cos(b.heading);
    const vz = -b.u * Math.cos(b.heading) + b.v * Math.sin(b.heading);
    const cs = this.course.status(b.x, b.z);
    const mainState = f?.main.state ?? "luffing";
    const jibState = f?.jib.state ?? "luffing";
    return {
      speedKn: Math.hypot(b.u, b.v) / KNOT,
      headingDeg: wrap360(b.heading / DEG),
      cogDeg: wrap360(Math.atan2(vx, -vz) / DEG),
      twsKn: this.windNow.speed / KNOT,
      twdDeg: wrap360(this.windNow.fromDir / DEG),
      twaDeg: twa / DEG,
      awsKn: aw.speed / KNOT,
      awaDeg: aw.angle / DEG,
      vmgKn: vmgToWind(b, this.windNow.fromDir) / KNOT,
      heelDeg: b.heel / DEG,
      leewayDeg: Math.atan2(b.v, Math.max(Math.abs(b.u), 0.3)) / DEG,
      rudderDeg: this.controls.rudder / DEG,
      mainSheet: this.controls.mainSheet,
      jibSheet: this.controls.jibSheet,
      gennakerSheet: this.controls.gennakerSheet ?? 0.5,
      mainState,
      jibState,
      gennakerState: f?.gennaker.state ?? "luffing",
      mainAoaDeg: (f?.main.aoa ?? 0) / DEG,
      jibAoaDeg: (f?.jib.aoa ?? 0) / DEG,
      gennakerAoaDeg: (f?.gennaker.aoa ?? 0) / DEG,
      sailPlan: { jib: hasSail(this.spec, "jib"), gennaker: hasSail(this.spec, "gennaker") },
      sails: {
        main: this.controls.mainHoist ?? 1,
        jib: this.controls.jibHoist ?? 1,
        gennaker: this.controls.gennakerHoist ?? 0,
        mainTarget: this.sailTarget.main,
        jibTarget: this.sailTarget.jib,
        gennakerTarget: this.sailTarget.gennaker,
      },
      autoTrim: this.autoTrim,
      autopilot: { engaged: this.autopilot.engaged, targetDeg: wrap360(this.autopilot.target / DEG) },
      capsized: Boolean(b.capsized),
      rightingProgress: this.crew.progress,
      surfing: this.surf > 0.5,
      airborne: this.float.wet < 0.08,
      underwater: this.underwater,
      windMode: this.wind.mode,
      motorOn: this.controls.motorOn,
      throttle: this.controls.throttle,
      camera: this.rig.mode,
      paused: this.paused,
      course: {
        phase: cs.phase,
        raceMode: this.course.raceMode,
        custom: this.customCourseActive,
        nextName: cs.nextName,
        rounding: cs.nextRounding,
        distance: cs.distance,
        bearingDeg: wrap360(cs.bearing / DEG),
        elapsed: cs.elapsed,
        countdown: cs.countdown,
        overEarly: cs.overEarly,
        splits: cs.splits,
        markNames: [...this.course.marks.map((m) => m.name), "Finish"],
        finished: cs.finished,
        started: cs.started,
        index: cs.nextIndex,
        total: cs.total,
        standings: this.room?.kind === "race" ? this.roomStandings() : this.fleet ? this.fleet.standings(this.course, b.x, b.z) : [],
      },
      room: this.room ? { ...this.room } : null,
      message: this.messageTimer > 0 ? this.message : "",
      hint: this.hint(twa, mainState, jibState),
      fps: this.fps,
    };
  }

  private hint(twa: number, main: SailState, jib: SailState): string {
    const b = this.boat;
    const speed = Math.hypot(b.u, b.v);
    if (b.capsized) return "Capsized! Hold U for a few seconds: the crew pulls the boat back upright.";
    if (this.controls.motorOn) return "Motor on: E / Q throttle, X to idle, M to stop the engine.";
    if (Math.abs(twa) < 32 * DEG && speed < 1.2) return "In irons: the bow points into the wind. Steer away with A / D until the sails fill.";
    if (this.spec.board) {
      if (this.float.wet < 0.15) return "Airborne! S-turn with A / D in the air for extra speed, then land pointing the way you fly.";
      if (this.windNow.speed / KNOT > 30) return "Storm! The rider hangs out and lets the sail spill. Jump off the crests and S-turn in the air.";
    }
    const windKn = this.windNow.speed / KNOT;
    if (windKn > 30 && (this.controls.mainHoist ?? 1) > 0.7 && !this.controls.motorOn)
      return "Gale! Too much sail: reef the main (1) and furl the jib (2), or the boat will broach.";
    if (Math.abs(b.heel) > 32 * DEG) return "Heeling hard: ease the mainsheet (S), reef the main (1), or furl the jib (2).";
    const genn = this.controls.gennakerHoist ?? 0;
    if (genn > 0.5 && Math.abs(twa) < 75 * DEG) return "The gennaker is flogging this close to the wind: bear away or take it down (3).";
    if (this.autopilot.engaged) return "Autopilot holds the course. , / . move it 1° (Shift: 10°). Steer or press K to take the helm.";
    if (this.autoTrim) return "Auto-trim is on. Steer with A / D. Press T to trim the sails yourself.";
    if (main === "luffing" || jib === "luffing")
      return `The ${main === "luffing" ? "mainsail" : "jib"} is flapping: trim in (${main === "luffing" ? "W" : "↑"}).`;
    if (main === "stalled" || jib === "stalled")
      return `The ${main === "stalled" ? "mainsail" : "jib"} is stalled: ease out (${main === "stalled" ? "S" : "↓"}) until it just stops flapping.`;
    return "Sails are drawing well. Ease until the edge starts to flap, then trim in a little.";
  }
}

/** 1st, 2nd, 3rd, 4th... */
export function ordinal(n: number) {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

/** m:ss for messages. */
function clock(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}
