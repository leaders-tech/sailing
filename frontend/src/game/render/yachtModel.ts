/*
Procedural 3D yacht: hull, deck, cabin, keel, rudder, rig, and sails whose shape follows
the physics (sail angle, fullness, luffing flutter, boom swing on gybes). The main lowers onto the
boom in folds, the jib rolls up around the forestay, and the gennaker is a cloth (gennakerCloth.ts).
A catamaran gets two hulls, beams, a trampoline, daggerboards and twin rudders instead of the
cabin, cockpit and keel. A windsurf board uses BoardModel (boardModel.ts) via createBoatModel.
Edit this file to change how the boat looks. Boat size comes from sim/yachts.ts.

Local frame: x = starboard, y = up, z = aft (the bow points to -z). y = 0 is the waterline.
*/

import * as THREE from "three";
import type { SailResult } from "../sim/boat";
import { BoardModel } from "./boardModel";
import { GennakerCloth, type GennakerGeometry } from "./gennakerCloth";
import { makeTranslucent } from "./translucent";
import { hullOffsets, hullShape, sectionPoint, type HullShape } from "../sim/hull";
import { clamp, DEG, smoothstep } from "../sim/math";
import { isCatamaran, type YachtSpec } from "../sim/yachts";

const HULL_STATIONS = 48;
const SECTION_POINTS = 12;

// Cockpit: a recessed well with side seats and low coamings, cut into the aft deck.
// Station indices (out of HULL_STATIONS) and side fractions of the local half-beam.
const COCKPIT_FIRST = 32;
const COCKPIT_LAST = 44;
const COAMING_OUT = 0.76;
const COAMING_IN = 0.7;
const SEAT_IN = 0.42;
const COAMING_UP = 0.16;
const SEAT_DOWN = 0.3;
const FLOOR_DOWN = 0.58;

type DeckLevel = "deck" | "coaming" | "seat" | "floor";

/** Deck surface height at station s, side fraction u, for a given level. */
function deckLevelY(shape: HullShape, s: number, u: number, level: DeckLevel): number {
  const edge = shape.sheer(s) - 0.01;
  if (level === "deck") return edge + 0.06 * (1 - u * u); // slight camber
  if (level === "coaming") return edge + COAMING_UP;
  if (level === "seat") return edge - SEAT_DOWN;
  return edge - FLOOR_DOWN;
}

// Columns across the deck from the starboard edge (u = 1) to the centreline. Repeated u values
// with different levels make vertical walls (coaming sides, seat fronts).
const HALF_COLUMNS: [number, DeckLevel][] = [
  [1, "deck"],
  [0.9, "deck"],
  [COAMING_OUT, "deck"],
  [COAMING_OUT, "coaming"],
  [COAMING_IN, "coaming"],
  [COAMING_IN, "seat"],
  [SEAT_IN, "seat"],
  [SEAT_IN, "floor"],
  [0, "floor"],
];
const DECK_COLUMNS: [number, DeckLevel][] = [
  ...HALF_COLUMNS,
  ...HALF_COLUMNS.slice(0, -1)
    .reverse()
    .map(([u, l]) => [-u, l] as [number, DeckLevel]),
];

export function buildHull(spec: YachtSpec, hullColor?: number): THREE.BufferGeometry {
  const shape = hullShape(spec);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cols = SECTION_POINTS * 2 + 1;
  // Kept a touch below pure white, so the sun can still shade a white hull.
  const white = new THREE.Color(hullColor ?? spec.hullColor);
  const stripe = new THREE.Color(spec.stripeColor);
  const antifoul = new THREE.Color(0.12, 0.14, 0.2);
  const colourAt = (s: number, y: number) => {
    if (y > 0.08 && y < 0.14) return stripe;
    if (y < 0.06) return antifoul;
    // The hull has only a few points up each side, so a deck-edge stripe would smear down the
    // whole topside. Keep the topsides one colour; the stripe sits at the waterline (boot top).
    return white;
  };
  const sectionXY = (s: number, j: number) => {
    const side = j < SECTION_POINTS ? 1 : -1;
    const t = j <= SECTION_POINTS ? j / SECTION_POINTS : (2 * SECTION_POINTS - j) / SECTION_POINTS;
    const p = sectionPoint(shape, s, t);
    return { x: p.x * side, y: p.y };
  };
  for (let i = 0; i <= HULL_STATIONS; i++) {
    const s = i / HULL_STATIONS;
    for (let j = 0; j < cols; j++) {
      const p = sectionXY(s, j);
      positions.push(p.x, p.y, shape.z(s));
      const c = colourAt(s, p.y);
      colors.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < HULL_STATIONS; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + cols;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // Transom: its own vertices (so its edge stays sharp), closed at the top by the deck camber line.
  const tz = shape.z(1);
  const loop: { x: number; y: number }[] = [];
  for (let j = 0; j < cols; j++) loop.push(sectionXY(1, j));
  const b1 = shape.halfBeam(1) * 0.995;
  for (let k = DECK_COLUMNS.length - 1; k >= 0; k--) {
    const u = DECK_COLUMNS[k][0];
    if (k > 0 && u === DECK_COLUMNS[k - 1][0]) continue;
    loop.push({ x: u * b1, y: deckLevelY(shape, 1, u, "deck") });
  }
  const centre = positions.length / 3;
  positions.push(0, (shape.sheer(1) + shape.bottom(1)) / 2, tz);
  colors.push(white.r, white.g, white.b);
  for (const p of loop) {
    positions.push(p.x, p.y, tz);
    const c = colourAt(1, p.y);
    colors.push(c.r, c.g, c.b);
  }
  for (let k = 0; k < loop.length; k++) {
    indices.push(centre, centre + 1 + k, centre + 1 + ((k + 1) % loop.length));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The deck as one closed surface: cambered foredeck and side decks, and the cockpit cut into it
 * with coamings, seats and a floor. Built from rows (stations) and columns (side fractions);
 * repeated rows/columns form the vertical walls, so there are no gaps or overlapping boxes.
 */
export function buildDeck(spec: YachtSpec, cockpit = true): THREE.BufferGeometry {
  const shape = hullShape(spec);
  const levelColour: Record<DeckLevel | "wall", THREE.Color> = {
    deck: new THREE.Color(0xd9d4c7),
    coaming: new THREE.Color(0xeeeeea),
    seat: new THREE.Color(0x8a5a33),
    floor: new THREE.Color(0x6f4a2c),
    wall: new THREE.Color(0xe2ded4),
  };
  // Each row: station s and whether it is inside the cockpit.
  const rows: { s: number; inside: boolean }[] = [];
  for (let i = 0; i <= HULL_STATIONS; i++) {
    const s = i / HULL_STATIONS;
    if (!cockpit) rows.push({ s, inside: false });
    else if (i === COCKPIT_FIRST) rows.push({ s, inside: false }, { s, inside: true });
    else if (i === COCKPIT_LAST) rows.push({ s, inside: true }, { s, inside: false });
    else rows.push({ s, inside: i > COCKPIT_FIRST && i < COCKPIT_LAST });
  }
  const grid = rows.map(({ s, inside }) => {
    const b = shape.halfBeam(s) * 0.995;
    return DECK_COLUMNS.map(([u, level]) => {
      const lv: DeckLevel = inside ? level : "deck";
      return { p: new THREE.Vector3(u * b, deckLevelY(shape, s, u, lv), shape.z(s)), level: lv };
    });
  });
  const positions: number[] = [];
  const colors: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k++) colors.push(col.r, col.g, col.b);
  };
  for (let r = 0; r < grid.length - 1; r++) {
    const rowWall = rows[r].s === rows[r + 1].s;
    for (let c = 0; c < DECK_COLUMNS.length - 1; c++) {
      const a = grid[r][c];
      const b = grid[r][c + 1];
      const c2 = grid[r + 1][c];
      const d = grid[r + 1][c + 1];
      const colWall = DECK_COLUMNS[c][0] === DECK_COLUMNS[c + 1][0];
      const col = rowWall || colWall ? levelColour.wall : levelColour[a.level === b.level ? a.level : "deck"];
      tri(a.p, b.p, c2.p, col);
      tri(b.p, d.p, c2.p, col);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** A sail mesh made of a grid of vertices that is rebuilt every frame. */
export class SailMesh {
  mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private pos: Float32Array;
  readonly nu = 12;
  readonly nv = 16;

  constructor(material: THREE.Material) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.nu * this.nv * 3);
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let v = 0; v < this.nv; v++) {
      for (let u = 0; u < this.nu; u++) {
        uvs.push(u / (this.nu - 1), v / (this.nv - 1));
        if (u < this.nu - 1 && v < this.nv - 1) {
          const a = v * this.nu + u;
          idx.push(a, a + 1, a + this.nu, a + 1, a + this.nu + 1, a + this.nu);
        }
      }
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /**
   * row(fv, out) describes each horizontal row of the sail at height fraction fv: where the luff
   * point is, the chord length, the sail angle (+ = starboard), camber depth, flutter (0..1), and a
   * sideways offset (used for folds when the sail is lowered).
   */
  update(row: (fv: number, out: SailRow) => void, time: number) {
    const r: SailRow = { luff: new THREE.Vector3(), chord: 0, angle: 0, depth: 0, flutter: 0, lateral: 0 };
    for (let v = 0; v < this.nv; v++) {
      const fv = v / (this.nv - 1);
      r.lateral = 0;
      row(fv, r);
      const p = r.luff;
      const a = r.angle;
      const side = a >= 0 ? 1 : -1;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      // Leeward normal (horizontal).
      const nx = side * Math.cos(a);
      const nz = -side * Math.sin(a);
      const len = r.chord;
      for (let u = 0; u < this.nu; u++) {
        const fu = u / (this.nu - 1);
        // Camber peaks at about 40% of the chord.
        const camberShape = Math.pow(fu, 0.8) * Math.pow(1 - fu, 1.1) * 2.6;
        let off = camberShape * r.depth * len + r.lateral;
        if (r.flutter > 0) {
          off += Math.sin(time * 17 - fu * 9 + fv * 3) * r.flutter * 0.07 * len * fu * (1 - fv * 0.5);
        }
        const o = (v * this.nu + u) * 3;
        this.pos[o] = p.x + dx * len * fu + nx * off;
        this.pos[o + 1] = p.y;
        this.pos[o + 2] = p.z + dz * len * fu + nz * off;
      }
    }
    (this.geo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

interface SailRow {
  luff: THREE.Vector3;
  chord: number;
  angle: number;
  depth: number;
  flutter: number;
  lateral: number;
}

export interface YachtVisualInput {
  main: SailResult;
  jib: SailResult;
  gennaker: SailResult;
  mainSheet: number;
  jibSheet: number;
  gennakerSheet: number;
  /** How much of each sail is set, 0..1. */
  mainHoist: number;
  jibHoist: number;
  gennakerHoist: number;
  apparentSpeed: number;
  rudder: number;
  apparentAngle: number;
  time: number;
  dt: number;
}

/** Where the gennaker lives on a yacht: hatch, bowsprit tip, halyard, sheet blocks, and sail size. */
export function gennakerGeometry(spec: YachtSpec): GennakerGeometry {
  const shape = hullShape(spec);
  const deckAtMast = shape.sheer(0.5 - spec.mastX / spec.loa);
  return {
    // A catamaran launches it from a chute on the trampoline, just behind the front beam.
    hatch: isCatamaran(spec) ? new THREE.Vector3(0, deckAtMast + 0.05, -spec.mastX + 0.45) : new THREE.Vector3(0, shape.sheer(0.04) + 0.05, shape.z(0.05)),
    bowspritEnd: new THREE.Vector3(0, shape.sheer(0) + 0.02, -spec.loa / 2 - spec.bowspritLength),
    head: new THREE.Vector3(0, deckAtMast + spec.forestayHeight + 0.5, -spec.mastX - 0.12),
    sheetBlock: new THREE.Vector3(spec.beam * 0.47, shape.sheer(0.85) + 0.1, shape.z(0.85)),
    luff: spec.gennakerLuff,
    foot: spec.gennakerFoot,
  };
}

/** Paint for one boat, as 0xRRGGBB numbers. Missing = the yacht's own colours (white sails). */
export interface BoatLook {
  hull?: number;
  sail?: number;
}

export class YachtModel {
  group = new THREE.Group();
  spec: YachtSpec;
  private boomPivot = new THREE.Group();
  private rudderPivots: THREE.Group[] = [];
  private windex = new THREE.Group();
  private main: SailMesh;
  private jib: SailMesh;
  private mainSheetLine: THREE.Line;
  private jibSheetLine: THREE.Line;
  private furledJib: THREE.Mesh;
  private gennaker: GennakerCloth;
  private mainAngle = 0;
  private mainAngleVel = 0;
  private jibAngle = 0;
  private jibAngleVel = 0;
  private deckY: number;
  private disposables: { dispose(): void }[] = [];

  /** `look` paints this boat differently from the spec: the player's chosen colours, or a bot's crew colour. */
  constructor(spec: YachtSpec, look: BoatLook = {}) {
    this.spec = spec;
    const hullColor = look.hull;
    const shape = hullShape(spec);
    const deckAtMast = shape.sheer(0.5 - spec.mastX / spec.loa);
    this.deckY = deckAtMast;
    const cat = isCatamaran(spec);
    const mastZ = -spec.mastX;

    // Gelcoat: a glossy clear layer over the paint gives the hull sharp sun and sky reflections.
    const hullMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.0,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.1,
      side: THREE.DoubleSide,
    });
    const deckMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x20252b, roughness: 0.5 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.25, metalness: 0.9 });
    const teakMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.7 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1722, roughness: 0.05, metalness: 0.3 });
    // Sailcloth: soft sheen at grazing angles, like woven fabric.
    const sailMat = new THREE.MeshPhysicalMaterial({
      color: look.sail ?? 0xf1eee4,
      roughness: 0.8,
      sheen: 0.6,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0xffffff),
      envMapIntensity: 0.7,
      side: THREE.DoubleSide,
    });
    makeTranslucent(sailMat, 0.4);
    const ropeMat = new THREE.LineBasicMaterial({ color: 0x2a2a2a });
    this.disposables.push(hullMat, deckMat, darkMat, metalMat, teakMat, glassMat, sailMat, ropeMat);

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.group) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      this.disposables.push(geo);
      return m;
    };

    if (cat) {
      this.buildCatamaranBody(spec, add, hullMat, deckMat, darkMat, metalMat, hullColor);
    } else {
      add(buildHull(spec, hullColor), hullMat);
      add(buildDeck(spec), deckMat);

      // Cabin with windows.
      const cabinLen = spec.loa * 0.34;
      const cabinZ = -spec.loa * 0.02;
      const cabinMat = new THREE.MeshPhysicalMaterial({ color: 0xdcdcd6, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.15 });
      const nonSkidMat = new THREE.MeshStandardMaterial({ color: 0xb9b3a4, roughness: 0.95 });
      this.disposables.push(cabinMat, nonSkidMat);
      // Tall enough to sink into the cambered deck everywhere, so no gap shows at its base.
      const cabin = add(new THREE.BoxGeometry(spec.beam * 0.58, 0.52, cabinLen), cabinMat);
      cabin.position.set(0, shape.sheer(0.5) + 0.15, cabinZ);
      const cabinTop = add(new THREE.BoxGeometry(spec.beam * 0.52, 0.05, cabinLen * 0.96), nonSkidMat);
      for (const side of [-1, 1]) {
        const rail = add(new THREE.BoxGeometry(0.04, 0.05, cabinLen * 0.7), teakMat);
        rail.position.set(side * spec.beam * 0.2, shape.sheer(0.5) + 0.48, cabinZ);
        // Winches on the cockpit coamings.
        const ws = (COCKPIT_FIRST + 2) / HULL_STATIONS;
        const winch = add(new THREE.CylinderGeometry(0.09, 0.11, 0.18, 14), metalMat);
        winch.position.set(side * shape.halfBeam(ws) * 0.995 * (COAMING_OUT + COAMING_IN) * 0.5, deckLevelY(shape, ws, 0.7, "coaming") + 0.09, shape.z(ws));
      }
      cabinTop.position.set(0, shape.sheer(0.5) + 0.43, cabinZ);
      for (const side of [-1, 1]) {
        const win = add(new THREE.BoxGeometry(0.02, 0.14, cabinLen * 0.5), glassMat);
        win.position.set(side * spec.beam * 0.291, shape.sheer(0.5) + 0.25, cabinZ);
      }
      // Hatch and companionway.
      const hatch = add(new THREE.BoxGeometry(0.6, 0.05, 0.6), glassMat);
      hatch.position.set(0, shape.sheer(0.5) + 0.47, cabinZ - cabinLen * 0.25);

      // Keel with bulb.
      const keel = add(new THREE.BoxGeometry(0.12, spec.keelDepth, 0.95), darkMat);
      keel.position.set(0, -spec.keelDepth / 2 - 0.2, 0.15);
      const bulb = add(new THREE.CapsuleGeometry(0.16, 0.9, 4, 10), darkMat);
      bulb.rotation.x = Math.PI / 2;
      bulb.position.set(0, -spec.keelDepth - 0.18, 0.2);

      // Rudder and tiller.
      const rudderPivot = new THREE.Group();
      rudderPivot.position.set(0, 0, -spec.rudderX);
      this.group.add(rudderPivot);
      this.rudderPivots.push(rudderPivot);
      const rudder = add(new THREE.BoxGeometry(0.06, 1.1, 0.42), darkMat, rudderPivot);
      rudder.position.set(0, -0.5, 0.15);
      const tiller = add(new THREE.CylinderGeometry(0.025, 0.03, 1.3, 8), teakMat, rudderPivot);
      tiller.rotation.x = Math.PI / 2 - 0.12;
      tiller.position.set(0, spec.freeboard + 0.12, -0.6);
    }

    // Mast, spreaders, rigging.
    const mast = add(new THREE.CylinderGeometry(0.05, 0.07, spec.mastHeight, 12), metalMat);
    mast.position.set(0, deckAtMast + spec.mastHeight / 2, mastZ);
    const spreader = add(new THREE.CylinderGeometry(0.015, 0.015, 1.3, 6), metalMat);
    spreader.rotation.z = Math.PI / 2;
    spreader.position.set(0, deckAtMast + spec.mastHeight * 0.55, mastZ);

    const rig: number[] = [];
    const top = new THREE.Vector3(0, deckAtMast + spec.mastHeight, mastZ);
    const stayTop = new THREE.Vector3(0, deckAtMast + spec.forestayHeight, mastZ);
    const bow = new THREE.Vector3(0, shape.sheer(0.01), -spec.loa / 2 + 0.08);
    const stern = new THREE.Vector3(0, shape.sheer(1), spec.loa / 2 - 0.05);
    const pushLine = (a: THREE.Vector3, b: THREE.Vector3) => rig.push(a.x, a.y, a.z, b.x, b.y, b.z);
    if (cat) {
      // Forestay to a bridle that runs to both bows.
      const bridle = this.jibTack();
      pushLine(stayTop, bridle);
      for (const off of hullOffsets(spec)) pushLine(bridle, new THREE.Vector3(off, shape.sheer(0.01), -spec.loa / 2 + 0.08));
    } else pushLine(stayTop, bow);
    if (!cat) pushLine(top, stern);
    for (const side of [-1, 1]) {
      const chain = new THREE.Vector3(side * spec.beam * 0.46, shape.sheer(0.55), mastZ + 0.25);
      const spr = new THREE.Vector3(side * 0.65, deckAtMast + spec.mastHeight * 0.55, mastZ);
      pushLine(chain, spr);
      pushLine(spr, top);
      pushLine(chain, new THREE.Vector3(0, deckAtMast + spec.mastHeight * 0.55, mastZ));
    }
    // Lifelines on stanchions (monohulls only).
    const stanchionGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.6, 6);
    this.disposables.push(stanchionGeo);
    for (const side of cat ? [] : [-1, 1]) {
      let prev: THREE.Vector3 | null = null;
      for (const s of [0.12, 0.3, 0.48, 0.66, 0.84, 0.98]) {
        const x = side * shape.halfBeam(s) * 0.93;
        const y = shape.sheer(s);
        const z = shape.z(s);
        const st = new THREE.Mesh(stanchionGeo, metalMat);
        st.position.set(x, y + 0.3, z);
        this.group.add(st);
        const p = new THREE.Vector3(x, y + 0.6, z);
        if (prev) pushLine(prev, p);
        prev = p;
      }
      pushLine(
        new THREE.Vector3(0, shape.sheer(0.02) + 0.6, shape.z(0.04)),
        new THREE.Vector3(side * shape.halfBeam(0.12) * 0.93, shape.sheer(0.12) + 0.6, shape.z(0.12)),
      );
    }
    const rigGeo = new THREE.BufferGeometry();
    rigGeo.setAttribute("position", new THREE.Float32BufferAttribute(rig, 3));
    const rigLines = new THREE.LineSegments(rigGeo, new THREE.LineBasicMaterial({ color: 0x6b7178 }));
    this.disposables.push(rigGeo, rigLines.material as THREE.Material);
    this.group.add(rigLines);

    // Pulpit at the bow.
    if (!cat) {
      const pulpit = add(new THREE.TorusGeometry(0.28, 0.014, 6, 16, Math.PI), metalMat);
      pulpit.rotation.x = -Math.PI / 2;
      pulpit.position.set(0, shape.sheer(0.03) + 0.55, shape.z(0.05));
    }

    // Boom.
    this.boomPivot.position.set(0, deckAtMast + spec.boomHeight, mastZ);
    this.group.add(this.boomPivot);
    const boom = add(new THREE.CylinderGeometry(0.045, 0.045, spec.boomLength, 10), metalMat, this.boomPivot);
    boom.rotation.x = Math.PI / 2;
    boom.position.z = spec.boomLength / 2;

    // Masthead wind indicator.
    this.windex.position.copy(top).add(new THREE.Vector3(0, 0.08, 0));
    const arrow = add(new THREE.ConeGeometry(0.04, 0.5, 6), darkMat, this.windex);
    arrow.rotation.x = Math.PI / 2;
    arrow.position.z = 0.15;
    this.group.add(this.windex);

    // Sails.
    this.main = new SailMesh(sailMat);
    this.jib = new SailMesh(sailMat);
    this.group.add(this.main.mesh, this.jib.mesh);

    // Sheets.
    const lineGeo = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      this.disposables.push(g);
      return g;
    };
    this.mainSheetLine = new THREE.Line(lineGeo(), ropeMat);
    this.jibSheetLine = new THREE.Line(lineGeo(), ropeMat);
    this.mainSheetLine.frustumCulled = false;
    this.jibSheetLine.frustumCulled = false;
    this.group.add(this.mainSheetLine, this.jibSheetLine);

    // Roller-furled jib: a tube of rolled sail along the forestay that gets fatter as the jib rolls up.
    const tack = this.jibTack();
    const jibHead = this.jibHead();
    const furlGeo = new THREE.CylinderGeometry(1, 1, tack.distanceTo(jibHead) * 0.97, 10, 1, true);
    this.furledJib = add(furlGeo, sailMat);
    this.furledJib.position.copy(tack).lerp(jibHead, 0.5);
    this.furledJib.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), jibHead.clone().sub(tack).normalize());

    // Gennaker in its bow hatch, with the retractable bowsprit.
    const hatchMat = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6 });
    this.disposables.push(hatchMat);
    const hatchPos = new THREE.Vector3(0, shape.sheer(0.04) + 0.05, shape.z(0.05));
    const gennakerGeo = gennakerGeometry(spec);
    const hatchRing = add(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 16), hatchMat);
    hatchRing.position.copy(cat ? gennakerGeo.hatch : hatchPos).add(new THREE.Vector3(0, -0.01, 0));
    this.gennaker = new GennakerCloth(gennakerGeo);
    this.group.add(this.gennaker.mesh, this.gennaker.bowsprit, this.gennaker.sheetLine);
  }

  /**
   * Catamaran parts: two hulls with their own decks, front and rear beams, a trampoline between the
   * hulls, a daggerboard in each hull, and a rudder on each transom joined by a tiller bar.
   */
  private buildCatamaranBody(
    spec: YachtSpec,
    add: (geo: THREE.BufferGeometry, mat: THREE.Material, parent?: THREE.Object3D) => THREE.Mesh,
    hullMat: THREE.Material,
    deckMat: THREE.Material,
    darkMat: THREE.Material,
    metalMat: THREE.Material,
    hullColor?: number,
  ) {
    const shape = hullShape(spec);
    const offsets = hullOffsets(spec);
    const half = Math.abs(offsets[0]);
    const deckY = this.deckY;
    for (const off of offsets) {
      const hull = buildHull(spec, hullColor);
      hull.translate(off, 0, 0);
      add(hull, hullMat);
      const deck = buildDeck(spec, false);
      deck.translate(off, 0, 0);
      add(deck, deckMat);
      // Daggerboard through the hull, a little forward of the middle.
      const board = add(new THREE.BoxGeometry(0.04, spec.keelDepth, 0.3), darkMat);
      board.position.set(off, -spec.keelDepth / 2 + 0.05, -spec.loa * 0.06);
      // Rudder on the transom.
      const pivot = new THREE.Group();
      pivot.position.set(off, 0, -spec.rudderX);
      this.group.add(pivot);
      this.rudderPivots.push(pivot);
      const rudder = add(new THREE.BoxGeometry(0.04, 0.9, 0.26), darkMat, pivot);
      rudder.position.set(0, -0.3, 0.08);
    }
    // Beams across both hulls: the front one carries the mast.
    const frontZ = -spec.mastX;
    const rearZ = shape.z(0.86);
    for (const z of [frontZ, rearZ]) {
      const beamTube = add(new THREE.CylinderGeometry(0.06, 0.06, half * 2, 12), metalMat);
      beamTube.rotation.z = Math.PI / 2;
      beamTube.position.set(0, deckY + 0.02, z);
    }
    // Tiller bar joining the two rudders.
    const bar = add(new THREE.CylinderGeometry(0.02, 0.02, half * 2, 8), metalMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, shape.sheer(1) + 0.12, -spec.rudderX + 0.35);
    // Trampoline: a dark mesh net stretched between hulls and beams.
    const inner = half - (spec.hullBeam ?? 0.5) * 0.45;
    const trampMat = new THREE.MeshStandardMaterial({ color: 0x1f2a33, roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.88 });
    this.disposables.push(trampMat);
    const tramp = add(new THREE.PlaneGeometry(inner * 2, rearZ - frontZ), trampMat);
    tramp.rotation.x = -Math.PI / 2;
    tramp.position.set(0, deckY - 0.02, (frontZ + rearZ) / 2);
  }

  private jibTack(): THREE.Vector3 {
    const shape = hullShape(this.spec);
    // A catamaran's jib tacks onto the bridle between the bows.
    if (isCatamaran(this.spec)) return new THREE.Vector3(0, shape.sheer(0.02) + 0.05, -this.spec.loa / 2 + 0.7);
    return new THREE.Vector3(0, shape.sheer(0.02) + 0.12, -this.spec.loa / 2 + 0.25);
  }

  private jibHead(): THREE.Vector3 {
    return new THREE.Vector3(0, this.deckY + this.spec.forestayHeight - 0.3, -this.spec.mastX - 0.05);
  }

  /** Where a camera stands at the helm, in local coordinates. */
  helmPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0.55, this.spec.freeboard + 0.95, this.spec.loa * 0.37);
  }

  update(input: YachtVisualInput) {
    const spec = this.spec;
    const dt = Math.min(input.dt, 0.05);
    // Sails swing with a spring so gybes and tacks look physical.
    const swing = (cur: number, vel: number, target: number, k: number) => {
      const acc = (target - cur) * k - vel * Math.sqrt(k) * 1.1;
      vel += acc * dt;
      vel = clamp(vel, -4, 4);
      return [cur + vel * dt, vel] as const;
    };
    [this.mainAngle, this.mainAngleVel] = swing(this.mainAngle, this.mainAngleVel, input.main.angle, 30);
    [this.jibAngle, this.jibAngleVel] = swing(this.jibAngle, this.jibAngleVel, input.jib.angle, 45);

    this.boomPivot.rotation.y = this.mainAngle;
    for (const pivot of this.rudderPivots) pivot.rotation.y = input.rudder;
    this.windex.rotation.y = Math.PI - input.apparentAngle;

    const deck = this.deckY;
    const mastZ = -spec.mastX;
    const boomY = deck + spec.boomHeight;
    const headY = deck + spec.mastHeight - 0.25;
    const chordMain = (v: number) => (spec.boomLength - 0.1) * (1 - v) * (1 - v * 0.12) + 0.12 * v;

    const flutterOf = (r: SailResult) => (r.state === "luffing" || r.state === "eased" ? 1 - smoothstep(0, 4 * DEG, r.aoa) : 0);
    const fullness = (r: SailResult) => 0.02 + 0.1 * smoothstep(1 * DEG, 8 * DEG, r.aoa);

    // Mainsail: rows below `cut` are lowered and lie folded on the boom (flaked side to side);
    // the rest is set like a smaller sail. A reefed main is the same picture with a partial cut.
    const mainHoist = clamp(input.mainHoist, 0, 1);
    const cut = 1 - mainHoist;
    const stack = 0.2; // height of the folded pile on the boom, m
    const mainTwist = (6 + input.mainSheet * 10) * DEG;
    const mainDepth = fullness(input.main);
    const mainFlutter = flutterOf(input.main);
    this.main.mesh.visible = true;
    this.main.update((fv, r) => {
      if (fv < cut - 1e-6) {
        const k = fv / Math.max(cut, 1e-6);
        r.luff.set(0, boomY + 0.06 + k * stack * cut, mastZ + 0.07);
        r.chord = (spec.boomLength - 0.2) * (1 - 0.15 * k);
        r.angle = this.mainAngle;
        r.depth = 0;
        r.flutter = 0;
        // Flakes alternate side to side, so the lowered sail looks like a folded pile.
        const row = Math.round(fv * (this.main.nv - 1));
        r.lateral = (row % 2 === 0 ? 1 : -1) * 0.08;
        return;
      }
      const v = mainHoist > 0 ? (fv - cut) / mainHoist : 0;
      r.luff.set(0, boomY + 0.06 + stack * cut + v * mainHoist * (headY - boomY), mastZ + 0.07);
      r.chord = chordMain(v);
      r.angle = this.mainAngle + (this.mainAngle >= 0 ? 1 : -1) * mainTwist * v;
      r.depth = mainDepth * smoothstep(0, 0.4, mainHoist);
      r.flutter = mainFlutter;
    }, input.time);

    // Jib: rolling it up shortens every row from the clew in, toward the forestay.
    const tack = this.jibTack();
    const jibHead = this.jibHead();
    const jibHoist = clamp(input.jibHoist, 0, 1);
    const chordJib = (v: number) => spec.jibFoot * (1 - v) + 0.08 * v;
    const jibTwist = (5 + input.jibSheet * 10) * DEG;
    const jibDepth = fullness(input.jib) * 1.1 * jibHoist;
    const jibFlutter = flutterOf(input.jib);
    this.jib.mesh.visible = jibHoist > 0.03;
    if (this.jib.mesh.visible) {
      this.jib.update((fv, r) => {
        r.luff.copy(tack).lerp(jibHead, fv);
        r.chord = Math.max(0.02, chordJib(fv) * jibHoist);
        r.angle = this.jibAngle + (this.jibAngle >= 0 ? 1 : -1) * jibTwist * fv;
        r.depth = jibDepth;
        r.flutter = jibFlutter;
      }, input.time + 1.3);
    }
    const roll = 0.018 + 0.06 * (1 - jibHoist);
    this.furledJib.scale.set(roll, 1, roll);
    this.furledJib.rotation.y = 0;

    this.gennaker.update({
      deploy: input.gennakerHoist,
      sheet: input.gennakerSheet,
      awa: input.apparentAngle,
      aws: input.apparentSpeed,
      state: input.gennaker.state,
      angle: input.gennaker.angle,
      time: input.time,
      dt,
    });

    // Sheets: main from boom end to traveller, jib from clew to the cockpit winch.
    const shape = hullShape(spec);
    const clewX = Math.sin(this.mainAngle) * (spec.boomLength - 0.15);
    const clewZ = mastZ + Math.cos(this.mainAngle) * (spec.boomLength - 0.15);
    const mp = this.mainSheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    mp.setXYZ(0, clewX, boomY, clewZ);
    mp.setXYZ(1, clewX * 0.6, shape.sheer(0.78) + 0.05, Math.max(clewZ, spec.loa * 0.22));
    mp.needsUpdate = true;
    const jibClewX = tack.x + Math.sin(this.jibAngle) * spec.jibFoot * jibHoist;
    const jibClewZ = tack.z + Math.cos(this.jibAngle) * spec.jibFoot * jibHoist;
    const jp = this.jibSheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    jp.setXYZ(0, jibClewX, tack.y + 0.1, jibClewZ);
    jp.setXYZ(1, Math.sign(this.jibAngle || 1) * spec.beam * 0.36, shape.sheer(0.75) + 0.15, spec.loa * 0.2);
    jp.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
    this.gennaker.dispose();
  }
}

/** What the game, bots and remote boats need from a boat's 3D model (YachtModel or BoardModel). */
export interface BoatModel {
  group: THREE.Group;
  spec: YachtSpec;
  update(input: YachtVisualInput): void;
  helmPosition(out: THREE.Vector3): THREE.Vector3;
  dispose(): void;
}

/** The right 3D model for a yacht: a windsurf board gets BoardModel, everything else YachtModel. */
export function createBoatModel(spec: YachtSpec, look: BoatLook = {}): BoatModel {
  return spec.board ? new BoardModel(spec, look) : new YachtModel(spec, look);
}
