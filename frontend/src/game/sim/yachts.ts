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

export interface YachtSpec {
  id: string;
  name: string;
  /** One line for the yacht picker. */
  blurb: string;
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
  wettedArea: number; // m²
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

/** Bigger offshore racer: powerful and fast upwind, heavier to turn and needs reefing early. */
export const RACER_30: YachtSpec = {
  id: "racer30",
  name: "Racer 30",
  blurb: "Powerful 30-foot racer. Fastest upwind, heavier to throw around.",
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

export const YACHTS: YachtSpec[] = [FIRST_25, SPORT_20, RACER_30];

export function yachtById(id: string): YachtSpec {
  return YACHTS.find((y) => y.id === id) ?? FIRST_25;
}
