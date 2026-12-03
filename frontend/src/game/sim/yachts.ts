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
  gennakerFoot: 4.6,
};

export const YACHTS: YachtSpec[] = [FIRST_25];
