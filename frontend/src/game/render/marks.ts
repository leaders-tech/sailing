/*
Floating race marks (inflatable buoys with a flag) that bob on the waves.
Edit this file to change how marks look. Course logic lives in sim/course.ts.
*/

import * as THREE from "three";
import type { Mark } from "../sim/course";

export class MarkBuoys {
  group = new THREE.Group();
  private buoys: { mesh: THREE.Group; mark: Mark; ring: THREE.Mesh }[] = [];
  private disposables: { dispose(): void }[] = [];

  constructor(marks: Mark[]) {
    const bodyGeo = new THREE.CylinderGeometry(0.75, 0.9, 1.9, 20);
    const topGeo = new THREE.ConeGeometry(0.75, 0.6, 20);
    const poleGeo = new THREE.CylinderGeometry(0.03, 0.03, 2.6, 6);
    const flagGeo = new THREE.PlaneGeometry(0.9, 0.55);
    const ringGeo = new THREE.TorusGeometry(1.6, 0.08, 6, 32);
    const orange = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.45 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xffd21a, roughness: 0.45 });
    const pole = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const flag = new THREE.MeshStandardMaterial({ color: 0x1a5cff, side: THREE.DoubleSide });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7cf0ff, transparent: true, opacity: 0.5 });
    this.disposables.push(bodyGeo, topGeo, poleGeo, flagGeo, ringGeo, orange, yellow, pole, flag, ringMat);

    const seen = new Map<string, THREE.Group>();
    for (const mark of marks) {
      const key = `${mark.x.toFixed(1)},${mark.z.toFixed(1)}`;
      const existing = seen.get(key);
      if (existing) {
        this.buoys.push({ mesh: existing, mark, ring: existing.userData.ring as THREE.Mesh });
        continue;
      }
      const g = new THREE.Group();
      const mat = mark.name === "Finish" ? yellow : orange;
      const body = new THREE.Mesh(bodyGeo, mat);
      body.position.y = 0.4;
      const top = new THREE.Mesh(topGeo, mat);
      top.position.y = 1.65;
      const p = new THREE.Mesh(poleGeo, pole);
      p.position.y = 3.0;
      const f = new THREE.Mesh(flagGeo, flag);
      f.position.set(0.45, 4.0, 0);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.15;
      ring.visible = false;
      for (const m of [body, top, p, f]) m.castShadow = true;
      g.add(body, top, p, f, ring);
      g.userData.ring = ring;
      g.position.set(mark.x, 0, mark.z);
      this.group.add(g);
      seen.set(key, g);
      this.buoys.push({ mesh: g, mark, ring });
    }
  }

  update(time: number, nextIndex: number, waterHeight: (x: number, z: number) => number) {
    for (const b of this.buoys) b.ring.visible = false;
    this.buoys.forEach((b, i) => {
      const h = waterHeight(b.mark.x, b.mark.z);
      b.mesh.position.y = h;
      b.mesh.rotation.z = Math.sin(time * 1.3 + b.mark.x) * 0.08;
      b.mesh.rotation.x = Math.cos(time * 1.1 + b.mark.z) * 0.08;
      if (i === nextIndex) {
        b.ring.visible = true;
        b.ring.scale.setScalar(1 + 0.15 * Math.sin(time * 4));
      }
    });
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
