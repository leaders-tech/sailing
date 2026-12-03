/*
Race marks in the 3D world: inflatable buoys that bob on the waves (flag colour shows the side to
leave them on: red = port, green = starboard), yellow pin buoys at the ends of the start/finish line,
and a tall glowing light beam over the next target so it can be found from far away.
Edit this file to change how marks look. Course rules live in sim/course.ts.
*/

import * as THREE from "three";
import type { Course, Rounding } from "../sim/course";

const beamVert = /* glsl */ `
  varying float vH;
  void main() {
    vH = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const beamFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  varying float vH;
  void main() {
    // Bright at the water, fading upward, with pulses running up the beam.
    float fade = pow(1.0 - vH, 1.1);
    float pulse = 0.5 + 0.5 * sin(vH * 30.0 - uTime * 5.0);
    gl_FragColor = vec4(uColor * (0.8 + 0.4 * pulse), fade * (0.6 + 0.3 * pulse));
    #include <colorspace_fragment>
  }
`;

const COLOR: Record<Rounding | "line", THREE.Color> = {
  port: new THREE.Color(0xff2a1a),
  starboard: new THREE.Color(0x19e64a),
  line: new THREE.Color(0xffc81a),
};

interface Buoy {
  mesh: THREE.Group;
  x: number;
  z: number;
  phase: number;
}

export class MarkBuoys {
  group = new THREE.Group();
  private buoys: Buoy[] = [];
  private ring: THREE.Mesh;
  private beam: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private disposables: { dispose(): void }[] = [];

  constructor(course: Course) {
    const bodyGeo = new THREE.CylinderGeometry(0.75, 0.9, 1.9, 20);
    const topGeo = new THREE.ConeGeometry(0.75, 0.6, 20);
    const poleGeo = new THREE.CylinderGeometry(0.03, 0.03, 2.6, 6);
    const flagGeo = new THREE.PlaneGeometry(0.9, 0.55);
    const pinGeo = new THREE.SphereGeometry(0.7, 16, 10);
    const ringGeo = new THREE.TorusGeometry(1.6, 0.08, 6, 32);
    const orange = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.45 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xffd21a, roughness: 0.45 });
    const pole = new THREE.MeshStandardMaterial({ color: 0x333333 });
    const redFlag = new THREE.MeshStandardMaterial({ color: 0xe02424, side: THREE.DoubleSide });
    const greenFlag = new THREE.MeshStandardMaterial({ color: 0x16a34a, side: THREE.DoubleSide });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7cf0ff, transparent: true, opacity: 0.5 });
    this.disposables.push(bodyGeo, topGeo, poleGeo, flagGeo, pinGeo, ringGeo, orange, yellow, pole, redFlag, greenFlag, ringMat);

    const seen = new Set<string>();
    for (const mark of course.marks) {
      const key = `${mark.x.toFixed(1)},${mark.z.toFixed(1)}`;
      if (seen.has(key)) continue; // the same buoy can be rounded twice
      seen.add(key);
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, orange);
      body.position.y = 0.4;
      const top = new THREE.Mesh(topGeo, orange);
      top.position.y = 1.65;
      const p = new THREE.Mesh(poleGeo, pole);
      p.position.y = 3.0;
      const f = new THREE.Mesh(flagGeo, mark.rounding === "port" ? redFlag : greenFlag);
      f.position.set(0.45, 4.0, 0);
      for (const m of [body, top, p, f]) m.castShadow = true;
      g.add(body, top, p, f);
      this.addBuoy(g, mark.x, mark.z);
    }
    // Start/finish line ends: yellow pin buoys.
    const lines = course.finishLine === course.startLine ? [course.startLine] : [course.startLine, course.finishLine];
    for (const l of lines) {
      for (const [x, z] of [
        [l.ax, l.az],
        [l.bx, l.bz],
      ]) {
        const g = new THREE.Group();
        const ball = new THREE.Mesh(pinGeo, yellow);
        ball.position.y = 0.3;
        const p = new THREE.Mesh(poleGeo, pole);
        p.position.y = 1.6;
        ball.castShadow = true;
        g.add(ball, p);
        this.addBuoy(g, x, z);
      }
    }

    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.group.add(this.ring);

    // Light beam: an open, see-through cylinder in a strong colour, so it shows against sea and sky.
    const beamGeo = new THREE.CylinderGeometry(1.6, 1.0, 140, 16, 1, true);
    beamGeo.translate(0, 70, 0);
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      uniforms: { uColor: { value: COLOR.line.clone() }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.frustumCulled = false;
    this.group.add(this.beam);
    this.disposables.push(beamGeo, this.beamMat);
  }

  private addBuoy(mesh: THREE.Group, x: number, z: number) {
    mesh.position.set(x, 0, z);
    this.group.add(mesh);
    this.buoys.push({ mesh, x, z, phase: x * 0.37 + z * 0.11 });
  }

  /** Bob the buoys and put the beam and ring over the next target. */
  update(
    time: number,
    target: { x: number; z: number; rounding: Rounding | "line" },
    waterHeight: (x: number, z: number) => number,
    viewer: { x: number; z: number },
  ) {
    for (const b of this.buoys) {
      b.mesh.position.y = waterHeight(b.x, b.z);
      b.mesh.rotation.z = Math.sin(time * 1.3 + b.phase) * 0.08;
      b.mesh.rotation.x = Math.cos(time * 1.1 + b.phase) * 0.08;
    }
    const h = waterHeight(target.x, target.z);
    this.beam.position.set(target.x, h, target.z);
    // Far away, make the beam wider and taller so it still shows up as a clear line on screen.
    const far = Math.max(1, Math.hypot(target.x - viewer.x, target.z - viewer.z) / 120);
    this.beam.scale.set(far, Math.min(2.5, 0.6 + far * 0.4), far);
    this.beamMat.uniforms.uTime.value = time;
    this.beamMat.uniforms.uColor.value.copy(COLOR[target.rounding]);
    this.ring.position.set(target.x, h + 0.15, target.z);
    this.ring.visible = target.rounding !== "line";
    this.ring.scale.setScalar(1 + 0.15 * Math.sin(time * 4));
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
