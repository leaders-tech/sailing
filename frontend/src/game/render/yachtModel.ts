/*
Procedural 3D yacht: hull, deck, cabin, keel, rudder, rig, and sails whose shape follows
the physics (sail angle, fullness, luffing flutter, boom swing on gybes).
Edit this file to change how the boat looks. Boat size comes from sim/yachts.ts.

Local frame: x = starboard, y = up, z = aft (the bow points to -z). y = 0 is the waterline.
*/

import * as THREE from "three";
import type { SailResult } from "../sim/boat";
import { clamp, DEG, smoothstep } from "../sim/math";
import type { YachtSpec } from "../sim/yachts";

const HULL_STATIONS = 48;
const SECTION_POINTS = 12;

interface HullShape {
  halfBeam(s: number): number;
  sheer(s: number): number;
  bottom(s: number): number;
  z(s: number): number;
}

function hullShape(spec: YachtSpec): HullShape {
  return {
    halfBeam: (s) => {
      const b = spec.beam / 2;
      if (s < 0.58) return b * Math.pow(Math.sin((Math.PI / 2) * (s / 0.58)), 0.72);
      const t = (s - 0.58) / 0.42;
      return b * (1 - 0.2 * t * t);
    },
    sheer: (s) => spec.freeboard + 0.28 * Math.pow(1 - s, 2.2) - 0.04 * s,
    bottom: (s) => -0.06 - 0.42 * Math.pow(Math.sin(Math.PI * (0.06 + 0.86 * s)), 0.8) + (s > 0.93 ? (s - 0.93) * 1.5 : 0),
    z: (s) => -spec.loa / 2 + s * spec.loa,
  };
}

function sectionPoint(shape: HullShape, s: number, t: number, side: number): THREE.Vector3 {
  const b = shape.halfBeam(s);
  const top = shape.sheer(s);
  const bot = shape.bottom(s);
  const x = b * (1 - Math.pow(t, 2.6)) * side;
  const y = top + (bot - top) * Math.pow(t, 0.75);
  return new THREE.Vector3(x, y, shape.z(s));
}

function buildHull(spec: YachtSpec): THREE.BufferGeometry {
  const shape = hullShape(spec);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cols = SECTION_POINTS * 2 + 1;
  const white = new THREE.Color(0.95, 0.95, 0.93);
  const stripe = new THREE.Color(0.05, 0.13, 0.3);
  const antifoul = new THREE.Color(0.12, 0.14, 0.2);
  for (let i = 0; i <= HULL_STATIONS; i++) {
    const s = i / HULL_STATIONS;
    for (let j = 0; j < cols; j++) {
      const side = j < SECTION_POINTS ? 1 : -1;
      const t = j < SECTION_POINTS ? j / SECTION_POINTS : (2 * SECTION_POINTS - j) / SECTION_POINTS;
      const p = sectionPoint(shape, s, j === SECTION_POINTS ? 1 : t, side);
      positions.push(p.x, p.y, p.z);
      const c = p.y < 0.06 ? antifoul : p.y < 0.16 ? white : p.y < shape.sheer(s) - 0.12 ? white : stripe;
      const c2 = p.y > 0.08 && p.y < 0.14 ? stripe : c;
      colors.push(c2.r, c2.g, c2.b);
    }
  }
  for (let i = 0; i < HULL_STATIONS; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + cols;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // Transom.
  const last = HULL_STATIONS * cols;
  const centre = positions.length / 3;
  const tz = shape.z(1);
  positions.push(0, (shape.sheer(1) + shape.bottom(1)) / 2, tz);
  colors.push(white.r, white.g, white.b);
  for (let j = 0; j < cols - 1; j++) indices.push(centre, last + j, last + j + 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDeck(spec: YachtSpec): THREE.BufferGeometry {
  const shape = hullShape(spec);
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= HULL_STATIONS; i++) {
    const s = i / HULL_STATIONS;
    const b = shape.halfBeam(s) * 0.995;
    const y = shape.sheer(s) - 0.01;
    // Slight camber: the centre of the deck is a little higher.
    positions.push(b, y, shape.z(s), 0, y + 0.05 * (b / (spec.beam / 2)), shape.z(s), -b, y, shape.z(s));
  }
  for (let i = 0; i < HULL_STATIONS; i++) {
    const a = i * 3;
    const b = a + 3;
    indices.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** A sail mesh made of a grid of vertices that is rebuilt every frame. */
class SailMesh {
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
   * luff(v): point on the luff at height fraction v. chordLen(v): chord length at v.
   * angle: signed sail angle (+ = starboard). depth: camber fraction. flutter: 0..1.
   */
  update(
    luff: (v: number, out: THREE.Vector3) => void,
    chordLen: (v: number) => number,
    angle: number,
    twist: number,
    depth: number,
    flutter: number,
    time: number,
  ) {
    const p = new THREE.Vector3();
    const side = angle >= 0 ? 1 : -1;
    for (let v = 0; v < this.nv; v++) {
      const fv = v / (this.nv - 1);
      luff(fv, p);
      const a = angle + side * twist * fv;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      // Leeward normal (horizontal).
      const nx = side * Math.cos(a);
      const nz = -side * Math.sin(a);
      const len = chordLen(fv);
      for (let u = 0; u < this.nu; u++) {
        const fu = u / (this.nu - 1);
        // Camber peaks at about 40% of the chord.
        const camberShape = Math.pow(fu, 0.8) * Math.pow(1 - fu, 1.1) * 2.6;
        let off = camberShape * depth * len;
        if (flutter > 0) {
          off += Math.sin(time * 17 - fu * 9 + fv * 3) * flutter * 0.07 * len * fu * (1 - fv * 0.5);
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

export interface YachtVisualInput {
  main: SailResult;
  jib: SailResult;
  mainSheet: number;
  jibSheet: number;
  rudder: number;
  apparentAngle: number;
  time: number;
  dt: number;
}

export class YachtModel {
  group = new THREE.Group();
  spec: YachtSpec;
  private boomPivot = new THREE.Group();
  private rudderPivot = new THREE.Group();
  private windex = new THREE.Group();
  private main: SailMesh;
  private jib: SailMesh;
  private mainSheetLine: THREE.Line;
  private jibSheetLine: THREE.Line;
  private mainAngle = 0;
  private mainAngleVel = 0;
  private jibAngle = 0;
  private jibAngleVel = 0;
  private deckY: number;
  private disposables: { dispose(): void }[] = [];

  constructor(spec: YachtSpec) {
    this.spec = spec;
    const shape = hullShape(spec);
    const deckAtMast = shape.sheer(0.5 - spec.mastX / spec.loa);
    this.deckY = deckAtMast;
    const mastZ = -spec.mastX;

    const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.0, side: THREE.DoubleSide });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0xd9d4c7, roughness: 0.8 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x20252b, roughness: 0.5 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.25, metalness: 0.9 });
    const teakMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.7 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1722, roughness: 0.05, metalness: 0.3 });
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf6f3ea, roughness: 0.85, side: THREE.DoubleSide });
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

    add(buildHull(spec), hullMat);
    add(buildDeck(spec), deckMat);

    // Cabin with windows.
    const cabinLen = spec.loa * 0.34;
    const cabinZ = -spec.loa * 0.02;
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.45 });
    const nonSkidMat = new THREE.MeshStandardMaterial({ color: 0xb9b3a4, roughness: 0.95 });
    this.disposables.push(cabinMat, nonSkidMat);
    const cabin = add(new THREE.BoxGeometry(spec.beam * 0.58, 0.42, cabinLen), cabinMat);
    cabin.position.set(0, shape.sheer(0.5) + 0.2, cabinZ);
    const cabinTop = add(new THREE.BoxGeometry(spec.beam * 0.52, 0.05, cabinLen * 0.96), nonSkidMat);
    for (const side of [-1, 1]) {
      const rail = add(new THREE.BoxGeometry(0.04, 0.05, cabinLen * 0.7), teakMat);
      rail.position.set(side * spec.beam * 0.2, shape.sheer(0.5) + 0.48, cabinZ);
      // Winches on the cockpit coamings.
      const winch = add(new THREE.CylinderGeometry(0.09, 0.11, 0.18, 14), metalMat);
      winch.position.set(side * spec.beam * 0.36, spec.freeboard + 0.18, spec.loa * 0.17);
    }
    cabinTop.position.set(0, shape.sheer(0.5) + 0.43, cabinZ);
    for (const side of [-1, 1]) {
      const win = add(new THREE.BoxGeometry(0.02, 0.14, cabinLen * 0.5), glassMat);
      win.position.set(side * spec.beam * 0.291, shape.sheer(0.5) + 0.25, cabinZ);
    }
    // Hatch and companionway.
    const hatch = add(new THREE.BoxGeometry(0.6, 0.05, 0.6), glassMat);
    hatch.position.set(0, shape.sheer(0.5) + 0.47, cabinZ - cabinLen * 0.25);

    // Cockpit: a sunken well with teak seats.
    const cockpitZ = spec.loa * 0.3;
    const well = add(new THREE.BoxGeometry(spec.beam * 0.5, 0.04, spec.loa * 0.26), darkMat);
    well.position.set(0, shape.sheer(0.8) - 0.005, cockpitZ);
    for (const side of [-1, 1]) {
      const seat = add(new THREE.BoxGeometry(0.34, 0.06, spec.loa * 0.26), teakMat);
      seat.position.set(side * spec.beam * 0.32, shape.sheer(0.8) + 0.02, cockpitZ);
    }

    // Keel with bulb.
    const keel = add(new THREE.BoxGeometry(0.12, spec.keelDepth, 0.95), darkMat);
    keel.position.set(0, -spec.keelDepth / 2 - 0.2, 0.15);
    const bulb = add(new THREE.CapsuleGeometry(0.16, 0.9, 4, 10), darkMat);
    bulb.rotation.x = Math.PI / 2;
    bulb.position.set(0, -spec.keelDepth - 0.18, 0.2);

    // Rudder and tiller.
    this.rudderPivot.position.set(0, 0, -spec.rudderX);
    this.group.add(this.rudderPivot);
    const rudder = add(new THREE.BoxGeometry(0.06, 1.1, 0.42), darkMat, this.rudderPivot);
    rudder.position.set(0, -0.5, 0.15);
    const tiller = add(new THREE.CylinderGeometry(0.025, 0.03, 1.3, 8), teakMat, this.rudderPivot);
    tiller.rotation.x = Math.PI / 2 - 0.12;
    tiller.position.set(0, spec.freeboard + 0.12, -0.6);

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
    pushLine(stayTop, bow);
    pushLine(top, stern);
    for (const side of [-1, 1]) {
      const chain = new THREE.Vector3(side * spec.beam * 0.46, shape.sheer(0.55), mastZ + 0.25);
      const spr = new THREE.Vector3(side * 0.65, deckAtMast + spec.mastHeight * 0.55, mastZ);
      pushLine(chain, spr);
      pushLine(spr, top);
      pushLine(chain, new THREE.Vector3(0, deckAtMast + spec.mastHeight * 0.55, mastZ));
    }
    // Lifelines on stanchions.
    const stanchionGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.6, 6);
    this.disposables.push(stanchionGeo);
    for (const side of [-1, 1]) {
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
    const pulpit = add(new THREE.TorusGeometry(0.28, 0.014, 6, 16, Math.PI), metalMat);
    pulpit.rotation.x = -Math.PI / 2;
    pulpit.position.set(0, shape.sheer(0.03) + 0.55, shape.z(0.05));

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
    this.rudderPivot.rotation.y = input.rudder;
    this.windex.rotation.y = Math.PI - input.apparentAngle;

    const deck = this.deckY;
    const mastZ = -spec.mastX;
    const boomY = deck + spec.boomHeight;
    const headY = deck + spec.mastHeight - 0.25;
    const luffMain = (v: number, out: THREE.Vector3) => out.set(0, boomY + 0.05 + v * (headY - boomY), mastZ + 0.07);
    const chordMain = (v: number) => (spec.boomLength - 0.1) * (1 - v) * (1 - v * 0.12) + 0.12 * v;

    const flutterOf = (r: SailResult) => (r.state === "luffing" || r.state === "eased" ? 1 - smoothstep(0, 4 * DEG, r.aoa) : 0);
    const fullness = (r: SailResult) => 0.02 + 0.1 * smoothstep(1 * DEG, 8 * DEG, r.aoa);
    this.main.update(luffMain, chordMain, this.mainAngle, (6 + input.mainSheet * 10) * DEG, fullness(input.main), flutterOf(input.main), input.time);

    const shape = hullShape(spec);
    const tack = new THREE.Vector3(0, shape.sheer(0.02) + 0.12, -spec.loa / 2 + 0.25);
    const jibHead = new THREE.Vector3(0, deck + spec.forestayHeight - 0.3, mastZ - 0.05);
    const luffJib = (v: number, out: THREE.Vector3) => out.copy(tack).lerp(jibHead, v);
    const chordJib = (v: number) => spec.jibFoot * (1 - v) + 0.08 * v;
    this.jib.update(luffJib, chordJib, this.jibAngle, (5 + input.jibSheet * 10) * DEG, fullness(input.jib) * 1.1, flutterOf(input.jib), input.time + 1.3);

    // Sheets: main from boom end to traveller, jib from clew to the cockpit winch.
    const clewX = Math.sin(this.mainAngle) * (spec.boomLength - 0.15);
    const clewZ = mastZ + Math.cos(this.mainAngle) * (spec.boomLength - 0.15);
    const mp = this.mainSheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    mp.setXYZ(0, clewX, boomY, clewZ);
    mp.setXYZ(1, clewX * 0.6, shape.sheer(0.78) + 0.05, Math.max(clewZ, spec.loa * 0.22));
    mp.needsUpdate = true;
    const jibClewX = tack.x + Math.sin(this.jibAngle) * spec.jibFoot;
    const jibClewZ = tack.z + Math.cos(this.jibAngle) * spec.jibFoot;
    const jp = this.jibSheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    jp.setXYZ(0, jibClewX, tack.y + 0.1, jibClewZ);
    jp.setXYZ(1, Math.sign(this.jibAngle || 1) * spec.beam * 0.36, shape.sheer(0.75) + 0.15, spec.loa * 0.2);
    jp.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
