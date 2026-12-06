/*
Yacht designs: size, mass, sail areas, and foil sizes used by the physics and the 3D model.
Edit this file to tune a boat or add a new one. Copy an existing entry as a starting point
for a new yacht model.
*/

export interface SailSpec {
  area: number; // m²
  /** Height of the centre of effort above the waterline, m. */
  ceHeight: number;
  /** Fore/aft position of the centre of effort, m, forward is positive. */
  ceX: number;
  /** Sheeting angle range, degrees: fully trimmed .. fully eased. */
  minAngle: number;
  maxAngle: number;
  /** Angle of attack where the sail stalls, degrees. */
  stallAngle: number;
  maxLift: number;
  /** Drag of the sail cloth when flowing well (deep, full sails have more). Default 0.03. */
  profileDrag?: number;
  /** Extra drag that grows with lift squared. Default 0.045. */
  inducedDrag?: number;
  /** Extra drag while the sail flaps (flogging cloth). Default 0. */
  flogDrag?: number;
}

/**
 * Special rules for a windsurf-like board (sim/board.ts). Only a yacht with `board` set uses them.
 */
export interface BoardRules {
  /** Yaw rate the rider can twist the board to in the air at full steering, rad/s. */
  airTurnRate: number;
  /** Air strafe: speed gained per second of full turning in the air, m/s². */
  airAccel: number;
  /** Most speed one jump can add by air strafing, m/s. */
  maxAirGain: number;
  /** Righting arm of the rider hanging off the boom, m (on top of the board's own stability). */
  hikingArm: number;
  /** Most force the rider can hold on the rig, N: in a gust the rider lets the sail spill the rest. */
  maxSailForce: number;
  /** Share of the speed climbing a wave face that the board keeps when it leaves the crest (pops off). */
  pop: number;
  /** Seconds of holding the righting key to get back up after a fall. */
  rightingSeconds: number;
}

/** Ratings from 1 to 10 shown as bars in the boat shop. */
export interface YachtStats {
  speed: number;
  upwind: number;
  stability: number;
  handling: number;
}

export interface YachtSpec {
  id: string;
  name: string;
  /** One line for the boat shop card. */
  blurb: string;
  /** Price in coins in the boat shop. 0 = free starter boat. Keep in sync with backend/game/boats.py. */
  price: number;
  stats: YachtStats;
  /** 1 = monohull (default), 2 = catamaran. */
  hulls?: 1 | 2;
  /** Catamaran only: distance between the two hull centrelines, m. */
  hullSpacing?: number;
  /** Catamaran only: beam of one hull, m (`beam` is the whole boat). */
  hullBeam?: number;
  /**
   * Light planing hulls and slim catamaran hulls do not hit a "hull speed" wall. Wave drag is
   * softly capped at this fraction of the boat's weight. Leave out for normal displacement hulls.
   */
  waveDragCap?: number;
  /** Windsurf-like board: one sail, air control, soft landings, rider hiking (sim/board.ts). */
  board?: BoardRules;
  /** Heel, degrees, where auto-trim and bots start easing the main. Default 22. */
  depowerHeelDeg?: number;
  /** Hull paint and the stripe at the deck edge, as 0xRRGGBB. */
  hullColor: number;
  stripeColor: number;
  /** Depth of the hull body below the waterline, m (the keel hangs below this). Default 0.42. */
  hullDepth?: number;
  /** Length overall and waterline length, m. */
  loa: number;
  lwl: number;
  beam: number;
  mass: number; // kg
  /** Metacentric height, m: initial stability. */
  gm: number;
  /** Whole wetted surface, m²: canoe body plus both faces of keel and rudder. */
  wettedArea: number;
  keelArea: number; // m²
  rudderArea: number; // m²
  rudderX: number; // m, negative = aft of centre
  motorThrust: number; // N
  main: SailSpec;
  jib: SailSpec;
  /** Big, very full downwind sail flown from a bowsprit. */
  gennaker: SailSpec;
  // Geometry used by the 3D model, m
  freeboard: number;
  mastX: number; // forward of centre
  mastHeight: number; // above deck
  boomHeight: number; // above deck
  boomLength: number;
  jibFoot: number;
  forestayHeight: number; // above deck, where the jib head sits
  keelDepth: number; // below waterline
  bowspritLength: number; // how far the retractable bowsprit sticks out past the bow
  gennakerLuff: number; // luff length from bowsprit end to the halyard at the mast
  gennakerFoot: number;
}

export const FIRST_25: YachtSpec = {
  id: "cruiser25",
  name: "Cruiser 25",
  blurb: "Steady all-round cruiser. Forgiving and stiff: the boat to learn on.",
  price: 0,
  stats: { speed: 4, upwind: 5, stability: 8, handling: 7 },
  hullColor: 0xeeeeea,
  stripeColor: 0x2a4f86,
  loa: 7.6,
  lwl: 6.8,
  beam: 2.6,
  mass: 1900,
  gm: 1.15,
  wettedArea: 14,
  keelArea: 1.1,
  rudderArea: 0.34,
  rudderX: -3.3,
  motorThrust: 1300,
  main: { area: 15, ceHeight: 4.4, ceX: -0.35, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.45 },
  jib: { area: 11, ceHeight: 3.4, ceX: 2.0, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  // Asymmetric gennaker: lots of area and camber. Cannot be sheeted in tight (minAngle), so it only
  // works with the wind on the beam or further aft; closer to the wind it flogs and just drags.
  gennaker: {
    area: 34,
    ceHeight: 4.6,
    ceX: 3.0,
    minAngle: 34,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.09,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.8,
  mastX: 0.9,
  mastHeight: 9.6,
  boomHeight: 1.25,
  boomLength: 3.3,
  jibFoot: 2.9,
  forestayHeight: 8.3,
  keelDepth: 1.45,
  bowspritLength: 1.5,
  gennakerLuff: 9.2,
  gennakerFoot: 5.0,
};

/** Light planing sportboat: fast and lively, but tender (heels easily) and twitchy on the helm. */
export const SPORT_20: YachtSpec = {
  id: "sport20",
  name: "Sport 20",
  blurb: "Light, quick sportboat. Big gennaker, flies downwind, heels easily.",
  price: 0,
  stats: { speed: 6, upwind: 5, stability: 5, handling: 8 },
  // A light flat-bottomed sportboat starts to plane in a breeze instead of hitting hull speed.
  waveDragCap: 0.12,
  hullColor: 0x2b2f36,
  stripeColor: 0xe0e0e0,
  hullDepth: 0.3,
  loa: 6.1,
  lwl: 5.8,
  beam: 2.45,
  mass: 950,
  gm: 0.95,
  wettedArea: 9,
  keelArea: 0.75,
  rudderArea: 0.26,
  rudderX: -2.75,
  motorThrust: 650,
  main: { area: 14, ceHeight: 3.9, ceX: -0.3, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.5 },
  jib: { area: 8.5, ceHeight: 3.0, ceX: 1.6, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  gennaker: {
    area: 32,
    ceHeight: 4.0,
    ceX: 2.6,
    minAngle: 34,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.09,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.62,
  mastX: 0.6,
  mastHeight: 8.4,
  boomHeight: 1.0,
  boomLength: 3.0,
  jibFoot: 2.3,
  forestayHeight: 6.9,
  keelDepth: 1.55,
  bowspritLength: 1.6,
  gennakerLuff: 8.2,
  gennakerFoot: 4.6,
};

/**
 * One-design planing sportboat in the spirit of the popular 20-foot keelboats: a very light hull
 * with a deep bulb keel, three crew, a tall fractional rig and a huge gennaker on a retractable
 * bowsprit. Upwind it is just a quick little keelboat; downwind in a breeze it planes nearly as fast
 * as the catamaran, but heels and handles like a monohull.
 */
export const SPRINT_20: YachtSpec = {
  id: "sprint20",
  name: "Sprint 20",
  blurb: "Featherweight one-design sportboat. Planes downwind almost as fast as the cat.",
  price: 0,
  stats: { speed: 9, upwind: 6, stability: 6, handling: 8 },
  // Flat, light planing hull: once it is on the plane the wave drag hardly grows.
  waveDragCap: 0.045,
  depowerHeelDeg: 20,
  hullColor: 0x2f6db5,
  stripeColor: 0xf4f4f0,
  hullDepth: 0.24,
  loa: 6.15,
  lwl: 5.9,
  beam: 2.13,
  // Hull and bulb keel about 480 kg, plus three crew.
  mass: 720,
  gm: 1.15,
  wettedArea: 6.6,
  keelArea: 0.62,
  rudderArea: 0.25,
  rudderX: -2.8,
  motorThrust: 550,
  main: { area: 13.5, ceHeight: 4.0, ceX: -0.3, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.5 },
  jib: { area: 8, ceHeight: 3.0, ceX: 1.6, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  gennaker: {
    area: 36,
    ceHeight: 4.2,
    ceX: 2.8,
    minAngle: 32,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.08,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.58,
  mastX: 0.55,
  mastHeight: 8.8,
  boomHeight: 0.95,
  boomLength: 2.9,
  jibFoot: 2.2,
  forestayHeight: 7.0,
  keelDepth: 1.5,
  bowspritLength: 1.8,
  gennakerLuff: 8.6,
  gennakerFoot: 4.8,
};

/** Bigger offshore racer: powerful and fast upwind, heavier to turn and needs reefing early. */
export const RACER_30: YachtSpec = {
  id: "racer30",
  name: "Racer 30",
  blurb: "Powerful 30-foot racer. Strong upwind, heavier to throw around.",
  price: 0,
  stats: { speed: 6, upwind: 7, stability: 7, handling: 5 },
  hullColor: 0x8a1f2a,
  stripeColor: 0xf1efe8,
  hullDepth: 0.5,
  loa: 9.2,
  lwl: 8.5,
  beam: 3.05,
  mass: 3300,
  gm: 1.3,
  wettedArea: 20,
  keelArea: 1.55,
  rudderArea: 0.5,
  rudderX: -4.0,
  motorThrust: 2100,
  main: { area: 27, ceHeight: 5.6, ceX: -0.4, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.5 },
  jib: { area: 20, ceHeight: 4.3, ceX: 2.4, minAngle: 8, maxAngle: 70, stallAngle: 19, maxLift: 1.4 },
  gennaker: {
    area: 62,
    ceHeight: 5.8,
    ceX: 3.6,
    minAngle: 34,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.09,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.95,
  mastX: 1.1,
  mastHeight: 12.6,
  boomHeight: 1.45,
  boomLength: 4.1,
  jibFoot: 3.6,
  forestayHeight: 11.0,
  keelDepth: 1.95,
  bowspritLength: 1.8,
  gennakerLuff: 12.2,
  gennakerFoot: 6.4,
};

/** Planing skiff: very light, planes fast on a reach and downwind, but tender and needs a quick hand. */
export const SKIFF_18: YachtSpec = {
  id: "skiff18",
  name: "Skiff 18",
  blurb: "Featherweight planing skiff. Takes off on a reach, but tips easily.",
  price: 0,
  stats: { speed: 8, upwind: 5, stability: 3, handling: 9 },
  hullColor: 0xf2c230,
  stripeColor: 0x1b1f27,
  hullDepth: 0.22,
  waveDragCap: 0.07,
  depowerHeelDeg: 16,
  loa: 5.5,
  lwl: 5.2,
  beam: 2.1,
  mass: 470,
  gm: 1.25,
  wettedArea: 5.5,
  keelArea: 0.38,
  rudderArea: 0.24,
  rudderX: -2.5,
  motorThrust: 350,
  main: { area: 12, ceHeight: 3.6, ceX: -0.25, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.5 },
  jib: { area: 5.5, ceHeight: 2.7, ceX: 1.4, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  gennaker: {
    area: 26,
    ceHeight: 3.7,
    ceX: 2.4,
    minAngle: 34,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.09,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.5,
  mastX: 0.55,
  mastHeight: 7.6,
  boomHeight: 0.95,
  boomLength: 2.7,
  jibFoot: 1.8,
  forestayHeight: 6.2,
  keelDepth: 1.25,
  bowspritLength: 1.7,
  gennakerLuff: 7.4,
  gennakerFoot: 4.2,
};

/** Big grand-prix 40-footer: the fastest monohull upwind and in a breeze, slow to turn. */
export const RACER_40: YachtSpec = {
  id: "racer40",
  name: "Racer 40",
  blurb: "Grand-prix 40-footer. Fastest monohull upwind, takes a whole crew to turn.",
  price: 0,
  stats: { speed: 8, upwind: 9, stability: 9, handling: 3 },
  hullColor: 0x1d2b4f,
  stripeColor: 0xd8b25a,
  hullDepth: 0.55,
  waveDragCap: 0.16,
  loa: 12.2,
  lwl: 11.6,
  beam: 3.9,
  mass: 6800,
  gm: 1.55,
  wettedArea: 30,
  keelArea: 2.4,
  rudderArea: 0.8,
  rudderX: -5.4,
  motorThrust: 3800,
  main: { area: 56, ceHeight: 7.6, ceX: -0.5, minAngle: 2, maxAngle: 85, stallAngle: 21, maxLift: 1.55 },
  jib: { area: 42, ceHeight: 5.8, ceX: 3.2, minAngle: 8, maxAngle: 70, stallAngle: 19, maxLift: 1.45 },
  gennaker: {
    area: 135,
    ceHeight: 7.8,
    ceX: 4.6,
    minAngle: 34,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.7,
    profileDrag: 0.09,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 1.15,
  mastX: 1.5,
  mastHeight: 17.2,
  boomHeight: 1.7,
  boomLength: 5.6,
  jibFoot: 4.6,
  forestayHeight: 15.2,
  keelDepth: 2.7,
  bowspritLength: 2.2,
  gennakerLuff: 16.5,
  gennakerFoot: 8.6,
};

/**
 * Sport catamaran: two slim hulls joined by beams and a trampoline, daggerboards instead of a keel.
 * Very stiff (the crew sits far out on the windward hull), so it barely heels until the windward hull
 * lifts out of the water. Fastest on a reach; tacks slower than a monohull.
 */
export const CAT_20: YachtSpec = {
  id: "cat20",
  name: "Cat 20",
  blurb: "Sport catamaran. Two hulls, hardly heels, flies a hull and rockets on a reach.",
  price: 0,
  stats: { speed: 10, upwind: 6, stability: 9, handling: 4 },
  hulls: 2,
  hullSpacing: 2.3,
  hullBeam: 0.5,
  waveDragCap: 0.055,
  depowerHeelDeg: 6,
  hullColor: 0xf4f4f0,
  stripeColor: 0x0f8f8a,
  hullDepth: 0.32,
  loa: 6.1,
  lwl: 5.9,
  beam: 2.8,
  mass: 420,
  // Initial stiffness: each hull is far from the centre. rightingArm() caps it once a hull flies.
  gm: 11,
  wettedArea: 6,
  keelArea: 0.36,
  rudderArea: 0.3,
  rudderX: -2.8,
  motorThrust: 320,
  main: { area: 16.5, ceHeight: 4.2, ceX: -0.2, minAngle: 1, maxAngle: 85, stallAngle: 22, maxLift: 1.55 },
  jib: { area: 4.2, ceHeight: 2.8, ceX: 1.7, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  gennaker: {
    area: 21,
    ceHeight: 4.0,
    ceX: 2.6,
    minAngle: 30,
    maxAngle: 115,
    stallAngle: 30,
    maxLift: 1.65,
    profileDrag: 0.08,
    inducedDrag: 0.07,
    flogDrag: 0.5,
  },
  freeboard: 0.55,
  mastX: 0.55,
  mastHeight: 8.6,
  boomHeight: 0.55,
  boomLength: 2.6,
  jibFoot: 1.6,
  forestayHeight: 6.8,
  keelDepth: 0.9,
  bowspritLength: 1.2,
  gennakerLuff: 7.8,
  gennakerFoot: 4.0,
};

/**
 * Windsurf-style board for the arcade fans: one sail on a free-standing rig, a fin, and a rider who
 * hangs out on the boom. Tiny and light, so it pops off every wave crest; it turns in the air, an
 * S-turn in the air adds speed, it lands without slowing down, and it almost never falls over.
 * Jib and gennaker have zero area: it has only its one sail.
 */
export const WAVE_RIDER: YachtSpec = {
  id: "waverider",
  name: "Wave Rider",
  blurb: "Windsurf board for wave jumpers. One sail, flies off crests, S-turn in the air for speed.",
  price: 0,
  stats: { speed: 10, upwind: 8, stability: 10, handling: 10 },
  board: {
    airTurnRate: 2.4,
    airAccel: 6,
    maxAirGain: 4,
    hikingArm: 3.2,
    maxSailForce: 1400,
    pop: 0.9,
    rightingSeconds: 1,
  },
  waveDragCap: 0.02,
  depowerHeelDeg: 18,
  hullColor: 0xf7f7f2,
  stripeColor: 0xff5a1f,
  hullDepth: 0.07,
  loa: 2.5,
  lwl: 2.3,
  beam: 0.68,
  // Board 12 kg, rig 13 kg, rider 85 kg.
  mass: 110,
  gm: 0.35,
  wettedArea: 0.85,
  keelArea: 0.07,
  rudderArea: 0.06,
  rudderX: -1.0,
  motorThrust: 120,
  main: { area: 6.5, ceHeight: 2.3, ceX: -0.1, minAngle: 2, maxAngle: 90, stallAngle: 22, maxLift: 1.5 },
  jib: { area: 0, ceHeight: 1, ceX: 0, minAngle: 9, maxAngle: 70, stallAngle: 19, maxLift: 1.35 },
  gennaker: { area: 0, ceHeight: 1, ceX: 0, minAngle: 34, maxAngle: 115, stallAngle: 30, maxLift: 1.7 },
  freeboard: 0.1,
  mastX: 0.25,
  mastHeight: 4.6,
  boomHeight: 1.45,
  boomLength: 1.9,
  jibFoot: 0,
  forestayHeight: 0,
  keelDepth: 0.4,
  bowspritLength: 0,
  gennakerLuff: 0,
  gennakerFoot: 0,
};

export const YACHTS: YachtSpec[] = [FIRST_25, SPORT_20, SPRINT_20, SKIFF_18, RACER_30, CAT_20, RACER_40, WAVE_RIDER];

/** True for a two-hulled boat. */
export function isCatamaran(spec: YachtSpec): boolean {
  return spec.hulls === 2;
}

/** True when the yacht carries this sail at all (a windsurf board has no jib or gennaker). */
export function hasSail(spec: YachtSpec, sail: "jib" | "gennaker"): boolean {
  return spec[sail].area > 0;
}

export function yachtById(id: string): YachtSpec {
  return YACHTS.find((y) => y.id === id) ?? FIRST_25;
}
