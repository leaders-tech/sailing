/*
Ocean surface: a camera-centred radial mesh displaced by Gerstner waves in the vertex shader,
with sky reflections, sun glitter, subsurface colour, whitecaps, wake foam, and distance haze.
Edit this file to change how the water looks. Wave shapes come from sim/waves.ts.
*/

import * as THREE from "three";
import { WAVE_COUNT, type WaveSet } from "../sim/waves";

function buildRadialGrid(rings: number, segments: number, innerStep: number, radius: number): THREE.BufferGeometry {
  // Ring radii grow geometrically: dense near the camera, sparse at the horizon.
  const radii: number[] = [0];
  let r = innerStep;
  let step = innerStep;
  const growth = Math.pow(radius / innerStep, 1 / rings) ** 0.5;
  while (r < radius && radii.length < rings + 1) {
    radii.push(r);
    step *= growth;
    r += step;
  }
  radii.push(radius);
  const positions: number[] = [];
  const indices: number[] = [];
  positions.push(0, 0, 0);
  for (let i = 1; i < radii.length; i++) {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * radii[i], 0, Math.sin(a) * radii[i]);
    }
  }
  for (let j = 0; j < segments; j++) {
    indices.push(0, 1 + ((j + 1) % segments), 1 + j);
  }
  for (let i = 1; i < radii.length - 1; i++) {
    const base = 1 + (i - 1) * segments;
    const next = base + segments;
    for (let j = 0; j < segments; j++) {
      const j2 = (j + 1) % segments;
      indices.push(base + j, base + j2, next + j);
      indices.push(base + j2, next + j2, next + j);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 2);
  return geo;
}

const vertexShader = /* glsl */ `
  #define WAVES ${WAVE_COUNT}
  uniform float uTime;
  uniform vec4 uWaveA[WAVES];
  uniform vec4 uWaveB[WAVES];
  uniform vec3 uCenter;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vHeight;

  void main() {
    vec3 p = position + vec3(uCenter.x, 0.0, uCenter.z);
    float dist = length(position.xz);
    float spacing = max(0.35, dist * 0.022);
    vec3 disp = vec3(0.0);
    vec3 n = vec3(0.0, 1.0, 0.0);
    float crest = 0.0;
    for (int i = 0; i < WAVES; i++) {
      vec4 a = uWaveA[i];
      vec4 b = uWaveB[i];
      float lambda = 6.2831853 / a.z;
      // Fade waves the mesh is too coarse to show, so the horizon does not shimmer.
      float fade = clamp(lambda / (spacing * 5.0) - 0.4, 0.0, 1.0);
      float amp = a.w * fade;
      float theta = a.z * dot(a.xy, p.xz) - b.y * uTime + b.z;
      float c = cos(theta);
      float s = sin(theta);
      disp.x += b.x * amp * a.x * c;
      disp.z += b.x * amp * a.y * c;
      disp.y += amp * s;
      n.x -= a.x * a.z * amp * c;
      n.z -= a.y * a.z * amp * c;
      n.y -= b.x * a.z * amp * s;
      crest += b.x * a.z * amp * s;
    }
    vec3 world = p + disp;
    vWorld = world;
    vNormal = n;
    vCrest = crest;
    vHeight = disp.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform samplerCube uEnv;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizon;
  uniform sampler2D uFoam;
  uniform vec3 uFoamOrigin; // x, z = world centre, y = size
  uniform float uSeaState;
  uniform vec2 uWindDir;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vHeight;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return v;
  }

  // Small ripples that only change the normal: cheap detail close to the camera.
  vec2 ripples(vec2 p, float dist) {
    vec2 g = vec2(0.0);
    float fadeNear = 1.0 - smoothstep(30.0, 260.0, dist);
    if (fadeNear <= 0.0) return g;
    for (int i = 0; i < 9; i++) {
      float fi = float(i);
      float ang = fi * 2.399 + 0.3;
      vec2 d = normalize(uWindDir + 1.1 * vec2(cos(ang), sin(ang)));
      float lambda = 1.9 * pow(0.77, fi) * (0.85 + 0.3 * fract(fi * 0.618));
      float k = 6.2831853 / lambda;
      float w = sqrt(9.81 * k);
      float amp = lambda * 0.009 * (0.5 + 0.5 * uSeaState);
      float th = k * dot(d, p) - w * uTime + fi * 4.1;
      // Fade each ripple as it shrinks below a pixel.
      float px = dist * 0.0015 + 0.002;
      float aa = clamp(lambda / (px * 12.0) - 0.5, 0.0, 1.0);
      g += d * k * amp * cos(th) * aa;
    }
    return g * fadeNear;
  }

  void main() {
    vec3 toCam = cameraPosition - vWorld;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec2 rg = ripples(vWorld.xz, dist);
    vec3 N = normalize(vNormal + vec3(-rg.x, 0.0, -rg.y));
    if (dot(N, V) < 0.0) N = normalize(N + V * (0.01 - dot(N, V)));

    float nv = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    vec3 sky = textureCube(uEnv, R).rgb;

    // Water body: deep blue with green-cyan light scattered through the wave crests.
    vec3 deep = vec3(0.004, 0.028, 0.052);
    vec3 scatter = vec3(0.02, 0.22, 0.21);
    float crestLight = clamp(vHeight * 0.45 + 0.35, 0.0, 1.0);
    float backLit = pow(max(dot(V, -uSunDir * vec3(1.0, 0.0, 1.0) + vec3(0.0, 0.25, 0.0)), 0.0), 3.0);
    float sunUp = clamp(uSunDir.y * 2.0, 0.0, 1.0);
    vec3 body = deep + scatter * (0.18 + 0.55 * crestLight * (0.4 + backLit)) * sunUp;
    body *= 0.6 + 0.4 * max(dot(N, uSunDir), 0.0);

    vec3 col = mix(body, sky, fresnel);

    // Sun glitter: a tight highlight plus a broader sheen.
    float sd = max(dot(R, uSunDir), 0.0);
    col += uSunColor * (pow(sd, 900.0) * 14.0 + pow(sd, 90.0) * 0.35) * sunUp;

    // Foam: whitecaps on steep crests (more in strong wind) and the boat's wake.
    vec2 fuv = (vWorld.xz - uFoamOrigin.xz) / uFoamOrigin.y + 0.5;
    float wake = 0.0;
    if (fuv.x > 0.0 && fuv.x < 1.0 && fuv.y > 0.0 && fuv.y < 1.0) {
      float edge = smoothstep(0.0, 0.08, min(min(fuv.x, 1.0 - fuv.x), min(fuv.y, 1.0 - fuv.y)));
      wake = texture2D(uFoam, fuv).r * edge;
    }
    float capThreshold = mix(0.92, 0.55, clamp(uSeaState - 0.6, 0.0, 1.0));
    float caps = smoothstep(capThreshold, capThreshold + 0.18, vCrest) * smoothstep(0.7, 1.3, uSeaState);
    float detail = fbm(vWorld.xz * 1.4 + vec2(uTime * 0.05, 0.0));
    float detail2 = fbm(vWorld.xz * 4.3 - vec2(0.0, uTime * 0.08));
    float wakeFoam = smoothstep(0.25, 0.85, wake * (0.3 + 1.2 * detail) - detail2 * 0.35);
    float capFoam = smoothstep(0.35, 0.75, caps * (0.4 + detail));
    float foam = clamp(max(wakeFoam, capFoam), 0.0, 1.0);
    // Thin bubbly water under the foam turns turquoise.
    col = mix(col, col + vec3(0.02, 0.09, 0.09) * sunUp, clamp(wake * 1.5, 0.0, 1.0) * (1.0 - fresnel));
    vec3 foamCol = vec3(0.92, 0.96, 0.98) * (0.55 + 0.45 * max(dot(N, uSunDir), 0.0)) * (0.35 + 0.65 * sunUp) * 1.6 + sky * 0.15;
    col = mix(col, foamCol, foam * 0.92);

    // Haze toward the horizon.
    float haze = 1.0 - exp(-dist * 0.00022);
    haze = haze * haze;
    col = mix(col, uHorizon, clamp(haze, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Ocean {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  private waveA = new Float32Array(WAVE_COUNT * 4);
  private waveB = new Float32Array(WAVE_COUNT * 4);

  constructor(waves: WaveSet, env: THREE.Texture, foam: THREE.Texture) {
    const geometry = buildRadialGrid(170, 360, 0.3, 9000);
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uWaveA: { value: this.waveA },
        uWaveB: { value: this.waveB },
        uCenter: { value: new THREE.Vector3() },
        uEnv: { value: env },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uHorizon: { value: new THREE.Color(0.6, 0.7, 0.8) },
        uFoam: { value: foam },
        uFoamOrigin: { value: new THREE.Vector3(0, 300, 0) },
        uSeaState: { value: 1 },
        uWindDir: { value: new THREE.Vector2(0, 1) },
      },
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.setWaves(waves);
  }

  setWaves(waves: WaveSet) {
    waves.toUniforms(this.waveA, this.waveB);
    this.material.uniforms.uSeaState.value = waves.seaState;
  }

  update(time: number, camera: THREE.Camera) {
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uCenter.value.set(camera.position.x, 0, camera.position.z);
  }
}
