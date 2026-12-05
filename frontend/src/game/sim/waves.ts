/*
Ocean wave set (sum of Gerstner waves) shared by the GPU ocean shader and CPU physics.
Wave heights and lengths follow the wind like a real wind sea (Pierson-Moskowitz spectrum, limited
by a 200 km fetch that grows to ~640 km in a 60-knot storm, see effectiveFetch), plus a low swell.
Edit this file to change sea state or wave shapes. The shader in
render/ocean.ts must use the same formula, so change both together.
*/

import { DEG, KNOT } from "./math";

export const WAVE_COUNT = 16;
const GRAVITY = 9.81;
/** Longest and shortest wavelength in the set, m. Shorter ripples are drawn only in the shader. */
const LONGEST = 240;
const SHORTEST = 2.2;
/**
 * Fetch: how far the wind has blown over open water, m. 200 km is a coastal sea (like the Baltic).
 * A short fetch stops a strong wind from building the huge waves of the open ocean.
 */
const FETCH = 200_000;
/** Above this wind (30 knots, in m/s) a storm is a big moving weather system with a longer fetch. */
const STORM_WIND = 30 * KNOT;
/** Wind at which the storm fetch is fully grown (60 knots, in m/s). */
const FULL_STORM_WIND = 60 * KNOT;
/** How many times longer the fetch is in a 60-knot storm than in normal weather. */
const STORM_FETCH_GAIN = 3.2;

/**
 * Fetch for a wind speed, m. Up to about 30 knots it is the coastal FETCH. A real storm is a weather
 * system hundreds of kilometres across that moves with its waves, so the sea grows over a much
 * longer effective fetch: in 60 knots it is about 640 km, which gives the 10-14 m storm seas of the
 * open ocean instead of a choppy 7 m.
 */
export function effectiveFetch(windSpeed: number): number {
  const t = Math.min(1, Math.max(0, (windSpeed - STORM_WIND) / (FULL_STORM_WIND - STORM_WIND)));
  return FETCH * (1 + (STORM_FETCH_GAIN - 1) * t * t);
}
/** A low, long swell from far away is almost always there, even with no wind. */
const SWELL_HS = 0.3;
const SWELL_PERIOD = 10;

export interface Wave {
  dirX: number;
  dirZ: number;
  k: number;
  amp: number;
  q: number;
  omega: number;
  phase: number;
}

/** Small seeded random generator, so the sea looks the same on every load and in tests. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Significant wave height (mean of the highest third of the waves), m, of a wind sea.
 * Fully grown sea (Pierson-Moskowitz): Hs = 0.0247 U^2. Limited by the fetch (JONSWAP):
 * Hs = 0.0016 U sqrt(F / g). The smaller one wins (blended smoothly). U = wind at 10 m, m/s.
 */
export function windSeaHeight(windSpeed: number): number {
  const u = Math.max(0, windSpeed);
  if (u < 0.01) return 0;
  const grown = 0.0247 * u * u;
  const fetchLimited = 0.0016 * u * Math.sqrt(effectiveFetch(u) / GRAVITY);
  return Math.pow(Math.pow(grown, -4) + Math.pow(fetchLimited, -4), -0.25);
}

/** Peak period of the wind sea, s: the period of the waves that carry the most energy. */
export function windSeaPeriod(windSpeed: number): number {
  const u = Math.max(0.5, windSpeed);
  const grown = 0.785 * u;
  const fetchLimited = (u / (3.5 * GRAVITY)) * Math.pow((GRAVITY * effectiveFetch(u)) / (u * u), 0.33);
  return Math.min(grown, fetchLimited);
}

export class WaveSet {
  waves: Wave[] = [];
  /** Wind speed the sea has grown for, m/s. */
  windSpeed = 6;
  /** Rough "how wild is the sea" index for foam and spray (1 at about 12 knots, MAX_SEA_STATE in a storm). */
  seaState = 1;
  /** Significant wave height of the whole sea (wind sea + swell), m. */
  hs = 0;
  /** Each wave's share of the wind sea spectrum (fixed), and its swell share. */
  private windShare: number[] = [];
  private swellShare: number[] = [];
  private tmp = { x: 0, y: 0, z: 0 };

  constructor(windFromDir: number, windSpeed = 6, seed = 7) {
    this.build(windFromDir, seed);
    this.setWind(windSpeed);
  }

  build(windFromDir: number, seed = 7) {
    // Waves travel downwind: toward windFromDir + PI. Wavelengths are spread evenly on a log scale
    // with some randomness, directions and phases at random, so the sea does not repeat.
    // Short waves spread wider. Heights come from the wind (setWind).
    const rand = mulberry32(seed);
    const travel = windFromDir + Math.PI;
    const raw: Wave[] = [];
    for (let i = 0; i < WAVE_COUNT; i++) {
      const f = i / (WAVE_COUNT - 1);
      const lambda = LONGEST * Math.pow(SHORTEST / LONGEST, f) * (0.9 + 0.2 * rand());
      const spread = (24 + 50 * f) * DEG;
      const angle = travel + (rand() * 2 - 1) * spread;
      const k = (2 * Math.PI) / lambda;
      raw.push({ dirX: Math.sin(angle), dirZ: -Math.cos(angle), k, amp: 0, q: 0, omega: Math.sqrt(GRAVITY * k), phase: rand() * Math.PI * 2 });
    }
    this.waves = raw;
    if (this.windShare.length) this.setWind(this.windSpeed);
  }

  /**
   * Grow the sea for a wind speed (m/s). Each wave gets the energy of its slice of the
   * Pierson-Moskowitz spectrum S(w) ~ w^-5 exp(-1.25 (wp/w)^4), scaled so the whole set has the
   * significant height windSeaHeight. A small swell is added to the long waves.
   */
  setWind(windSpeed: number) {
    this.windSpeed = Math.max(0, windSpeed);
    this.seaState = seaStateForWind(this.windSpeed);
    const wp = (2 * Math.PI) / windSeaPeriod(this.windSpeed);
    const ws = (2 * Math.PI) / SWELL_PERIOD;
    // Waves are evenly spaced in log(w), so each one stands for a frequency band about w wide.
    let windSum = 0;
    let swellSum = 0;
    this.windShare = this.waves.map((w) => {
      const e = Math.pow(w.omega, -4) * Math.exp(-1.25 * Math.pow(wp / w.omega, 4));
      windSum += e;
      return e;
    });
    this.swellShare = this.waves.map((w) => {
      const e = Math.exp(-Math.pow(Math.log(w.omega / ws) / 0.18, 2));
      swellSum += e;
      return e;
    });
    // Variance of the surface = Hs^2 / 16 = sum of amp^2 / 2.
    const windVar = (windSeaHeight(this.windSpeed) / 4) ** 2;
    const swellVar = (SWELL_HS / 4) ** 2;
    let total = 0;
    this.waves.forEach((w, i) => {
      const variance = (windVar * this.windShare[i]) / (windSum || 1) + (swellVar * this.swellShare[i]) / (swellSum || 1);
      w.amp = Math.sqrt(2 * variance);
      total += variance;
    });
    this.hs = 4 * Math.sqrt(total);
    this.updateSteepness();
  }

  private updateSteepness() {
    // Gerstner "choppiness": crests get sharper and troughs flatter. Sharper in a storm, but the
    // sum of q*k*amp stays below 1, so a crest never loops over itself.
    const limit = Math.min(0.9, 0.5 + this.seaState * 0.1);
    let slope = 0;
    for (const w of this.waves) slope += w.k * w.amp;
    const q = Math.min(1, limit / Math.max(1e-6, slope));
    for (const w of this.waves) w.q = q;
  }

  /** Gerstner displacement of a surface point that starts at (x, z). */
  displace(x: number, z: number, t: number, out: { x: number; y: number; z: number }) {
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (const w of this.waves) {
      const theta = w.k * (w.dirX * x + w.dirZ * z) - w.omega * t + w.phase;
      const c = Math.cos(theta);
      dx += w.q * w.amp * w.dirX * c;
      dz += w.q * w.amp * w.dirZ * c;
      dy += w.amp * Math.sin(theta);
    }
    out.x = dx;
    out.y = dy;
    out.z = dz;
  }

  /** Water surface height at world (x, z). Undoes the sideways Gerstner shift by iteration. */
  heightAt(x: number, z: number, t: number): number {
    const d = this.tmp;
    let px = x;
    let pz = z;
    for (let i = 0; i < 3; i++) {
      this.displace(px, pz, t, d);
      px = x - d.x;
      pz = z - d.z;
    }
    this.displace(px, pz, t, d);
    return d.y;
  }

  /**
   * Water level a hull "feels" at world (x, z): the wave pressure fades with depth like exp(-k * depth)
   * (short waves are only a skin on the sea), so a deep hull hardly feels the short chop.
   * `depth` = 0 gives heightAt.
   */
  pressureHeightAt(x: number, z: number, t: number, depth: number): number {
    if (depth <= 0) return this.heightAt(x, z, t);
    const d = this.tmp;
    let px = x;
    let pz = z;
    for (let i = 0; i < 3; i++) {
      this.displace(px, pz, t, d);
      px = x - d.x;
      pz = z - d.z;
    }
    let y = 0;
    for (const w of this.waves) {
      const theta = w.k * (w.dirX * px + w.dirZ * pz) - w.omega * t + w.phase;
      y += w.amp * Math.exp(-w.k * depth) * Math.sin(theta);
    }
    return y;
  }

  /** Packs waves into two vec4 arrays for the shader. */
  toUniforms(a: Float32Array, b: Float32Array) {
    this.waves.forEach((w, i) => {
      a.set([w.dirX, w.dirZ, w.k, w.amp], i * 4);
      b.set([w.q, w.omega, w.phase, 0], i * 4);
    });
  }
}

/** Highest sea state index: a full storm. */
export const MAX_SEA_STATE = 5;

/**
 * "How wild the sea looks" index for a wind speed in m/s (whitecaps, foam streaks, spray):
 * about 1 at 12 knots, MAX_SEA_STATE in a storm. Wave heights come from windSeaHeight instead.
 */
export function seaStateForWind(windSpeed: number): number {
  const fresh = Math.max(0.25, windSpeed / 6.2);
  if (windSpeed <= 12) return fresh;
  return Math.min(MAX_SEA_STATE, 12 / 6.2 + (windSpeed - 12) * 0.16);
}

/** 0 in normal weather, rising to 1 in a full storm: used for breaking crests and spindrift. */
export function stormFactor(seaState: number): number {
  const t = Math.min(1, Math.max(0, (seaState - 2.2) / 2.3));
  return t * t * (3 - 2 * t);
}
