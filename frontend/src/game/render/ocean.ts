/*
Ocean surface: a camera-centred radial mesh displaced by Gerstner waves in the vertex shader,
with chaotic ripple normals (domain-warped so the detail texture never tiles visibly), gust patches
(cat's paws), smooth wind lanes, sky reflections, sun glitter and sparkles, patchy colour, lingering
whitecaps, foam lines along the wind, wake foam, and distance haze. In a storm (uStorm > 0) crests lean forward and curl, break into
wide patches of foam, and the wind tears foam streaks across the sea. Near a surfing boat (uSurf) the
crest it rides curls and foams. Seen from below (camera under water) the surface shows the bright
window of sky straight up, dark mirror-like water at a slant, foam as light patches, and murky fog.
Edit this file to change how the water looks. Wave shapes come from sim/waves.ts.
*/

import * as THREE from "three";
import { stormFactor, WAVE_COUNT, type WaveSet } from "../sim/waves";
import { createWaterDetail } from "./waterDetail";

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
  uniform float uStorm;
  uniform vec4 uSurf; // x, z = where a boat surfs, z = strength 0..1, w = radius
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec4 vCrest; // crest sharpness now, and 0.7 s, 1.6 s, 3 s ago (whitecaps linger)
  varying float vHeight;
  varying float vSurf;

  void main() {
    vec3 p = position + vec3(uCenter.x, 0.0, uCenter.z);
    vec2 toSurf = p.xz - uSurf.xy;
    float surf = uSurf.z * exp(-dot(toSurf, toSurf) / (uSurf.w * uSurf.w));
    float dist = length(position.xz);
    float spacing = max(0.3, dist * 0.02);
    vec3 disp = vec3(0.0);
    vec3 n = vec3(0.0, 1.0, 0.0);
    vec4 crest = vec4(0.0);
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
      // Storm: the top of each long crest is pushed ahead of the wave so it leans and curls over.
      // This is only drawn; physics uses the plain Gerstner height (the shift is small and at the very top).
      float curl = (uStorm * smoothstep(8.0, 30.0, lambda) + surf * 1.6 * smoothstep(3.0, 20.0, lambda)) * amp * 0.55 * pow(max(s, 0.0), 6.0);
      disp.x += a.x * curl;
      disp.z += a.y * curl;
      n.x -= a.x * a.z * amp * c;
      n.z -= a.y * a.z * amp * c;
      n.y -= b.x * a.z * amp * s;
      // Only the longer waves make whitecaps; short ones crossing would give round blobs.
      float steep = b.x * a.z * amp * smoothstep(4.0, 14.0, lambda);
      // The same crest a moment ago: earlier time = larger phase.
      crest += steep * sin(theta + b.y * vec4(0.0, 0.7, 1.6, 3.0));
    }
    vec3 world = p + disp;
    vWorld = world;
    vNormal = n;
    vCrest = crest;
    vHeight = disp.y;
    vSurf = surf;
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
  uniform float uStorm;
  uniform float uCapSigma;
  uniform vec2 uWindDir;
  uniform vec3 uUnderColor;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec4 vCrest;
  varying float vHeight;
  varying float vSurf;

  uniform sampler2D uDetail; // rg = ripple slope, b = soft noise, a = fine noise (all tiling)

  // One layer of small ripples from the detail texture: tile size T metres, turned by ang,
  // drifting downwind. q is the position in (downwind, crosswind) metres. Returns a slope in q axes.
  vec2 rippleLayer(vec2 q, float T, float ang, float speed, float strength) {
    float c = cos(ang);
    float s = sin(ang);
    mat2 r = mat2(c, s, -s, c);
    vec2 uv = (r * q + vec2(uTime * speed, 0.0)) / T;
    vec2 g = texture2D(uDetail, uv).rg * 2.0 - 1.0;
    return transpose(r) * g * strength;
  }

  void main() {
    vec3 toCam = cameraPosition - vWorld;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec2 windAxis = uWindDir;
    vec2 crossAxis = vec2(-uWindDir.y, uWindDir.x);
    vec2 q = vec2(dot(vWorld.xz, windAxis), dot(vWorld.xz, crossAxis));
    // Domain warp: bend the texture coordinates with slow, large noise so the tiling of the detail
    // texture never lines up into a visible grid when seen from far away.
    vec2 warp = texture2D(uDetail, q / 173.0 + vec2(0.13, 0.71)).ba - 0.5;
    vec2 qw = q + warp * 9.0;
    // Gust patches (cat's paws): wide dark patches of rougher water, stretched along the wind and
    // drifting downwind, between calmer, shinier water.
    float gustN = texture2D(uDetail, vec2(qw.x / 430.0 - uTime * 0.005, qw.y / 240.0) + vec2(0.31, 0.17)).b;
    float gust = smoothstep(0.3, 0.74, gustN);
    // Wind lanes: long smooth streaks along the wind (slicks) where the ripples are flatter.
    float lane = texture2D(uDetail, vec2(qw.x / 280.0 - uTime * 0.002, qw.y / 14.0)).b;
    float slick = smoothstep(0.6, 0.78, lane) * (1.0 - 0.7 * uStorm);
    float rough = mix(0.55, 1.35, gust) * (1.0 - 0.5 * slick);
    // Several ripple layers at unrelated sizes, angles and speeds, so the tiling never lines up.
    // Mipmaps fade them smoothly with distance, so nothing shimmers.
    float windy = 0.4 + 0.6 * uSeaState;
    vec2 sq = rippleLayer(qw, 23.0, 0.31, 1.3, 0.16);
    sq += rippleLayer(qw, 7.3, -0.47, 0.9, 0.14);
    sq += rippleLayer(q, 5.1, 0.83, 0.55, 0.1);
    sq += rippleLayer(qw, 1.9, 0.13, 0.45, 0.1);
    sq += rippleLayer(q, 1.27, -1.07, 0.3, 0.07);
    sq *= windy * rough;
    vec2 slope = sq.x * windAxis + sq.y * crossAxis;
    vec3 Nup = normalize(vNormal + vec3(-slope.x, 0.0, -slope.y));
    vec3 N = Nup;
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
    // Large slow patches of slightly different colour (two sizes) break up the uniform look:
    // some water is a little greener, some a deeper blue.
    float patchCol = texture2D(uDetail, qw / 211.0 + uWindDir * uTime * 0.0004).b;
    float patchTint = texture2D(uDetail, qw / 587.0 + vec2(0.37, 0.61)).b;
    deep = mix(deep, vec3(0.006, 0.04, 0.05), smoothstep(0.35, 0.75, patchTint) * 0.8);
    vec3 body = deep * (0.75 + 0.5 * patchCol) + scatter * (0.18 + 0.55 * crestLight * (0.4 + backLit)) * sunUp;
    body *= 0.6 + 0.4 * max(dot(N, uSunDir), 0.0);

    // Storm water is greyer and darker under a heavy sky.
    body = mix(body, vec3(0.02, 0.035, 0.045), uStorm * 0.5);
    // Rough patches reflect less sky and look darker even far away, where their ripples are too small to see.
    vec3 col = mix(body, sky * (1.0 - 0.35 * uStorm) * (1.08 - 0.16 * gust + 0.06 * slick), fresnel);

    // Sun glitter: a tight highlight plus a broader sheen.
    float sd = max(dot(R, uSunDir), 0.0);
    col += uSunColor * (pow(sd, 900.0) * 14.0 + pow(sd, 90.0) * 0.35) * sunUp;
    // Sparkles: tiny facets catching the sun around the glitter path, twinkling as they move.
    // Two fine noises moving different ways multiply into short-lived bright specks.
    float sparkN = texture2D(uDetail, vWorld.xz / 0.83 + vec2(uTime * 0.06, 0.0)).a * texture2D(uDetail, vWorld.xz / 0.61 - vec2(0.0, uTime * 0.08)).a;
    float sparkle = smoothstep(0.36, 0.52, sparkN) * (1.0 - smoothstep(30.0, 160.0, dist));
    col += uSunColor * sparkle * pow(sd, 40.0) * 6.0 * sunUp * (0.5 + 0.5 * rough);

    // Foam texture: bubbly clumps, fine bubbles, and streaks along the wind.
    float clumps = texture2D(uDetail, vWorld.xz / 9.3 + vec2(uTime * 0.004, 0.0)).b;
    float bubbles = texture2D(uDetail, vWorld.xz / 2.7 - vec2(0.0, uTime * 0.01)).a;
    float streaks = texture2D(uDetail, vec2(qw.x / 31.0 - uTime * 0.01, qw.y / 4.1)).b;
    float foamTex = clumps * 0.75 + bubbles * 0.55 + streaks * 0.35 - 0.3;

    // Whitecaps: crests that get sharp enough break, in patches, more in stronger wind,
    // and the foam they leave fades behind the crest over a few seconds.
    // uCapSigma is one standard deviation of the summed crest sharpness (computed on the CPU).
    float sigma = uCapSigma;
    float capThreshold = sigma * mix(2.7, 1.8, clamp(uSeaState - 0.8, 0.0, 1.0)) - sigma * 0.6 * uStorm;
    float windOn = smoothstep(0.7, 1.1, uSeaState);
    // In a storm almost every big crest breaks, not just a few patches.
    // Patches at two sizes (and more in the gusts) so the breaking crests do not repeat.
    float patchN = texture2D(uDetail, (qw - vec2(uTime * 2.0, 0.0)) / 97.0).b * 0.5 + texture2D(uDetail, (qw + vec2(19.0, 7.0)) / 29.0).b * 0.5;
    float breakPatch = smoothstep(0.4 - 0.35 * uStorm, 0.7 - 0.3 * uStorm, patchN + 0.08 * gust - 0.04);
    vec4 brk = smoothstep(vec4(capThreshold), vec4(capThreshold + sigma * 0.7), vCrest);
    float capNow = max(max(brk.x, brk.y * 0.75), max(brk.z * 0.45, brk.w * 0.22));
    float caps = capNow * breakPatch * windOn;
    float capFoam = smoothstep(0.3, 0.75, caps * (0.2 + 1.1 * foamTex));
    float capThin = smoothstep(0.05, 0.4, caps) * 0.25;

    // Wake foam from the boat (FoamField texture), broken up by the foam texture.
    vec2 fuv = (vWorld.xz - uFoamOrigin.xz) / uFoamOrigin.y + 0.5;
    float wake = 0.0;
    if (fuv.x > 0.0 && fuv.x < 1.0 && fuv.y > 0.0 && fuv.y < 1.0) {
      float edge = smoothstep(0.0, 0.08, min(min(fuv.x, 1.0 - fuv.x), min(fuv.y, 1.0 - fuv.y)));
      wake = texture2D(uFoam, fuv).r * edge;
    }
    float wakeFoam = smoothstep(0.22, 0.75, wake * (0.3 + 1.3 * foamTex) - bubbles * 0.2);

    // Bubbly water under foam turns light turquoise.
    float under = clamp(wake * 1.4 + caps * 0.6, 0.0, 1.0) * (1.0 - fresnel * 0.7);
    col = mix(col, col * 0.7 + vec3(0.03, 0.17, 0.17) * (0.4 + 0.6 * sunUp), under * 0.75);

    // Storm: long foam streaks blown along the wind, and the breaking crests leave thick foam.
    float streakFoam = uStorm * smoothstep(0.6, 0.95, streaks * 0.55 + clumps * 0.35 + bubbles * 0.3) * 0.55;
    float breakFoam = uStorm * smoothstep(0.2, 0.75, caps * (0.25 + 1.1 * foamTex));
    // From a fresh breeze on, old foam from broken crests lies in faint lines along the wind.
    float laneFoam = 0.0;
    if (uSeaState > 1.2 && uStorm < 1.0) {
      float laneLine = texture2D(uDetail, vec2(qw.x / 120.0 - uTime * 0.01, qw.y / 5.3)).b * (0.6 + 0.8 * clumps);
      laneFoam = smoothstep(1.2, 2.4, uSeaState) * (1.0 - uStorm) * smoothstep(0.72, 0.95, laneLine * 0.75 + bubbles * 0.25) * gust * 0.22;
    }
    // A surfing boat: the crest it rides breaks into white water around it.
    float surfFoam = vSurf * smoothstep(0.2, 0.8, (crestLight + caps) * (0.4 + foamTex));
    float foam = clamp(max(max(max(wakeFoam, surfFoam), max(capFoam, capThin * foamTex)), max(max(streakFoam, breakFoam), laneFoam)), 0.0, 1.0);

    if (!gl_FrontFacing) {
      // Under water, looking up. Straight up is a bright window to the sky (Snell's window, about
      // 48° wide); at a slant the surface is a dark mirror of the water below. Foam shows as light
      // patches, and everything fades into murky blue with distance.
      vec3 up = -V;
      float c = clamp(dot(up, Nup), 0.0, 1.0);
      float window = smoothstep(0.6, 0.75, c);
      vec3 skyCol = textureCube(uEnv, normalize(vec3(up.x * 0.6, 1.0, up.z * 0.6))).rgb;
      vec3 under = mix(uUnderColor * 0.6, skyCol * vec3(0.55, 0.85, 0.9) + uUnderColor * 0.5, window);
      under += uSunColor * pow(max(dot(up, uSunDir), 0.0), 40.0) * 1.5 * window;
      under = mix(under, vec3(0.75, 0.88, 0.9) * (0.4 + 0.6 * sunUp), foam * 0.7);
      under = mix(under, uUnderColor, 1.0 - exp(-dist * 0.03));
      gl_FragColor = vec4(under, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }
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
  private detail: THREE.Texture;

  constructor(waves: WaveSet, env: THREE.Texture, foam: THREE.Texture, maxAnisotropy = 1) {
    this.detail = createWaterDetail(maxAnisotropy).texture;
    const geometry = buildRadialGrid(230, 512, 0.25, 9000);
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
        uStorm: { value: 0 },
        uCapSigma: { value: 0.1 },
        uWindDir: { value: new THREE.Vector2(0, 1) },
        uDetail: { value: this.detail },
        uSurf: { value: new THREE.Vector4(0, 0, 0, 10) },
        uUnderColor: { value: new THREE.Color(0x0b3d4c) },
      },
      // Both sides: the underside is what a camera under the water sees.
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.setWaves(waves);
  }

  setWaves(waves: WaveSet) {
    waves.toUniforms(this.waveA, this.waveB);
    this.material.uniforms.uSeaState.value = waves.seaState;
    this.material.uniforms.uStorm.value = stormFactor(waves.seaState);
    // Same weighting as the vertex shader's whitecap crest sum (long waves only).
    let variance = 0;
    for (const w of waves.waves) {
      const lambda = (2 * Math.PI) / w.k;
      const t = Math.min(1, Math.max(0, (lambda - 4) / 10));
      const steep = w.q * w.k * w.amp * t * t * (3 - 2 * t);
      variance += (steep * steep) / 2;
    }
    this.material.uniforms.uCapSigma.value = Math.sqrt(variance);
  }

  update(time: number, camera: THREE.Camera) {
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uCenter.value.set(camera.position.x, 0, camera.position.z);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.detail.dispose();
  }
}
