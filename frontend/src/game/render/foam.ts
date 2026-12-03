/*
Wake foam simulation on the GPU. A texture that follows the boat stores foam amount.
Every frame the old foam fades, swirls along a curl-noise flow (eddies), and spreads a little,
then new foam blobs from the hull, stern, and bow waves are stamped in.
Edit this file to change how long the wake lasts or how it swirls.
*/

import * as THREE from "three";

export interface FoamBlob {
  x: number;
  z: number;
  vx: number;
  vz: number;
  size: number;
  strength: number; // foam added per second
  life: number;
  maxLife: number;
}

const MAX_BLOBS = 3000;

const fullscreenVert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const decayFrag = /* glsl */ `
  uniform sampler2D uPrev;
  uniform vec2 uShift;   // texture offset since last frame
  uniform float uDecay;
  uniform float uTime;
  uniform float uDt;
  uniform float uTexel;
  uniform vec3 uWorld; // x, z = texture centre in the world, y = size in metres
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float pot(vec2 p) { return vnoise(p) + 0.5 * vnoise(p * 2.1 + 3.7); }

  void main() {
    vec2 uv = vUv + uShift;
    // Curl of a noise field gives a swirling, divergence-free flow.
    vec2 world = uWorld.xz + (uv - 0.5) * uWorld.y;
    vec2 p = world * 0.08 + vec2(uTime * 0.03, -uTime * 0.02);
    float e = 0.02;
    float dx = pot(p + vec2(e, 0.0)) - pot(p - vec2(e, 0.0));
    float dy = pot(p + vec2(0.0, e)) - pot(p - vec2(0.0, e));
    vec2 curl = vec2(dy, -dx) / (2.0 * e);
    uv -= curl * 0.16 * uDt / uWorld.y;
    float c = texture2D(uPrev, uv).r;
    float s = texture2D(uPrev, uv + vec2(uTexel, 0.0)).r + texture2D(uPrev, uv - vec2(uTexel, 0.0)).r
            + texture2D(uPrev, uv + vec2(0.0, uTexel)).r + texture2D(uPrev, uv - vec2(0.0, uTexel)).r;
    float v = mix(c, s * 0.25, 0.06);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) v = 0.0;
    gl_FragColor = vec4(v * uDecay, 0.0, 0.0, 1.0);
  }
`;

const stampVert = /* glsl */ `
  attribute float aStrength;
  attribute float aSize;
  uniform vec3 uOrigin; // x, z centre, y size
  uniform float uRes;
  varying float vStrength;
  void main() {
    vec2 rel = (position.xz - uOrigin.xz) / uOrigin.y;
    gl_Position = vec4(rel * 2.0, 0.0, 1.0);
    gl_PointSize = max(1.5, aSize / uOrigin.y * uRes);
    vStrength = aStrength;
  }
`;

const stampFrag = /* glsl */ `
  varying float vStrength;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    // Soft-edged dot with a denser core, so lines of dots read as thin streaks.
    float a = (1.0 - smoothstep(0.15, 1.0, r)) * (0.6 + 0.4 * (1.0 - smoothstep(0.0, 0.45, r)));
    gl_FragColor = vec4(vStrength * a, 0.0, 0.0, 1.0);
  }
`;

export class FoamField {
  readonly size: number;
  readonly resolution: number;
  origin = new THREE.Vector2();
  blobs: FoamBlob[] = [];
  private targets: THREE.WebGLRenderTarget[];
  private current = 0;
  private quadScene = new THREE.Scene();
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private decayMaterial: THREE.ShaderMaterial;
  private stampScene = new THREE.Scene();
  private stampMaterial: THREE.ShaderMaterial;
  private stampGeometry: THREE.BufferGeometry;
  private positions = new Float32Array(MAX_BLOBS * 3);
  private strengths = new Float32Array(MAX_BLOBS);
  private sizes = new Float32Array(MAX_BLOBS);

  constructor(size = 340, resolution = 1024) {
    this.size = size;
    this.resolution = resolution;
    const opts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    };
    this.targets = [new THREE.WebGLRenderTarget(resolution, resolution, opts), new THREE.WebGLRenderTarget(resolution, resolution, opts)];

    this.decayMaterial = new THREE.ShaderMaterial({
      vertexShader: fullscreenVert,
      fragmentShader: decayFrag,
      uniforms: {
        uPrev: { value: null },
        uShift: { value: new THREE.Vector2() },
        uDecay: { value: 1 },
        uTime: { value: 0 },
        uDt: { value: 0 },
        uTexel: { value: 1 / resolution },
        uWorld: { value: new THREE.Vector3(0, size, 0) },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.decayMaterial);
    quad.frustumCulled = false;
    this.quadScene.add(quad);

    this.stampGeometry = new THREE.BufferGeometry();
    this.stampGeometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.stampGeometry.setAttribute("aStrength", new THREE.BufferAttribute(this.strengths, 1).setUsage(THREE.DynamicDrawUsage));
    this.stampGeometry.setAttribute("aSize", new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.stampMaterial = new THREE.ShaderMaterial({
      vertexShader: stampVert,
      fragmentShader: stampFrag,
      uniforms: { uOrigin: { value: new THREE.Vector3(0, size, 0) }, uRes: { value: resolution } },
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    });
    const points = new THREE.Points(this.stampGeometry, this.stampMaterial);
    points.frustumCulled = false;
    this.stampScene.add(points);
  }

  get texture(): THREE.Texture {
    return this.targets[this.current].texture;
  }

  /** Uniform value for the ocean shader: (centre x, size, centre z). */
  originUniform(out: THREE.Vector3) {
    out.set(this.origin.x, this.size, this.origin.y);
  }

  emit(blob: Omit<FoamBlob, "life">) {
    if (this.blobs.length >= MAX_BLOBS) this.blobs.shift();
    this.blobs.push({ ...blob, life: blob.maxLife });
  }

  update(renderer: THREE.WebGLRenderer, centerX: number, centerZ: number, dt: number, time: number) {
    // Snap the texture to whole texels so the foam does not smear when the boat moves.
    const texel = this.size / this.resolution;
    const nx = Math.round(centerX / texel) * texel;
    const nz = Math.round(centerZ / texel) * texel;
    const shiftX = (nx - this.origin.x) / this.size;
    const shiftZ = (nz - this.origin.y) / this.size;
    this.origin.set(nx, nz);

    const prev = this.targets[this.current];
    const next = this.targets[1 - this.current];
    const u = this.decayMaterial.uniforms;
    u.uPrev.value = prev.texture;
    u.uShift.value.set(shiftX, shiftZ);
    u.uDecay.value = Math.exp(-dt / 16);
    u.uTime.value = time;
    u.uDt.value = dt;
    u.uWorld.value.set(nx, this.size, nz);

    // Move blobs and fill the stamp buffers.
    let n = 0;
    const alive: FoamBlob[] = [];
    for (const b of this.blobs) {
      b.life -= dt;
      if (b.life <= 0) continue;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      const k = Math.exp(-dt * 0.35);
      b.vx *= k;
      b.vz *= k;
      alive.push(b);
      if (n < MAX_BLOBS) {
        this.positions[n * 3] = b.x;
        this.positions[n * 3 + 1] = 0;
        this.positions[n * 3 + 2] = b.z;
        const fadeIn = Math.min(1, (b.maxLife - b.life) * 8);
        this.strengths[n] = b.strength * dt * (b.life / b.maxLife) * fadeIn;
        this.sizes[n] = b.size * (1 + (1 - b.life / b.maxLife) * 0.3);
        n++;
      }
    }
    this.blobs = alive;
    this.stampGeometry.setDrawRange(0, n);
    for (const name of ["position", "aStrength", "aSize"]) {
      (this.stampGeometry.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
    this.stampMaterial.uniforms.uOrigin.value.set(this.origin.x, this.size, this.origin.y);

    const oldTarget = renderer.getRenderTarget();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(next);
    renderer.clear();
    renderer.render(this.quadScene, this.quadCamera);
    renderer.render(this.stampScene, this.quadCamera);
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldAutoClear;
    this.current = 1 - this.current;
  }

  dispose() {
    this.targets.forEach((t) => t.dispose());
    this.decayMaterial.dispose();
    this.stampMaterial.dispose();
    this.stampGeometry.dispose();
  }
}
