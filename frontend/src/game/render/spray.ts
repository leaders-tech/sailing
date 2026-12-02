/*
Spray particles: water droplets thrown from the bow when the boat is fast or slams into waves.
Edit this file to change how spray looks or moves. The emitting logic lives in Game.ts.
*/

import * as THREE from "three";

const MAX = 2500;

const vert = /* glsl */ `
  attribute float aLife;
  attribute float aSize;
  varying float vLife;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * 420.0 / -mv.z;
    vLife = aLife;
  }
`;

const frag = /* glsl */ `
  uniform vec3 uLight;
  varying float vLife;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float a = (1.0 - r * r) * clamp(vLife * 2.5, 0.0, 1.0) * 0.55;
    gl_FragColor = vec4(uLight, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Spray {
  points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private count = 0;
  private geometry = new THREE.BufferGeometry();
  material: THREE.ShaderMaterial;

  constructor() {
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aLife", new THREE.BufferAttribute(this.life, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { uLight: { value: new THREE.Color(0.85, 0.9, 0.95) } },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number) {
    if (this.count >= MAX) return;
    const i = this.count++;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = life;
    this.size[i] = size;
  }

  /** Moves droplets. `onLand` is called when a droplet falls back into the sea. */
  update(dt: number, waterHeight: (x: number, z: number) => number, onLand: (x: number, z: number) => void) {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      const o = i * 3;
      this.vel[o + 1] -= 9.81 * dt;
      const drag = Math.exp(-dt * 0.9);
      this.vel[o] *= drag;
      this.vel[o + 2] *= drag;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      this.size[i] *= 1 + dt * 0.6;
      let dead = this.life[i] <= 0;
      if (!dead && this.vel[o + 1] < 0 && (i & 3) === 0) {
        if (this.pos[o + 1] < waterHeight(this.pos[o], this.pos[o + 2])) {
          onLand(this.pos[o], this.pos[o + 2]);
          dead = true;
        }
      }
      if (dead) {
        const last = --this.count;
        this.pos.copyWithin(o, last * 3, last * 3 + 3);
        this.vel.copyWithin(o, last * 3, last * 3 + 3);
        this.life[i] = this.life[last];
        this.size[i] = this.size[last];
        continue;
      }
      i++;
    }
    this.geometry.setDrawRange(0, this.count);
    for (const name of ["position", "aLife", "aSize"]) {
      (this.geometry.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
