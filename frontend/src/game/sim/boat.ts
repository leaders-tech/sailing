/*
Sailing yacht physics: apparent wind, sail lift and drag, keel and rudder, hull resistance,
heel, and motor. Pure TypeScript with no rendering, so it can run in tests and on a server.
Edit this file to change how the boat behaves. Tune numbers per boat in yachts.ts instead.

Frames: world X = east, world Z = south, heading = radians clockwise from north.
Body frame: f = forward, r = starboard (right). Heel > 0 means starboard side down.
*/

import { clamp, DEG, lerp, smoothstep, wrapPi } from "./math";
import { boardAirStep, hikingArm } from "./board";
import { rollGyradius } from "./hull";
import type { SailSpec, YachtSpec } from "./yachts";

const RHO_AIR = 1.2;
const RHO_WATER = 1025;
const G = 9.81;
/** Propeller disc area (m², about a 33 cm prop) and the share of its jet that hits the rudder. */
const PROP_DISC_AREA = 0.085;
const WASH_ON_RUDDER = 0.28;
/** Lift slope of a soft sail, per radian of angle of attack (used for the sails' roll damping). */
const SAIL_LIFT_SLOPE = 2.5;
/**
 * How far each head sail's force tilts upward, rad. A jib's luff runs up the raked forestay, and a
 * gennaker's luff runs from the bowsprit end (low, far forward) up to the masthead, so the sail
 * faces up a little and part of its pull lifts the bow, like a kite. The main's luff is vertical.
 */
const JIB_LIFT_TILT = 6 * DEG;
const GENNAKER_LIFT_TILT = 16 * DEG;

export interface BoatControls {
  /** Rudder angle in radians, positive turns the boat to starboard (clockwise). */
  rudder: number;
  /** 0 = sheet fully trimmed in, 1 = fully eased out. */
  mainSheet: number;
  jibSheet: number;
  /** -1 .. 1 motor throttle, used only when motorOn. */
  throttle: number;
  motorOn: boolean;
  /** How much of each sail is set, 0 = down / furled, 1 = fully up. Defaults: main 1, jib 1, gennaker 0. */
  mainHoist?: number;
  jibHoist?: number;
  gennakerHoist?: number;
  /** Gennaker sheet, 0 = trimmed in, 1 = eased. Default 0.5. */
  gennakerSheet?: number;
}

export type SailState = "luffing" | "good" | "stalled" | "eased";

export interface SailResult {
  /** Signed sail angle from centreline, radians: + means sail is out to starboard. */
  angle: number;
  /** Angle of attack, radians (0 .. PI/2). */
  aoa: number;
  state: SailState;
  driveForce: number;
  sideForce: number;
}

export interface BoatState {
  x: number;
  z: number;
  heading: number;
  u: number; // forward speed, m/s
  v: number; // sideways speed, m/s (+ = drifting to starboard)
  yawRate: number; // rad/s, + = turning clockwise
  heel: number; // rad
  heelRate: number;
  /** True after a capsize or pitchpole: the boat lies on its side until the crew rights it (capsize.ts). */
  capsized?: boolean;
  /** Board only: speed already gained by air strafing in this jump, m/s (sim/board.ts). */
  airGain?: number;
}

export interface ApparentWind {
  speed: number;
  /** Signed angle the apparent wind comes from, relative to the bow. + = from starboard. */
  angle: number;
}

export interface SailForces {
  forward: number;
  side: number;
  heelMoment: number;
  yawMoment: number;
  main: SailResult;
  jib: SailResult;
  gennaker: SailResult;
  apparent: ApparentWind;
}

export function createBoatState(x = 0, z = 0, heading = 0): BoatState {
  return { x, z, heading, u: 0, v: 0, yawRate: 0, heel: 0, heelRate: 0 };
}

/** Lift coefficient for a soft sail at angle of attack `aoa` (0 .. PI/2). */
export function sailLift(aoa: number, spec: SailSpec): number {
  const stall = spec.stallAngle * DEG;
  const attached = spec.maxLift * Math.sin(Math.min(aoa / stall, 1) * Math.PI * 0.5);
  const flatPlate = 1.05 * Math.sin(2 * aoa);
  return lerp(attached, flatPlate, smoothstep(stall, stall + 18 * DEG, aoa));
}

/** Drag coefficient for a sail: small when flowing, large when flat across the wind. */
export function sailDrag(aoa: number, lift: number, spec?: SailSpec): number {
  const s = Math.sin(aoa);
  const flog = (spec?.flogDrag ?? 0) * (1 - smoothstep(2 * DEG, 8 * DEG, aoa));
  return (spec?.profileDrag ?? 0.03) + 1.25 * s * s + (spec?.inducedDrag ?? 0.045) * lift * lift + flog;
}

/**
 * Air force on one sail, in the body frame.
 * `awF`, `awR`: air velocity relative to the boat (where the air moves to).
 */
export function sailForce(awF: number, awR: number, sheet: number, spec: SailSpec, heel: number, area = spec.area): SailResult {
  const aws = Math.hypot(awF, awR);
  if (aws < 0.01) return { angle: 0, aoa: 0, state: "luffing", driveForce: 0, sideForce: 0 };
  const ux = awF / aws;
  const uy = awR / aws;
  // The sail goes to leeward: the side the air moves toward.
  const leeward = awR <= 0 ? -1 : 1;
  // Angle at which the sail would just stream with the wind (no force but drag).
  const freeAngle = Math.atan2(Math.abs(awR), -awF);
  const maxAngle = lerp(spec.minAngle, spec.maxAngle, clamp(sheet, 0, 1)) * DEG;
  const angle = Math.min(maxAngle, freeAngle);
  let aoa = freeAngle - angle;
  if (aoa > Math.PI / 2) aoa = Math.PI - aoa;

  // Chord points aft and to leeward; normal points through the sail from windward to leeward.
  const cF = -Math.cos(angle);
  const cR = leeward * Math.sin(angle);
  let nF = -cR;
  let nR = cF;
  if (nF * ux + nR * uy < 0) {
    nF = -nF;
    nR = -nR;
  }
  let lF = -uy;
  let lR = ux;
  if (lF * nF + lR * nR < 0) {
    lF = -lF;
    lR = -lR;
  }

  const cl = sailLift(aoa, spec);
  const cd = sailDrag(aoa, cl, spec);
  const cosHeel = Math.cos(heel);
  const q = 0.5 * RHO_AIR * aws * aws * area * cosHeel * cosHeel;
  const fF = q * (cl * lF + cd * ux);
  const fR = q * (cl * lR + cd * uy);

  const stall = spec.stallAngle * DEG;
  let state: SailState = "good";
  if (aoa < 4 * DEG) state = sheet > 0.97 && freeAngle > maxAngle ? "eased" : "luffing";
  else if (aoa > stall + 6 * DEG) state = freeAngle > 100 * DEG ? "good" : "stalled";
  return { angle: angle * leeward, aoa, state, driveForce: fF, sideForce: fR };
}

/** Best sheet setting to hold a target angle of attack, used by auto-trim and bots. */
export function idealSheet(awF: number, awR: number, spec: SailSpec, targetAoaDeg = spec.stallAngle * 0.7): number {
  const freeAngle = Math.atan2(Math.abs(awR), -awF) / DEG;
  const want = freeAngle - targetAoaDeg;
  return clamp((want - spec.minAngle) / (spec.maxAngle - spec.minAngle), 0, 1);
}

export function apparentWind(state: BoatState, windFrom: number, windSpeed: number) {
  const sinH = Math.sin(state.heading);
  const cosH = Math.cos(state.heading);
  // World velocities (x east, z south).
  const windVx = -Math.sin(windFrom) * windSpeed;
  const windVz = Math.cos(windFrom) * windSpeed;
  const boatVx = state.u * sinH + state.v * cosH;
  const boatVz = -state.u * cosH + state.v * sinH;
  const ax = windVx - boatVx;
  const az = windVz - boatVz;
  // Body components: forward = (sinH, -cosH), right = (cosH, sinH).
  const awF = ax * sinH - az * cosH;
  const awR = ax * cosH + az * sinH;
  return { awF, awR, speed: Math.hypot(awF, awR), angle: Math.atan2(-awR, -awF) };
}

export function computeSailForces(spec: YachtSpec, state: BoatState, controls: BoatControls, windFrom: number, windSpeed: number): SailForces {
  const aw = apparentWind(state, windFrom, windSpeed);
  const mainHoist = clamp(controls.mainHoist ?? 1, 0, 1);
  const jibHoist = clamp(controls.jibHoist ?? 1, 0, 1);
  const gennHoist = clamp(controls.gennakerHoist ?? 0, 0, 1);
  const awa = Math.abs(aw.angle);
  const main = sailForce(aw.awF, aw.awR, controls.mainSheet, spec.main, state.heel, spec.main.area * mainHoist);
  // The main blankets the jib when sailing almost dead downwind; a set gennaker steals the jib's wind.
  const jibShadow = (1 - 0.75 * smoothstep(140 * DEG, 170 * DEG, awa)) * (1 - 0.45 * gennHoist);
  const jib = sailForce(aw.awF, aw.awR, controls.jibSheet, spec.jib, state.heel, spec.jib.area * jibHoist * jibShadow);
  // Dead downwind the gennaker hides behind the main and collapses.
  const gennShadow = 1 - 0.6 * smoothstep(150 * DEG, 175 * DEG, awa) * mainHoist;
  const gennaker = sailForce(aw.awF, aw.awR, controls.gennakerSheet ?? 0.5, spec.gennaker, state.heel, spec.gennaker.area * gennHoist * gennShadow);
  // A board's rider can only hold so much: in a big gust the sail spills the rest.
  if (spec.board) {
    const f = Math.hypot(main.driveForce, main.sideForce);
    const k = Math.min(1, spec.board.maxSailForce / Math.max(1e-6, f));
    main.driveForce *= k;
    main.sideForce *= k;
  }

  // A reefed or half-lowered main has its centre of effort lower down.
  const mainCe = spec.main.ceHeight * (0.55 + 0.45 * mainHoist);
  // Hull and rig windage (a board has only its rider in the wind).
  const windage = 0.5 * RHO_AIR * 0.9 * (spec.board ? 0.7 : 3.2) * aw.speed;
  const forward = main.driveForce + jib.driveForce + gennaker.driveForce + windage * aw.awF;
  const side = main.sideForce + jib.sideForce + gennaker.sideForce + windage * aw.awR;
  const heelMoment =
    main.sideForce * (mainCe + 0.7) + jib.sideForce * (spec.jib.ceHeight + 0.7) + gennaker.sideForce * (spec.gennaker.ceHeight + 0.7);
  const yawMoment = main.sideForce * spec.main.ceX + jib.sideForce * spec.jib.ceX + gennaker.sideForce * spec.gennaker.ceX;
  return { forward, side, heelMoment, yawMoment, main, jib, gennaker, apparent: { speed: aw.speed, angle: aw.angle } };
}

/**
 * Pitch moment from the sails, N·m, bow-up positive (feeds buoyancy.ts). Each sail is taken at its
 * own centre of effort:
 * - its drive pulls high up while the hull's drag holds the boat back low down, which tips the bow
 *   down (less when heeled, because the rig then leans and its centre of effort is lower);
 * - head sails pull a little upward (JIB_LIFT_TILT, GENNAKER_LIFT_TILT) far forward: lifts the bow;
 * - a heeled sail's force stands square to the leaning mast, so it also presses down a bit
 *   (sin heel of the side force) at its centre of effort.
 */
export function sailPitchMoment(spec: YachtSpec, f: SailForces, c: Pick<BoatControls, "mainHoist">, heel: number): number {
  const cosHeel = Math.cos(heel);
  const sinHeel = Math.sin(heel);
  // The hull's drag acts on the wetted hull, a little below the waterline.
  const dragDepth = 0.6 * (spec.hullDepth ?? 0.42);
  const one = (r: SailResult, ceHeight: number, ceX: number, tilt: number) => {
    const drive = -r.driveForce * (ceHeight * cosHeel + dragDepth);
    const lift = Math.hypot(r.driveForce, r.sideForce) * Math.sin(tilt) * ceX;
    const press = -r.sideForce * sinHeel * ceX;
    return drive + lift + press;
  };
  const mainCe = spec.main.ceHeight * (0.55 + 0.45 * clamp(c.mainHoist ?? 1, 0, 1));
  // A windsurf rider leans back against the rig and carries most of its pull through the body.
  const rider = spec.board ? 0.3 : 1;
  return rider * (
    one(f.main, mainCe, spec.main.ceX, 0) +
    one(f.jib, spec.jib.ceHeight, spec.jib.ceX, JIB_LIFT_TILT) +
    one(f.gennaker, spec.gennaker.ceHeight, spec.gennaker.ceX, GENNAKER_LIFT_TILT)
  );
}

/**
 * Righting arm GZ (m) for a heel angle. A monohull's stability fades and vanishes near 125°.
 * A catamaran is very stiff until the windward hull lifts out of the water; after that the whole
 * weight hangs on the leeward hull and the arm shrinks as it heels more, and past about 70° it turns
 * negative: the boat goes over (see CAPSIZE_HEEL).
 */
export function rightingArm(spec: YachtSpec, heel: number): number {
  const a = Math.abs(heel);
  if (spec.hulls === 2) {
    const half = (spec.hullSpacing ?? spec.beam * 0.8) / 2;
    const flying = half * Math.cos(a) - 0.45 * Math.sin(a);
    return Math.sign(heel) * Math.min(spec.gm * Math.sin(a), flying);
  }
  const gz = spec.gm * Math.sin(a) * (1 - Math.pow(a / (125 * DEG), 2) * 0.9);
  // A board's rider hangs out on the boom (zero for every other yacht).
  return Math.sign(heel) * gz + hikingArm(spec, heel);
}

/** How far auto-trim and bots ease the main when the boat heels too much (0 .. ~0.5 of the sheet). */
export function depowerEase(spec: YachtSpec, heel: number): number {
  if (spec.board) {
    // A windsurfer opens the sail early and a long way.
    return clamp((Math.abs(heel) - (spec.depowerHeelDeg ?? 12) * DEG) / (10 * DEG), 0, 1) * 0.6;
  }
  if (spec.hulls === 2) {
    // A catamaran crew eases hard as soon as a hull flies, or it would go over.
    return clamp((Math.abs(heel) - (spec.depowerHeelDeg ?? 6) * DEG) / (8 * DEG), 0, 1) * 0.55;
  }
  return clamp((Math.abs(heel) - (spec.depowerHeelDeg ?? 22) * DEG) / (15 * DEG), 0, 1) * 0.35;
}

/**
 * Roll damping from the sails, N·m·s/rad. When the boat rolls, the sails swing sideways through the
 * air high above the deck, which changes their angle of attack and makes a force against the roll,
 * like a huge paddle. That is why a yacht with its sails up rolls far less than one under motor.
 * From thin-airfoil theory: 1/2 rho_air V_aw (dCL/dalpha) sum(area * lever^2).
 */
export function sailRollDamping(spec: YachtSpec, c: Pick<BoatControls, "mainHoist" | "jibHoist" | "gennakerHoist">, awSpeed: number): number {
  const lever = (sail: SailSpec, hoist: number) => sail.area * clamp(hoist, 0, 1) * (sail.ceHeight + 0.7) ** 2;
  const sum = lever(spec.main, c.mainHoist ?? 1) + lever(spec.jib, c.jibHoist ?? 1) + lever(spec.gennaker, c.gennakerHoist ?? 0);
  return 0.5 * RHO_AIR * SAIL_LIFT_SLOPE * Math.max(0, awSpeed) * sum;
}

/**
 * Water's roll damping on the hull and keel, N·m·s/rad, as a share of critical damping: a little
 * at rest, more with speed (the keel works like a wing against the roll).
 */
export function hullRollDamping(spec: YachtSpec, speed: number): number {
  const stiffness = spec.mass * G * (rightingArm(spec, 10 * DEG) / Math.sin(10 * DEG));
  const inertia = spec.mass * rollGyradius(spec) ** 2;
  return 2 * (0.12 + 0.025 * Math.min(Math.abs(speed), 8)) * Math.sqrt(stiffness * inertia);
}

export interface StepExtras {
  /** Extra forward force from wave slopes (surfing), N. */
  waveForce?: number;
  /** Sideways push from the waves, N (+ = to starboard). */
  waveSway?: number;
  /** Turning moment from the waves, N·m (+ = bow to starboard). See seaway.ts. */
  waveYaw?: number;
  /**
   * How much of the hull is in the water: 1 = floating normally, 0 = flying clear of a crest.
   * Every water force (hull drag, keel, rudder, motor, water damping) scales with it, so a boat
   * in the air only feels the wind and keeps its momentum. Default 1.
   */
  wet?: number;
}

/**
 * Wave-making drag as a share of the boat's weight at Froude number `froude`.
 * A displacement hull makes a bow and a stern wave as long as the hull near hull speed (Fn ~ 0.4);
 * past that it has to climb its own bow wave, and the drag rises like a wall. Planing and slim
 * catamaran hulls (waveDragCap) get a soft cap instead and can go much faster.
 */
export function waveDragShare(spec: YachtSpec, froude: number): number {
  const f = Math.abs(froude);
  if (spec.waveDragCap) {
    const raw = 7.3 * Math.pow(f, 6);
    return (raw * spec.waveDragCap) / (raw + spec.waveDragCap);
  }
  const over = Math.max(0, f - 0.4);
  return 7.3 * Math.pow(f, 6) + 90 * over * over;
}

/** Hull speed of a displacement yacht, m/s (Froude number 0.4, about 1.34·√LWL in feet and knots). */
export function hullSpeed(spec: YachtSpec): number {
  return 0.4 * Math.sqrt(G * spec.lwl);
}

/** Heel past which a boat is capsized, rad: a catamaran on its side, a monohull with its mast in the water. */
export function capsizeHeel(spec: YachtSpec): number {
  return (spec.hulls === 2 ? 78 : 98) * DEG;
}

/** Sails that make no force (a capsized boat's sails lie in the water). */
function deadSail(): SailResult {
  return { angle: 0, aoa: 0, state: "luffing", driveForce: 0, sideForce: 0 };
}

/**
 * A capsized boat lies on its side with the sails in the water: no drive, lots of drag, it slowly
 * drifts downwind and turns its bow away from the wind. Only the crew can right it (capsize.ts).
 */
function stepCapsized(s: BoatState, windFrom: number, windSpeed: number, dt: number): SailForces {
  const side = s.heel >= 0 ? 1 : -1;
  // The mast and sails float, so it settles at about 90° and stays there.
  s.heelRate += ((side * 90 * DEG - s.heel) * 6 - s.heelRate * 4) * dt;
  s.heel = clamp(s.heel + s.heelRate * dt, -110 * DEG, 110 * DEG);
  const k = Math.exp(-1.2 * dt);
  s.u *= k;
  s.v *= k;
  s.yawRate *= Math.exp(-2 * dt);
  // Wind drift on the hull bottom: about 4% of the wind speed.
  const drift = windSpeed * 0.04;
  const dx = -Math.sin(windFrom) * drift;
  const dz = Math.cos(windFrom) * drift;
  const sinH = Math.sin(s.heading);
  const cosH = Math.cos(s.heading);
  s.x += (s.u * sinH + s.v * cosH + dx) * dt;
  s.z += (-s.u * cosH + s.v * sinH + dz) * dt;
  s.heading = wrapPi(s.heading + s.yawRate * dt);
  return {
    forward: 0,
    side: 0,
    heelMoment: 0,
    yawMoment: 0,
    main: deadSail(),
    jib: deadSail(),
    gennaker: deadSail(),
    apparent: { speed: windSpeed, angle: wrapPi(windFrom - s.heading) },
  };
}

/** Advance the boat by `dt` seconds. Returns the sail forces used for this step. */
export function stepBoat(spec: YachtSpec, s: BoatState, c: BoatControls, windFrom: number, windSpeed: number, dt: number, extras: StepExtras = {}): SailForces {
  if (s.capsized) return stepCapsized(s, windFrom, windSpeed, dt);
  const sail = computeSailForces(spec, s, c, windFrom, windSpeed);
  const m = spec.mass;
  const speed = Math.hypot(s.u, s.v);
  // 0 = in the air off a crest, 1 = floating. Water forces fade out as the hull leaves the water.
  const wet = clamp(extras.wet ?? 1, 0, 1);

  // Hull resistance: skin friction plus wave-making drag that climbs steeply near hull speed.
  const froude = Math.abs(s.u) / Math.sqrt(G * spec.lwl);
  const friction = 0.5 * RHO_WATER * spec.wettedArea * 0.0042 * s.u * Math.abs(s.u);
  const waveDrag = waveDragShare(spec, froude) * m * G * Math.sign(s.u);
  const heelDrag = 1 + 0.6 * Math.sin(Math.abs(s.heel)); // heeled hulls drag more
  const asternDrag = s.u < 0 ? 2.5 : 1; // a blunt transom pushes a lot of water going backwards
  let fwd = sail.forward - (friction + waveDrag) * heelDrag * asternDrag * wet + (extras.waveForce ?? 0) * wet;

  // Keel: lifting foil against leeway, plus cross-flow drag that matters at low speed.
  const keelAngle = Math.atan2(s.v, Math.max(Math.abs(s.u), 0.3));
  const keelClAlpha = 4.6;
  const keelStall = 16 * DEG;
  const keelAoa = clamp(keelAngle, -keelStall, keelStall);
  const keelEff = Math.cos(s.heel) * wet;
  const keelLift = -0.5 * RHO_WATER * spec.keelArea * keelClAlpha * Math.sin(keelAoa) * speed * speed * keelEff;
  const crossFlow = -0.5 * RHO_WATER * 2.2 * 1.0 * s.v * Math.abs(s.v) * wet;
  let side = sail.side + keelLift + crossFlow - 60 * s.v * wet + (extras.waveSway ?? 0) * wet;
  fwd -= Math.abs(keelLift) * Math.abs(Math.sin(keelAoa)) * 0.25; // induced drag from leeway

  // Motor thrust. Going ahead, the propeller blows water over the rudder (prop wash), so the
  // rudder still steers at low speed. Wash speed² comes from actuator-disc theory (T = ½ρA·Vw²)
  // with only part of the rudder in the jet. Going astern the jet points away from the rudder.
  let washV2 = 0;
  if (c.motorOn) {
    // A propeller out of the water pushes nothing.
    const thrust = clamp(c.throttle, -1, 1) * spec.motorThrust * (c.throttle < 0 ? 0.6 : 1) * wet;
    fwd += thrust;
    if (thrust > 0) washV2 = ((2 * thrust) / (RHO_WATER * PROP_DISC_AREA)) * WASH_ON_RUDDER;
  }

  // Rudder.
  // Sideways water speed at the rudder. The hull in front straightens the flow (ship-manoeuvring
  // models call it the flow-straightening factor), so the rudder sees only part of the cross-flow
  // and keeps biting while the boat turns.
  const FLOW_STRAIGHTENING = 0.5;
  const rudderLocalV = (s.v + s.yawRate * spec.rudderX) * FLOW_STRAIGHTENING;
  const direction = s.u >= -0.05 ? 1 : -1;
  // The prop wash adds straight-back flow over the rudder, which makes the side-slip angle smaller.
  const axialFlow = direction > 0 ? Math.sqrt(s.u * s.u + washV2) : Math.abs(s.u);
  const flowAngle = Math.atan2(rudderLocalV, Math.max(axialFlow, 0.3));
  const rudderStall = 24 * DEG;
  const rudderAoa = clamp(c.rudder * direction + flowAngle, -rudderStall * 1.3, rudderStall * 1.3);
  const rudderCl = 4.0 * Math.sin(clamp(rudderAoa, -rudderStall, rudderStall)) * (Math.abs(rudderAoa) > rudderStall ? 0.65 : 1);
  // Heeled hard, the rudder tilts and sucks air down from the surface (ventilation), so it loses grip:
  // with strong weather helm the boat rounds up into the wind (a broach).
  const absHeel = Math.abs(s.heel);
  const rudderGrip = Math.cos(absHeel) ** 2 * (1 - 0.7 * smoothstep(32 * DEG, 55 * DEG, absHeel)) * wet;
  const rudderQ = 0.5 * RHO_WATER * spec.rudderArea * (speed * speed + washV2) * rudderGrip;
  const rudderSide = -rudderQ * rudderCl * direction;
  side += rudderSide;
  fwd -= Math.abs(rudderSide) * Math.abs(Math.sin(c.rudder)) * 0.5;

  // Yaw: rudder, sail balance, heel-induced weather helm, and hull damping.
  const heelHelm = -sail.forward * 0.9 * Math.sin(s.heel);
  const keelMoment = keelLift * 0.25;
  // Hull turning resistance: a linear part, plus cross-flow drag of the hull and keel swinging
  // sideways through the water, which grows with the turn rate squared and stops a fast spin.
  // Tuned on the 1.9 t Cruiser 25; lighter, smaller hulls push less water aside when they turn.
  const hullScale = Math.pow(m / 1900, 0.75);
  // In the air there is only a little damping from the wind on the rig.
  const yawDamp = (-(2500 + 2200 * speed) * s.yawRate - 16000 * s.yawRate * Math.abs(s.yawRate)) * hullScale * (0.03 + 0.97 * wet);
  const yawMoment = rudderSide * spec.rudderX + sail.yawMoment + heelHelm * wet + keelMoment + yawDamp + (extras.waveYaw ?? 0) * wet;

  // Heel.
  // Roll inertia from the hull, keel and tall rig, plus water that rolls with the hull (added mass).
  const ix = m * rollGyradius(spec) ** 2 * (1 + 0.15 * wet);
  // Form stability comes from the water, so a hull in the air has none (weight still hangs below).
  const righting = m * G * rightingArm(spec, s.heel) * (0.15 + 0.85 * wet);
  // Damping: water on the hull and keel, and the sails swinging through the air.
  const rollDamping = hullRollDamping(spec, speed) * (0.1 + 0.9 * wet) + sailRollDamping(spec, c, sail.apparent.speed);
  const heelDamp = -rollDamping * s.heelRate;
  const heelAcc = (sail.heelMoment - righting + heelDamp) / ix;

  // Integrate (semi-implicit Euler). Added mass makes the boat slower to accelerate sideways.
  // Added mass is water moving with the hull, so it is gone while the hull flies.
  const mSurge = m * (1 + 0.08 * wet);
  const mSway = m * (1 + 0.7 * wet);
  const iz = m * Math.pow(spec.loa * 0.32, 2) * 1.3;
  s.u += (fwd / mSurge + s.v * s.yawRate) * dt;
  s.v += (side / mSway - s.u * s.yawRate) * dt;
  s.yawRate += (yawMoment / iz) * dt;
  s.heelRate += heelAcc * dt;
  s.heel = clamp(s.heel + s.heelRate * dt, -100 * DEG, 100 * DEG);
  s.heading = wrapPi(s.heading + s.yawRate * dt);
  if (Math.abs(s.heel) > capsizeHeel(spec)) s.capsized = true;
  // Board only: the rider steers and air-strafes while flying (no-op for other yachts).
  boardAirStep(spec, s, c, wet, dt);

  const sinH = Math.sin(s.heading);
  const cosH = Math.cos(s.heading);
  s.x += (s.u * sinH + s.v * cosH) * dt;
  s.z += (-s.u * cosH + s.v * sinH) * dt;
  return sail;
}

/** Velocity made good toward the wind (positive = upwind). */
export function vmgToWind(s: BoatState, windFrom: number): number {
  const vx = s.u * Math.sin(s.heading) + s.v * Math.cos(s.heading);
  const vz = -s.u * Math.cos(s.heading) + s.v * Math.sin(s.heading);
  return vx * Math.sin(windFrom) - vz * Math.cos(windFrom);
}
