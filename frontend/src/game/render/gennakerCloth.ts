/*
Gennaker cloth: a small mass-spring (Verlet) cloth simulation so the big downwind sail billows,
curls at the luff, and flogs when the wind comes from too far ahead. It also animates the sail
coming out of (and going back into) a hatch at the bow, with a retractable bowsprit.
Purely visual: the forces that move the boat come from sim/boat.ts. Edit this file to change how the
gennaker looks or moves. Copy it as a starting point for another cloth (a flag, a spinnaker).

Local boat frame: x = starboard, y = up, z = aft (the bow points to -z).
*/

import * as THREE from "three";
import type { SailState } from "../sim/boat";
import { clamp, DEG, smoothstep } from "../sim/math";

const NU = 11; // columns: luff (u = 0) to leech (u = 1)
const NV = 13; // rows: foot (v = 0) to head (v = 1)
const SUBSTEP = 1 / 90;
const ITERATIONS = 8;

export interface GennakerVisualInput {
  /** 0 = stowed in the bow hatch, 1 = fully set. */
  deploy: number;
  /** 0 = sheet trimmed in, 1 = eased. */
  sheet: number;
  /** Apparent wind angle (+ = from starboard) and speed, m/s. */
  awa: number;
  aws: number;
  state: SailState;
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
    for (let v = 0; v < NV; v++) {
      for (let u = 0; u < NU; u++) {
        const fu = u / (NU - 1);
        const fv = v / (NV - 1);
        uvs.push(fu, fv);
        // Coloured panels: red body, a white band and a navy head.
        const c = fv > 0.78 ? navy : fv > 0.52 && fv < 0.64 ? white : red;
        colors.push(c.r, c.g, c.b);
        if (u < NU - 1 && v < NV - 1) {
          const a = id(u, v);
          idx.push(a, a + 1, a + NU, a + 1, a + NU + 1, a + NU);
        }
      }
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    this.geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    this.geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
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

  /** Put every particle back into the hatch. */
  private stow() {
    const h = this.g.hatch;
    for (let i = 0; i < NU * NV; i++) {
      this.pos.set([h.x + (Math.random() - 0.5) * 0.05, h.y + (Math.random() - 0.5) * 0.05, h.z], i * 3);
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

    // Clew side: leeward, with a little hysteresis so it does not flip around dead downwind.
    if (input.awa > 0.09) this.side = -1;
    else if (input.awa < -0.09) this.side = 1;

    const s = Math.max(0.04, size);
    const tack = this.tmpA.copy(g.hatch).lerp(g.bowspritEnd, size);
    const head = this.tmpB.copy(g.hatch).lerp(g.head, s);
    const block = new THREE.Vector3(g.sheetBlock.x * this.side, g.sheetBlock.y, g.sheetBlock.z);
    const sheetLen = (3.0 + 5.0 * clamp(input.sheet, 0, 1)) * s + 0.2;

    // Air moves toward (-sin a, 0, cos a) in the boat frame.
    const wx = -Math.sin(input.awa);
    const wz = Math.cos(input.awa);
    // Not real pressure: tuned so the cloth fills in a light breeze and stays stable in a gale.
    const press = Math.min(140, 2.5 * input.aws * input.aws + 12);
    // Flapping: when the physics says the sail luffs, or the wind is too far forward for this sail.
    const tooClose = 1 - smoothstep(40 * DEG, 70 * DEG, Math.abs(input.awa));
    const flog = Math.max(input.state === "luffing" || input.state === "eased" ? 1 : 0.12, tooClose);

    this.accumulator = Math.min(this.accumulator + Math.min(input.dt, 0.05), SUBSTEP * 4);
    const p = this.pos;
    const q = this.prev;
    while (this.accumulator >= SUBSTEP) {
      this.accumulator -= SUBSTEP;
      const h2 = SUBSTEP * SUBSTEP;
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
          // Wind pressure pushes the cloth along its normal; flutter makes a flapping sail ripple.
          const dot = nx * wx + nz * wz;
          const fu = u / (NU - 1);
          const ripple = Math.sin(input.time * 21 - fu * 8 + v * 0.9) * flog * 0.35 * (0.3 + fu);
          const f = press * (dot + ripple * (1 - Math.abs(dot)));
          const ax = nx * f;
          const ay = ny * f - 9.81;
          const az = nz * f;
          const x = p[o];
          const y = p[o + 1];
          const z = p[o + 2];
          const damp = 0.985;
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
    (this.geo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    this.geo.computeVertexNormals();
    const lp = this.sheetLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    const co = (NU - 1) * 3;
    lp.setXYZ(0, p[co], p[co + 1], p[co + 2]);
    lp.setXYZ(1, block.x, block.y, block.z);
    lp.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
