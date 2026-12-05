/*
Procedural 3D windsurf board: a flat board, a fin, a mast on a mast foot, a wishbone boom, one sail
that swings with the physics sail angle, and a simple rider who hangs out to windward on the boom.
Used for any yacht with `board` rules (sim/board.ts) instead of YachtModel.
Edit this file to change how the board looks. Copy it for another boat with its own simple model.

Local frame: x = starboard, y = up, z = aft (the bow points to -z). y = 0 is the waterline.
*/

import * as THREE from "three";
import { hullShape } from "../sim/hull";
import { clamp, DEG, smoothstep } from "../sim/math";
import type { YachtSpec } from "../sim/yachts";
import { makeTranslucent } from "./translucent";
import { buildDeck, buildHull, SailMesh, type BoatLook, type YachtVisualInput } from "./yachtModel";

export class BoardModel {
  group = new THREE.Group();
  spec: YachtSpec;
  private rig = new THREE.Group();
  private rider = new THREE.Group();
  private sail: SailMesh;
  private sailAngle = 0;
  private sailAngleVel = 0;
  private deckY: number;
  private disposables: { dispose(): void }[] = [];

  constructor(spec: YachtSpec, look: BoatLook = {}) {
    this.spec = spec;
    const shape = hullShape(spec);
    this.deckY = shape.sheer(0.5 - spec.mastX / spec.loa);

    const hullMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide });
    const padMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.5 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd0d4da, roughness: 0.3, metalness: 0.8 });
    const suitMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.7 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a37c, roughness: 0.8 });
    const vestMat = new THREE.MeshStandardMaterial({ color: look.sail ?? 0xff7a1a, roughness: 0.7 });
    const sailMat = new THREE.MeshPhysicalMaterial({ color: look.sail ?? 0xf1eee4, roughness: 0.6, sheen: 0.4, side: THREE.DoubleSide });
    makeTranslucent(sailMat, 0.55);
    this.disposables.push(hullMat, padMat, darkMat, metalMat, suitMat, skinMat, vestMat, sailMat);

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.group) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      this.disposables.push(geo);
      return m;
    };

    // Board and deck pad, fin under the tail.
    add(buildHull(spec, look.hull), hullMat);
    add(buildDeck(spec, false), padMat);
    const fin = add(new THREE.BoxGeometry(0.02, spec.keelDepth, 0.16), darkMat);
    fin.position.set(0, -spec.keelDepth / 2 - 0.03, spec.loa * 0.38);

    // Rig: it pivots on the mast foot, so the whole sail, mast and boom turn together.
    const foot = new THREE.Vector3(0, this.deckY, -spec.mastX);
    this.rig.position.copy(foot);
    this.group.add(this.rig);
    const mast = add(new THREE.CylinderGeometry(0.022, 0.03, spec.mastHeight, 8), metalMat, this.rig);
    mast.position.set(0, spec.mastHeight / 2, 0);
    // Wishbone boom: two thin arcs around the sail at chest height.
    for (const side of [-1, 1]) {
      const arc = add(new THREE.TorusGeometry(spec.boomLength / 2, 0.016, 6, 24, Math.PI), darkMat, this.rig);
      arc.rotation.set(Math.PI / 2, 0, (side * Math.PI) / 2);
      arc.scale.set(1, 0.18, 1);
      arc.position.set(0, spec.boomHeight, spec.boomLength / 2);
    }
    this.sail = new SailMesh(sailMat);
    this.group.add(this.sail.mesh);

    // Rider: legs, body, head and arms out to the boom. Placed each frame on the windward side.
    const legs = add(new THREE.CylinderGeometry(0.07, 0.08, 0.85, 8), suitMat, this.rider);
    legs.position.set(0, 0.42, 0);
    const body = add(new THREE.CapsuleGeometry(0.15, 0.45, 4, 8), vestMat, this.rider);
    body.position.set(0, 1.12, 0);
    const head = add(new THREE.SphereGeometry(0.11, 12, 10), skinMat, this.rider);
    head.position.set(0, 1.55, 0);
    for (const z of [-0.18, 0.18]) {
      const arm = add(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6), suitMat, this.rider);
      arm.rotation.z = Math.PI / 2;
      arm.position.set(0.3, 1.3, z);
    }
    this.group.add(this.rider);
  }

  /** Where a camera stands for the helm view: just behind the rider's head. */
  helmPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, this.spec.freeboard + 1.75, this.spec.loa * 0.42);
  }

  update(input: YachtVisualInput) {
    const spec = this.spec;
    const dt = Math.min(input.dt, 0.05);
    const acc = (input.main.angle - this.sailAngle) * 40 - this.sailAngleVel * Math.sqrt(40) * 1.1;
    this.sailAngleVel = clamp(this.sailAngleVel + acc * dt, -5, 5);
    this.sailAngle += this.sailAngleVel * dt;
    const angle = this.sailAngle;
    this.rig.rotation.y = angle;

    const foot = new THREE.Vector3(0, this.deckY, -spec.mastX);
    const fullness = 0.03 + 0.09 * smoothstep(1 * DEG, 8 * DEG, input.main.aoa);
    const flutter = input.main.state === "luffing" || input.main.state === "eased" ? 1 - smoothstep(0, 4 * DEG, input.main.aoa) : 0;
    const top = spec.mastHeight - 0.1;
    this.sail.update((fv, r) => {
      const y = 0.25 + fv * (top - 0.25);
      r.luff.set(foot.x, foot.y + y, foot.z + 0.03);
      // Widest at the boom, narrowing to the head and a little toward the foot.
      const atBoom = y / spec.boomHeight;
      r.chord = spec.boomLength * (y < spec.boomHeight ? 0.75 + 0.25 * atBoom : Math.max(0.06, 1 - ((y - spec.boomHeight) / (top - spec.boomHeight)) ** 0.9));
      r.angle = angle + (angle >= 0 ? 1 : -1) * 8 * DEG * fv;
      r.depth = fullness;
      r.flutter = flutter;
    }, input.time);

    // The rider stands on the windward side (away from the sail) and leans out against the pull.
    const windward = angle >= 0 ? -1 : 1;
    this.rider.position.set(windward * 0.18, this.deckY, -spec.mastX + 0.75);
    // The arms are built pointing to +x: mirror the rider so they reach for the boom.
    this.rider.scale.x = -windward;
    this.rider.rotation.set(0, 0, -windward * 0.35 * (input.main.state === "good" ? 1 : 0.4));
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
