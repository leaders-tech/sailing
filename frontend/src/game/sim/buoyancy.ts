/*
Hydrostatics: floats the hull on the waves with Archimedes' law. The hull is cut into vertical
columns (stations x side strips) from the real hull shape. Each frame the water height is sampled
over every column, the submerged part of each column gives a buoyant force, and the forces and their
moments move three rigid-body motions: heave (up/down), pitch, and extra roll from the waves.
Heel from boat.ts is an input, so a heeled hull immerses its lee side and rises instead of sinking.
Added mass and water damping only act on the wet part of the hull, so a hull that leaves a crest
falls with full gravity, and damping uses the speed relative to the moving water surface.
How wet the hull is (`wet`) and how hard it lands after a jump (`landing`) feed boat.ts and seaway.ts,
and an outside pitch moment from the sails (boat.ts sailPitchMoment) lets a pressed catamaran bury its
bows and pitchpole. A moving hull also gets dynamic lift (runningTrim): water hitting the bottom
pushes the bow up, so a fast boat runs level or slightly bow-up instead of digging in.
A board (YachtSpec.board) also pops off wave crests and its rider keeps the nose from burying.
Edit this file to change how the boat floats. Copy its test file when adding another hull model.
*/

import { hullBottomAt, hullOffsets, hullPressureDepth, hullShape, pitchGyradius, rollGyradius } from "./hull";
import { clamp, DEG, smoothstep } from "./math";
import type { YachtSpec } from "./yachts";

const RHO = 1025;
const G = 9.81;
/**
 * Dynamic pitch stiffness of a moving hull, as a share of 1/2 rho V² x waterplane area x length,
 * per radian. Tuned so a planing hull holds a few degrees bow-up against its sails' drive.
 */
const DYNAMIC_LIFT = 0.25;

/**
 * Running trim a moving hull settles to on flat water with no sails, rad bow-up, at Froude number
 * `froude`. A displacement hull near hull speed sits in the trough of its own bow and stern waves and
 * squats at the stern (about 2°). A planing hull climbs onto its bow wave and runs 4-5° bow-up
 * (the "hump"), flattening a little once fully planing. Slim catamaran hulls trim only a little.
 */
export function runningTrim(spec: YachtSpec, froude: number): number {
  const f = Math.abs(froude);
  if (spec.hulls !== 2 && !spec.waveDragCap) return 2.2 * DEG * smoothstep(0.2, 0.45, f);
  const max = spec.hulls === 2 ? 2 : 5;
  return max * DEG * smoothstep(0.25, 0.6, f) * (1 - 0.3 * smoothstep(1.1, 2, f));
}

export interface HullColumn {
  /** Column centre in the boat frame (x = starboard, z = aft), m. */
  x: number;
  z: number;
  /** Hull bottom and deck heights of the column, m (y = 0 is the design waterline). */
  bottom: number;
  top: number;
  /** Plan area of the column, m². */
  area: number;
}

/** Cut each hull into `stations` x (2 * `strips`) vertical columns (a catamaran has two hulls). */
export function buildHullColumns(spec: YachtSpec, stations = 10, strips = 4): HullColumn[] {
  const shape = hullShape(spec);
  const cols: HullColumn[] = [];
  for (const offset of hullOffsets(spec)) for (let i = 0; i < stations; i++) {
    const s = (i + 0.5) / stations;
    const b = shape.halfBeam(s);
    const dz = spec.loa / stations;
    for (let j = 0; j < strips; j++) {
      const u = (j + 0.5) / strips;
      const bottom = hullBottomAt(shape, s, u);
      const top = shape.sheer(s);
      for (const side of [-1, 1]) {
        cols.push({ x: offset + side * u * b, z: shape.z(s), bottom, top, area: (b / strips) * dz });
      }
    }
  }
  return cols;
}

export interface FloatState {
  heave: number;
  heaveVel: number;
  /** Bow-up pitch, rad. */
  pitch: number;
  pitchVel: number;
  /** Extra roll from the waves on top of the physics heel, rad (+ = starboard down). */
  roll: number;
  rollVel: number;
  /** Mean water level and water pitch under the hull at the last step (to know how fast the sea moves). */
  waterLevel: number;
  waterPitch: number;
  /** False until the first step has measured the water. */
  hasWater: boolean;
  /** 0 = flying clear of the water, 1 = floating normally (after the last step). */
  wet: number;
  /** Downward speed relative to the water when the hull landed during the last step, m/s (0 = no landing). */
  landing: number;
  /** Board only: fastest rise of the water under the hull while climbing this wave face, m/s. */
  rampVel?: number;
}

/** Steepest pitch the hull can reach, rad (past ~62° it pitchpoles, see capsize.ts). */
export const MAX_PITCH = 1.5;

export function createFloatState(): FloatState {
  return { heave: 0, heaveVel: 0, pitch: 0, pitchVel: 0, roll: 0, rollVel: 0, waterLevel: 0, waterPitch: 0, hasWater: false, wet: 1, landing: 0 };
}

/** Result of one hydrostatic evaluation, for tests and debugging. */
export interface HydroResult {
  force: number; // upward buoyancy, N
  pitchMoment: number; // bow-up moment about the boat origin, N·m
  rollMoment: number; // starboard-down moment, N·m
  volume: number; // submerged volume, m³
}

export class Hydrostatics {
  readonly columns: HullColumn[];
  readonly mass: number;
  /** Effective water density so the hull floats exactly on its design waterline at rest. */
  private rho: number;
  /** Fore/aft centre of gravity (= centre of buoyancy at rest), m. */
  private cgZ: number;
  /** Submerged volume at rest, m³: used to tell how wet the hull is. */
  private restVolume: number;
  private addedHeaveMass: number;
  private pitchInertia: number;
  private pitchStiffness: number;
  private waterplaneArea: number;
  private spec: YachtSpec;
  private addedPitchInertia: number;
  private pitchLever: number;
  private rollInertia: number;
  private heaveDamp: number;
  private rollDamp: number;
  private rollStiffness: number;
  /** Depth at which the hull feels the waves (short chop fades with depth), m. */
  readonly pressureDepth: number;
  /** Scales the wave roll moment so a long wave tilts the hull by its own slope (see constructor). */
  private waveRollGain: number;
  private sampleX: Float64Array;
  private sampleZ: Float64Array;
  private water: Float64Array;
  private flat: Float64Array;

  constructor(spec: YachtSpec, columns = buildHullColumns(spec)) {
    this.columns = columns;
    this.mass = spec.mass;
    this.spec = spec;
    this.pressureDepth = hullPressureDepth(spec);
    const n = columns.length;
    this.sampleX = new Float64Array(n);
    this.sampleZ = new Float64Array(n);
    this.water = new Float64Array(n);
    this.flat = new Float64Array(n);

    // Calibrate: the column model is rough, so scale its density to give the real displacement
    // at the design waterline, and put the CG over the centre of buoyancy so the boat floats level.
    this.rho = RHO;
    this.cgZ = 0;
    const rest = this.evaluate(createFloatState(), 0, new Float64Array(n));
    this.rho = spec.mass / Math.max(1e-6, rest.volume);
    this.cgZ = -rest.pitchMoment / (rest.force || 1);
    this.restVolume = rest.volume;

    // Stiffness from the waterplane gives sensible damping for each motion.
    let wpArea = 0;
    let wpPitch = 0;
    for (const c of columns) {
      if (c.bottom < 0 && c.top > 0) {
        wpArea += c.area;
        wpPitch += c.area * (c.z - this.cgZ) ** 2;
      }
    }
    let wpRoll = 0;
    for (const c of columns) if (c.bottom < 0 && c.top > 0) wpRoll += c.area * c.x * c.x;
    const kHeave = this.rho * G * wpArea;
    const kPitch = this.rho * G * wpPitch;
    this.pitchStiffness = kPitch;
    this.waterplaneArea = wpArea;
    // Real inertia: mass x radius of gyration squared, with the tall rig included, so a big yacht
    // pitches and rolls slowly. Added mass: water that moves with the hull. It only exists while
    // the hull is wet, so a hull thrown clear of a crest is just its own mass and falls with full gravity.
    this.addedHeaveMass = spec.mass * 1.0;
    this.pitchInertia = spec.mass * pitchGyradius(spec) ** 2;
    this.addedPitchInertia = this.pitchInertia * 0.8;
    this.rollInertia = spec.mass * rollGyradius(spec) ** 2 * 1.15;
    this.rollStiffness = spec.mass * G * spec.gm;
    // The column model turns a sloping sea into a roll moment through the waterplane (stiffness
    // rho g I_wp = m g BM), but a floating hull in a long wave only lines up with the wave's slope
    // (moment m g GM x slope). Scale the moment down to that; never up.
    this.waveRollGain = Math.min(1, this.rollStiffness / Math.max(1e-6, this.rho * G * wpRoll));
    // Damping (fractions of critical): a hull makes waves as it heaves and pitches, which takes a
    // lot of energy out. Roll damping on its own is small; the sails add much more (see step).
    this.heaveDamp = 2 * 0.4 * Math.sqrt(kHeave * (spec.mass + this.addedHeaveMass));
    this.rollDamp = 2 * 0.15 * Math.sqrt(this.rollStiffness * this.rollInertia);
    let lever = 0;
    for (const c of columns) lever += c.area * (c.z - this.cgZ) ** 2;
    this.pitchLever = lever;
  }

  /**
   * Buoyancy of the hull at a pose. `heel` is the physics heel; `water[i]` is the water height
   * over column i (same order as `columns`), in metres relative to the same level as heave.
   */
  evaluate(state: FloatState, heel: number, water: ArrayLike<number>): HydroResult {
    const roll = heel + state.roll;
    const cr = Math.cos(-roll);
    const sr = Math.sin(-roll);
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    let force = 0;
    let pitchMoment = 0;
    let rollMoment = 0;
    let volume = 0;
    const cols = this.columns;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      // Rotate both ends of the column: roll about z first, then pitch about x (same as the 3D model).
      const bx = c.x * cr - c.bottom * sr;
      const by0 = c.x * sr + c.bottom * cr;
      const by = by0 * cp - c.z * sp + state.heave;
      const bz = by0 * sp + c.z * cp;
      const tx = c.x * cr - c.top * sr;
      const ty0 = c.x * sr + c.top * cr;
      const ty = ty0 * cp - c.z * sp + state.heave;
      const tz = ty0 * sp + c.z * cp;
      const lo = Math.min(by, ty);
      const span = Math.max(Math.abs(ty - by), 0.05);
      const f = Math.min(1, Math.max(0, (water[i] - lo) / span));
      if (f <= 0) continue;
      const v = c.area * (c.top - c.bottom) * f;
      const fy = this.rho * G * v;
      // The buoyant force acts at the middle of the wet part of the column.
      const k = by <= ty ? f * 0.5 : 1 - f * 0.5;
      const px = bx + (tx - bx) * k;
      const pz = bz + (tz - bz) * k;
      force += fy;
      volume += v;
      pitchMoment += -pz * fy;
      rollMoment += -px * fy;
    }
    return { force, pitchMoment, rollMoment, volume };
  }

  /**
   * Where to sample the water for each column, in world coordinates, for a boat at (x, z)
   * with the given heading (radians clockwise from north, bow toward -z at heading 0).
   */
  samplePoints(state: FloatState, heel: number, x: number, z: number, heading: number): { xs: Float64Array; zs: Float64Array } {
    const roll = heel + state.roll;
    const cr = Math.cos(-roll);
    const sr = Math.sin(-roll);
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    const ch = Math.cos(-heading);
    const sh = Math.sin(-heading);
    this.columns.forEach((c, i) => {
      // Column point at the design waterline, rotated like the hull.
      const lx = c.x * cr;
      const ly = c.x * sr;
      const lz = ly * sp + c.z * cp;
      this.sampleX[i] = x + lx * ch + lz * sh;
      this.sampleZ[i] = z - lx * sh + lz * ch;
    });
    return { xs: this.sampleX, zs: this.sampleZ };
  }

  /**
   * Advance the float motion by dt seconds. Samples the water once, then integrates in small steps.
   * `waterHeight(x, z, depth)` gives the sea surface height at a world point, as felt at `depth`
   * below the surface (WaveSet.pressureHeightAt); a plain (x, z) function works too. `extraPitch` is an outside
   * pitch moment, N·m, bow-up positive (the sails' drive pushes the bow down). `rigRollDamping` is
   * extra roll damping from the sails, N·m·s/rad (boat.ts sailRollDamping). `speed` is the boat's
   * forward speed through the water, m/s: it gives the hull dynamic lift toward its running trim.
   */
  step(
    state: FloatState,
    heel: number,
    x: number,
    z: number,
    heading: number,
    waterHeight: (x: number, z: number, depth: number) => number,
    dt: number,
    extraPitch = 0,
    rigRollDamping = 0,
    speed = 0,
  ) {
    const { xs, zs } = this.samplePoints(state, heel, x, z, heading);
    const water = this.water;
    const cols = this.columns;
    let mean = 0;
    let areaSum = 0;
    let slope = 0;
    for (let i = 0; i < water.length; i++) {
      water[i] = waterHeight(xs[i], zs[i], this.pressureDepth);
      mean += water[i] * cols[i].area;
      areaSum += cols[i].area;
    }
    mean /= areaSum;
    // Fit a fore/aft slope through the water heights: the pitch the sea "wants" (bow-up +).
    for (let i = 0; i < water.length; i++) slope += cols[i].area * (cols[i].z - this.cgZ) * (water[i] - mean);
    const waterPitch = Math.atan(-slope / this.pitchLever);
    // How fast the water under the hull rises and tilts. Damping works against motion relative
    // to the water, so the hull rides the waves instead of lagging behind them.
    let waterVel = 0;
    let waterPitchVel = 0;
    if (state.hasWater && dt > 0) {
      waterVel = (mean - state.waterLevel) / dt;
      waterPitchVel = (waterPitch - state.waterPitch) / dt;
    }
    state.waterLevel = mean;
    state.waterPitch = waterPitch;
    state.hasWater = true;
    // A board pops off crests: climbing a wave face lifts it, and when the face ends it keeps most
    // of that upward speed instead of sticking to the water, so it takes off (only for boards).
    const pop = this.spec.board?.pop ?? 0;
    if (pop > 0 && dt > 0) {
      const ramp = state.rampVel ?? 0;
      if (waterVel > ramp) state.rampVel = waterVel;
      else if (ramp > 0.5 && waterVel < ramp * 0.3 && state.wet > 0.3) {
        state.heaveVel = Math.max(state.heaveVel, ramp * pop);
        state.rampVel = 0;
      } else state.rampVel = ramp * Math.exp(-dt / 1.5);
    }

    // Dynamic lift: water hitting the moving bottom holds the hull near its running trim, like a
    // wing. Its stiffness grows with speed squared, so it balances the sails' drive, which also grows.
    const u = Math.max(0, speed);
    const trim = runningTrim(this.spec, u / Math.sqrt(G * this.spec.lwl));
    const kDyn = DYNAMIC_LIFT * 0.5 * RHO * u * u * this.waterplaneArea * this.spec.loa;
    // Hull waves and the planing bottom also damp the pitching more at speed.
    const pitchDamp = 2 * 0.4 * Math.sqrt((this.pitchStiffness + kDyn) * (this.pitchInertia + this.addedPitchInertia));

    const flat = this.flat.fill(mean);
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    const weight = this.mass * G;
    state.landing = 0;
    for (let n = 0; n < steps; n++) {
      const wet = this.evaluate(state, heel, water);
      // boat.ts already handles the calm-water righting moment of the heel, so only the
      // difference made by the waves rolls the hull here, plus a spring back to the physics heel.
      const calm = this.evaluate(state, heel, flat);
      // 0 = flying clear of the water, 1 = floating normally (more when pushed under).
      const wetness = Math.min(1.5, wet.volume / this.restVolume);
      const heaveMass = this.mass + this.addedHeaveMass * Math.min(1, wetness);
      const pitchInertia = this.pitchInertia + this.addedPitchInertia * Math.min(1, wetness);
      const heaveDrag = this.heaveDamp * Math.min(1, wetness) * (state.heaveVel - waterVel);
      const pitchDrag = pitchDamp * Math.min(1, wetness) * (state.pitchVel - waterPitchVel);
      // Pitch relative to the water. Once the bow is buried deep (the deck goes under) the bottom
      // no longer lifts it, so a boat that stuffs its bow into a wave can still pitchpole.
      const rel = state.pitch - waterPitch;
      const bowLift = kDyn * clamp(trim - rel, -10 * DEG, 10 * DEG) * (this.spec.board ? 1 : 1 - smoothstep(15 * DEG, 30 * DEG, -rel));
      const heaveAcc = (wet.force - weight - heaveDrag) / heaveMass;
      const gravityPitch = Math.cos(state.pitch) * this.cgZ * weight;
      // The sails' push only tips the hull while the water holds it back.
      // A board's rider keeps it level with the water under it with the feet, even in the air.
      const riderPitch = this.spec.board ? -pitchInertia * (16 * rel + 5 * (state.pitchVel - waterPitchVel)) : 0;
      const pitchAcc = (wet.pitchMoment + gravityPitch - pitchDrag + (extraPitch + bowLift) * Math.min(1, wetness) + riderPitch) / pitchInertia;
      const rollAcc =
        ((wet.rollMoment - calm.rollMoment) * this.waveRollGain - this.rollStiffness * state.roll - (this.rollDamp + rigRollDamping) * state.rollVel) / this.rollInertia;
      // A hull that was flying and touches the water again has landed: remember how hard.
      if (state.wet < 0.15 && wetness >= 0.15) state.landing = Math.max(state.landing, waterVel - state.heaveVel);
      state.wet = Math.min(1, wetness);
      state.heaveVel += heaveAcc * h;
      state.pitchVel += pitchAcc * h;
      state.rollVel += rollAcc * h;
      state.heave = Math.min(25, Math.max(-25, state.heave + state.heaveVel * h));
      state.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, state.pitch + state.pitchVel * h));
      if (Math.abs(state.pitch) >= MAX_PITCH) state.pitchVel = 0;
      state.roll = Math.min(0.5, Math.max(-0.5, state.roll + state.rollVel * h));
    }
  }
}
