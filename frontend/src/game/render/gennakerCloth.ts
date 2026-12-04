/*
Gennaker cloth: a small mass-spring (Verlet) cloth simulation so the big downwind sail billows,
curls at the luff, and flogs when the wind comes from too far ahead. It also animates the sail
coming out of (and going back into) a hatch at the bow, with a retractable bowsprit.
A trimmed sail is held steady by air damping across the cloth and a soft pull toward its designed
flying shape; only a luffing sail (physics state, or wind too far forward) is left free to flog.
Purely visual: the forces that move the boat come from sim/boat.ts. Edit this file to change how the
gennaker looks or moves. Copy it as a starting point for another cloth (a flag, a spinnaker).

Local boat frame: x = starboard, y = up, z = aft (the bow points to -z).
*/

import * as THREE from "three";
import type { SailState } from "../sim/boat";
import { clamp, DEG, smoothstep } from "../sim/math";
import { makeTranslucent } from "./translucent";

const NU = 15; // simulated columns: luff (u = 0) to leech (u = 1)
const NV = 19; // simulated rows: foot (v = 0) to head (v = 1)
const SUBSTEP = 1 / 90;
const ITERATIONS = 10;
/**
 * Air resistance across the cloth, 1/s. A sail that moves sideways pushes air and is slowed down.
 * Without it the wind pressure keeps feeding waves that run through the cloth, and even a well
 * trimmed sail flogs by itself.
 */
const AIR_DAMP = 30;
/**
 * How much of the wind push follows the overall sail surface instead of each little patch.
 * A force that always follows the local cloth direction makes curled edges spin and flutter.
 */
const SMOOTH_PUSH = 0.5;
/** Spring toward the designed flying shape, 1/s². */
const SHAPE_PULL = 20;
/**
 * Extra pull, 1/s², on cloth that has folded through itself: a patch whose surface faces the other
 * way from the same patch of the designed shape. Without it a fold made while flogging or gybing
 * can stay stuck in a filled sail, and the sail looks tangled.
 */
const UNTANGLE_PULL = 220;
/** Depth of the designed belly as a fraction of the foot length. */
const BELLY = 0.22;
// The drawn mesh has twice the simulated resolution: in-between points come from a smooth
// Catmull-Rom curve through the simulated ones, so the cloth looks round, not faceted.
const RU = (NU - 1) * 2 + 1;
const RV = (NV - 1) * 2 + 1;

export interface GennakerVisualInput {
  /** 0 = stowed in the bow hatch, 1 = fully set. */
  deploy: number;
  /** 0 = sheet trimmed in, 1 = eased. */
  sheet: number;
  /** Apparent wind angle (+ = from starboard) and speed, m/s. */
  awa: number;
  aws: number;
  state: SailState;
  /** Sail angle from the physics, radians, + = clew to starboard. The sheet holds the clew there. */
  angle: number;
  time: number;
  dt: number;
}

export interface GennakerGeometry {
  /** Hatch in the foredeck where the sail lives when stowed. */
  hatch: THREE.Vector3;
  /** Tip of the bowsprit when fully out. */
  bowspritEnd: THREE.Vector3;
  /** Halyard block on the mast. */
  head: THREE.Vector3;
  /** Sheet blocks on the aft quarters, starboard side (x > 0); port is mirrored. */
  sheetBlock: THREE.Vector3;
  luff: number;
  foot: number;
}

export class GennakerCloth {
  mesh: THREE.Mesh;
  bowsprit: THREE.Mesh;
  sheetLine: THREE.Line;
  private geo: THREE.BufferGeometry;
  private pos: Float32Array;
  private prev: Float32Array;
  private target: Float32Array;
  private renderPos: Float32Array;
  private rowTmp: Float32Array;
  private tangled: Uint8Array; // 1 = this particle sits on a folded patch
  private tangledCount = 0;
  private restU: Float32Array; // rest lengths of constraints, before scaling
  private cons: Int32Array; // pairs of particle indices
  private g: GennakerGeometry;
  private side = -1; // which side the clew flies on (x sign)
  private accumulator = 0;
  private wasVisible = false;
  private disposables: { dispose(): void }[] = [];
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();

  constructor(g: GennakerGeometry) {
    this.g = g;
    const n = NU * NV;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.target = new Float32Array(n * 3);
    this.renderPos = new Float32Array(RU * RV * 3);
    this.rowTmp = new Float32Array(RU * NV * 3);
    this.tangled = new Uint8Array(n);

    // Flat design shape: tack at (0, 0), head straight up the luff, clew found from the three sides.
    const leech = Math.sqrt(g.luff * g.luff + g.foot * g.foot) * 0.9;
    const cy = (g.luff * g.luff + g.foot * g.foot - leech * leech) / (2 * g.luff);
    const cx = Math.sqrt(Math.max(0.1, g.foot * g.foot - cy * cy));
    const flat = (u: number, v: number) => {
      // Foot from tack (0,0) to clew (cx,cy); rows narrow toward the head (0, luff). The power < 1
      // keeps the sail wide up high (a round leech), like a real gennaker.
      const w = Math.pow(1 - v, 0.55);
      return [cx * u * w, cy * u * w + g.luff * v] as const;
    };
    const pairs: number[] = [];
    const rest: number[] = [];
    const id = (u: number, v: number) => v * NU + u;
    const link = (a: [number, number], b: [number, number], slack: number) => {
      const pa = flat(a[0] / (NU - 1), a[1] / (NV - 1));
      const pb = flat(b[0] / (NU - 1), b[1] / (NV - 1));
      pairs.push(id(a[0], a[1]), id(b[0], b[1]));
      rest.push(Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) * slack);
    };
    // Extra cloth across the sail (slack > 1) gives the deep, round shape of a gennaker.
    for (let v = 0; v < NV; v++) {
      for (let u = 0; u < NU; u++) {
        if (u < NU - 1) link([u, v], [u + 1, v], 1.16);
        if (v < NV - 1) link([u, v], [u, v + 1], 1.03);
        if (u < NU - 1 && v < NV - 1) {
          link([u, v], [u + 1, v + 1], 1.08);
          link([u + 1, v], [u, v + 1], 1.08);
        }
        if (u < NU - 2) link([u, v], [u + 2, v], 1.12); // bending, keeps it smooth
        if (v < NV - 2) link([u, v], [u, v + 2], 1.03);
      }
    }
    this.cons = new Int32Array(pairs);
    this.restU = new Float32Array(rest);

    this.geo = new THREE.BufferGeometry();
    const uvs: number[] = [];
    const colors: number[] = [];
    const idx: number[] = [];
    const red = new THREE.Color(0xd7263d);
    const white = new THREE.Color(0xf5f1e8);
    const navy = new THREE.Color(0x1b2a4a);
    for (let v = 0; v < RV; v++) {
      for (let u = 0; u < RU; u++) {
        const fu = u / (RU - 1);
        const fv = v / (RV - 1);
        uvs.push(fu, fv);
        // Coloured panels: red body, a white band and a navy head.
        const c = fv > 0.78 ? navy : fv > 0.52 && fv < 0.64 ? white : red;
        colors.push(c.r, c.g, c.b);
        if (u < RU - 1 && v < RV - 1) {
          const a = v * RU + u;
          idx.push(a, a + 1, a + RU, a + 1, a + RU + 1, a + RU);
        }
      }
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.renderPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    this.geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    this.geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    makeTranslucent(mat, 0.45);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    // Retractable bowsprit: a carbon pole that slides out of the stem.
    const len = g.bowspritEnd.distanceTo(g.hatch) + 0.4;
    const spritGeo = new THREE.CylinderGeometry(0.035, 0.045, len, 10);
    spritGeo.rotateX(Math.PI / 2); // along z
    const spritMat = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.35, metalness: 0.4 });
    this.bowsprit = new THREE.Mesh(spritGeo, spritMat);
    this.bowsprit.castShadow = true;

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    const ropeMat = new THREE.LineBasicMaterial({ color: 0xd0402a });
    this.sheetLine = new THREE.Line(lineGeo, ropeMat);
    this.sheetLine.frustumCulled = false;
    this.disposables.push(this.geo, mat, spritGeo, spritMat, lineGeo, ropeMat);
    this.placeBowsprit(0);
    this.stow();
  }

  /** Simulated particle positions (x, y, z per particle, boat frame). Read only: used by tests. */
  get particles(): Float32Array {
    return this.pos;
  }

  /** Put every particle back into the hatch. */
  private stow() {
    const h = this.g.hatch;
    for (let i = 0; i < NU * NV; i++) {
      // A tiny fixed jitter (not random), so the sail unfolds the same way every time.
      const jx = (((i * 7919) % 101) / 101 - 0.5) * 0.05;
      const jy = (((i * 104729) % 103) / 103 - 0.5) * 0.05;
      this.pos.set([h.x + jx, h.y + jy, h.z], i * 3);
    }
    this.prev.set(this.pos);
  }

  private placeBowsprit(out: number) {
    // The pole's aft end stays inside the hull; `out` slides it forward.
    const g = this.g;
    const len = g.bowspritEnd.distanceTo(g.hatch) + 0.4;
    const tip = this.tmpA.copy(g.hatch).lerp(g.bowspritEnd, out);
    this.bowsprit.position.set(tip.x, tip.y, tip.z + len / 2);
  }

  update(input: GennakerVisualInput) {
    const g = this.g;
    const d = clamp(input.deploy, 0, 1);
    // Phase 1: the bowsprit slides out. Phase 2: the sail grows out of the hatch.
    const spritOut = smoothstep(0, 0.3, d);
    const size = smoothstep(0.2, 1, d);
    this.placeBowsprit(spritOut);
    const visible = d > 0.21;
    this.mesh.visible = visible;
    this.sheetLine.visible = visible;
    if (!visible) {
      if (this.wasVisible) this.stow();
      this.wasVisible = false;
      return;
    }
    this.wasVisible = true;

    // Clew side follows the physics sail angle, with a little hysteresis dead downwind.
    if (input.angle > 0.05) this.side = 1;
    else if (input.angle < -0.05) this.side = -1;
    else if (input.awa > 0.09) this.side = -1;
    else if (input.awa < -0.09) this.side = 1;

    const s = Math.max(0.04, size);
    const tack = this.tmpA.copy(g.hatch).lerp(g.bowspritEnd, size);
    const head = this.tmpB.copy(g.hatch).lerp(g.head, s);
    const block = new THREE.Vector3(g.sheetBlock.x * this.side, g.sheetBlock.y, g.sheetBlock.z);
    // The sheet holds the clew where the physics puts it: one foot length from the tack, swung
    // out by the sail angle. So what you see always matches the force the sail makes.
    // Past ~80° a real gennaker rotates round the bow instead of swinging its clew forward.
    const ang = clamp(Math.abs(input.angle), 20 * DEG, 80 * DEG);
    const clewTarget = new THREE.Vector3(
      tack.x + this.side * Math.sin(ang) * g.foot * 0.92 * s,
      tack.y + 0.9 * s,
      tack.z + Math.cos(ang) * g.foot * 0.92 * s,
    );
    const sheetLen = block.distanceTo(clewTarget) + 0.1;

    // Air moves toward (-sin a, 0, cos a) in the boat frame.
    const wx = -Math.sin(input.awa);
    const wz = Math.cos(input.awa);
    // Not real pressure: tuned so the cloth fills in a light breeze and stays stable in a gale.
    const press = Math.min(140, 2.5 * input.aws * input.aws + 12);
    // Flapping: when the physics says the sail luffs, or the wind is too far forward for this sail.
    const tooClose = 1 - smoothstep(26 * DEG, 40 * DEG, Math.abs(input.awa));
    const flog = Math.max(input.state === "luffing" ? 1 : input.state === "eased" ? 0.4 : 0, tooClose);
    // A filled sail keeps a minimum pressure everywhere, even where the cloth runs along the wind
    // (the luff). That stops the edges curling and the sail collapsing. A flogging sail gets none.
    const floor = 0.5 * (1 - flog);

    // Designed flying shape: the flat sail spread between tack, head, and where the sheet holds the
    // clew, with a round belly blown downwind. A soft spring pulls a filled sail toward it. The
    // wind pressure still shapes the cloth, but the spring stops a big sail from folding through
    // itself and getting stuck flapping on deep angles. A flogging sail is not held.
    const shapeK = SHAPE_PULL * (1 - flog);
    // Folds are undone whenever the sail is not fully flogging; a flogging sail may fold freely.
    const fixK = UNTANGLE_PULL * (1 - flog);
    if (shapeK > 0 || fixK > 0) this.buildTargetShape(tack, head, clewTarget, wx, wz, s);

    this.accumulator = Math.min(this.accumulator + Math.min(input.dt, 0.05), SUBSTEP * 4);
    const p = this.pos;
    const q = this.prev;
    while (this.accumulator >= SUBSTEP) {
      this.accumulator -= SUBSTEP;
      const h2 = SUBSTEP * SUBSTEP;
      // Overall sail normal (tack-head x tack-clew), turned to face downwind (all three parts flip).
      const ho = ((NV - 1) * NU) * 3;
      const co0 = (NU - 1) * 3;
      const ax0 = p[ho] - p[0];
      const ay0 = p[ho + 1] - p[1];
      const az0 = p[ho + 2] - p[2];
      const bx0 = p[co0] - p[0];
      const by0 = p[co0 + 1] - p[1];
      const bz0 = p[co0 + 2] - p[2];
      let gx = ay0 * bz0 - az0 * by0;
      let gz = ax0 * by0 - ay0 * bx0;
      let gy = az0 * bx0 - ax0 * bz0;
      if (gx * wx + gz * wz < 0) {
        gx = -gx;
        gy = -gy;
        gz = -gz;
      }
      const gl = Math.hypot(gx, gy, gz) || 1;
      if (fixK > 0) this.markTangled();
      const gxn = gx / gl;
      const gyn = gy / gl;
      const gzn = gz / gl;
      for (let v = 0; v < NV; v++) {
        for (let u = 0; u < NU; u++) {
          const i = v * NU + u;
          const o = i * 3;
          // Surface normal from neighbours.
          const ul = Math.max(0, u - 1);
          const ur = Math.min(NU - 1, u + 1);
          const vd = Math.max(0, v - 1);
          const vu = Math.min(NV - 1, v + 1);
          const a = (v * NU + ur) * 3;
          const b = (v * NU + ul) * 3;
          const c = (vu * NU + u) * 3;
          const e = (vd * NU + u) * 3;
          const tx = p[a] - p[b];
          const ty = p[a + 1] - p[b + 1];
          const tz = p[a + 2] - p[b + 2];
          const sx = p[c] - p[e];
          const sy = p[c + 1] - p[e + 1];
          const sz = p[c + 2] - p[e + 2];
          let nx = ty * sz - tz * sy;
          let ny = tz * sx - tx * sz;
          let nz = tx * sy - ty * sx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          // Turn the local normal to the same side as the whole sail, then push it downwind.
          if (nx * gx + ny * gy + nz * gz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          // A filled sail is pushed mostly along its overall shape; a flogging one only by its own patches.
          const smooth = SMOOTH_PUSH * (1 - flog);
          nx = nx * (1 - smooth) + gxn * smooth;
          ny = ny * (1 - smooth) + gyn * smooth;
          nz = nz * (1 - smooth) + gzn * smooth;
          const nl2 = Math.hypot(nx, ny, nz) || 1;
          nx /= nl2;
          ny /= nl2;
          nz /= nl2;
          const dot = nx * wx + nz * wz;
          const fu = u / (NU - 1);
          const ripple = Math.sin(input.time * 19 - fu * 9 + v * 0.7) * flog * 0.4 * (0.3 + fu);
          const f = press * (Math.max(dot, floor) * (1 - flog) + (dot + ripple) * flog);
          const x = p[o];
          const y = p[o + 1];
          const z = p[o + 2];
          // Air resistance across the cloth. A luffing sail gets little of it, so it can still flap.
          const vn = ((x - q[o]) * nx + (y - q[o + 1]) * ny + (z - q[o + 2]) * nz) / SUBSTEP;
          const fd = f - AIR_DAMP * (1 - flog * 0.9) * vn;
          const t = this.target;
          const k = shapeK + (fixK > 0 && this.tangled[i] ? fixK : 0);
          const ax = nx * fd + (k > 0 ? (t[o] - x) * k : 0);
          const ay = ny * fd - 9.81 + (k > 0 ? (t[o + 1] - y) * k : 0);
          const az = nz * fd + (k > 0 ? (t[o + 2] - z) * k : 0);
          // A folded patch is also slowed down, so the pull settles it instead of making it swing.
          const damp = this.tangled[i] && fixK > 0 ? 0.9 : 0.975;
          p[o] = x + (x - q[o]) * damp + ax * h2;
          p[o + 1] = y + (y - q[o + 1]) * damp + ay * h2;
          p[o + 2] = z + (z - q[o + 2]) * damp + az * h2;
          q[o] = x;
          q[o + 1] = y;
          q[o + 2] = z;
        }
      }
      for (let it = 0; it < ITERATIONS; it++) {
        const cons = this.cons;
        for (let k = 0; k < cons.length; k += 2) {
          const ia = cons[k] * 3;
          const ib = cons[k + 1] * 3;
          const dx = p[ib] - p[ia];
          const dy = p[ib + 1] - p[ia + 1];
          const dz = p[ib + 2] - p[ia + 2];
          const dist = Math.hypot(dx, dy, dz) || 1e-6;
          const diff = ((dist - this.restU[k >> 1] * s) / dist) * 0.5;
          p[ia] += dx * diff;
          p[ia + 1] += dy * diff;
          p[ia + 2] += dz * diff;
          p[ib] -= dx * diff;
          p[ib + 1] -= dy * diff;
          p[ib + 2] -= dz * diff;
        }
        // Corners: head row on the halyard, tack on the bowsprit, clew held by the sheet (a rope only pulls).
        for (let u = 0; u < NU; u++) p.set([head.x, head.y, head.z], ((NV - 1) * NU + u) * 3);
        p.set([tack.x, tack.y, tack.z], 0);
        const co = (NU - 1) * 3;
        const cx = p[co] - block.x;
        const cy = p[co + 1] - block.y;
        const cz = p[co + 2] - block.z;
        const cl = Math.hypot(cx, cy, cz);
        if (cl > sheetLen) {
          const k = sheetLen / cl;
          p[co] = block.x + cx * k;
          p[co + 1] = block.y + cy * k;
          p[co + 2] = block.z + cz * k;
        }
        // Keep the cloth out of the deck.
        for (let i = 1; i < NU * NV; i++) if (p[i * 3 + 1] < 0.9) p[i * 3 + 1] = 0.9;
      }
    }
    this.smoothToRender();
    (this.geo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.geo.computeVertexNormals();
    const lp = this.sheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    const co = (NU - 1) * 3;
    lp.setXYZ(0, p[co], p[co + 1], p[co + 2]);
    lp.setXYZ(1, block.x, block.y, block.z);
    lp.needsUpdate = true;
  }

  /** How many cloth patches are folded through themselves right now. Read only: used by tests. */
  get foldedPatches(): number {
    return this.tangledCount;
  }

  /**
   * Mark the particles of every patch whose surface faces the other way from the same patch of the
   * designed shape (`target`). Those patches have folded through the sail.
   */
  private markTangled() {
    const p = this.pos;
    const t = this.target;
    this.tangled.fill(0);
    let count = 0;
    const cross = (a: Float32Array, o: number, r: number, u: number, out: number[]) => {
      const tx = a[r] - a[o];
      const ty = a[r + 1] - a[o + 1];
      const tz = a[r + 2] - a[o + 2];
      const sx = a[u] - a[o];
      const sy = a[u + 1] - a[o + 1];
      const sz = a[u + 2] - a[o + 2];
      out[0] = ty * sz - tz * sy;
      out[1] = tz * sx - tx * sz;
      out[2] = tx * sy - ty * sx;
    };
    const na = [0, 0, 0];
    const nb = [0, 0, 0];
    for (let v = 0; v < NV - 1; v++) {
      for (let u = 0; u < NU - 1; u++) {
        const i = v * NU + u;
        const o = i * 3;
        const r = o + 3;
        const up = o + NU * 3;
        cross(p, o, r, up, na);
        cross(t, o, r, up, nb);
        if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] < 0) {
          count++;
          this.tangled[i] = 1;
          this.tangled[i + 1] = 1;
          this.tangled[i + NU] = 1;
          this.tangled[i + NU + 1] = 1;
        }
      }
    }
    this.tangledCount = count;
  }

  /** Fill `target` with the designed flying shape (see update). */
  private buildTargetShape(tack: THREE.Vector3, head: THREE.Vector3, clew: THREE.Vector3, wx: number, wz: number, size: number) {
    const ax = head.x - tack.x;
    const ay = head.y - tack.y;
    const az = head.z - tack.z;
    const bx = clew.x - tack.x;
    const by = clew.y - tack.y;
    const bz = clew.z - tack.z;
    // Belly direction: the sail normal, turned to face downwind.
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const sign = nx * wx + nz * wz < 0 ? -1 : 1;
    nx = (nx / nl) * sign;
    ny = (ny / nl) * sign;
    nz = (nz / nl) * sign;
    const foot = Math.hypot(bx, by, bz);
    for (let v = 0; v < NV; v++) {
      const fv = v / (NV - 1);
      const w = Math.pow(1 - fv, 0.55);
      for (let u = 0; u < NU; u++) {
        const fu = u / (NU - 1);
        const belly = BELLY * foot * w * Math.sin(Math.PI * fu) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, fv * 1.3)) + 0.3) * size;
        const o = (v * NU + u) * 3;
        this.target[o] = tack.x + bx * fu * w + ax * fv + nx * belly;
        this.target[o + 1] = tack.y + by * fu * w + ay * fv + ny * belly;
        this.target[o + 2] = tack.z + bz * fu * w + az * fv + nz * belly;
      }
    }
  }

  /** Fill the drawn mesh: simulated points, plus Catmull-Rom midpoints between them. */
  private smoothToRender() {
    const p = this.pos;
    const t = this.rowTmp;
    const r = this.renderPos;
    // Midpoint of a Catmull-Rom curve through a, b, c, d (between b and c).
    const mid = (a: number, b: number, c: number, d: number) => (-a + 9 * b + 9 * c - d) / 16;
    for (let v = 0; v < NV; v++) {
      for (let u = 0; u < RU; u++) {
        const o = (v * RU + u) * 3;
        const iu = u >> 1;
        for (let k = 0; k < 3; k++) {
          if ((u & 1) === 0) t[o + k] = p[(v * NU + iu) * 3 + k];
          else {
            const a = p[(v * NU + Math.max(0, iu - 1)) * 3 + k];
            const b = p[(v * NU + iu) * 3 + k];
            const c = p[(v * NU + iu + 1) * 3 + k];
            const d = p[(v * NU + Math.min(NU - 1, iu + 2)) * 3 + k];
            t[o + k] = mid(a, b, c, d);
          }
        }
      }
    }
    for (let v = 0; v < RV; v++) {
      const iv = v >> 1;
      for (let u = 0; u < RU; u++) {
        const o = (v * RU + u) * 3;
        for (let k = 0; k < 3; k++) {
          if ((v & 1) === 0) r[o + k] = t[(iv * RU + u) * 3 + k];
          else {
            const a = t[(Math.max(0, iv - 1) * RU + u) * 3 + k];
            const b = t[(iv * RU + u) * 3 + k];
            const c = t[((iv + 1) * RU + u) * 3 + k];
            const d = t[(Math.min(NV - 1, iv + 2) * RU + u) * 3 + k];
            r[o + k] = mid(a, b, c, d);
          }
        }
      }
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
