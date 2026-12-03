/*
Builds a small tiling "detail" texture for the ocean shader once at startup:
red/green = slope of many tiny random waves (for ripples), blue/alpha = tiling noise (for foam
and colour patches). Sampling it is much cheaper than computing noise per pixel, and its mipmaps
stop far-away ripples from shimmering.
Edit this file to change the look of the small ripples or the foam texture. Do not copy it.
*/

import * as THREE from "three";

const SIZE = 256;
const RIPPLES = 72;

let cached: { data: Uint8Array; slopeScale: number } | null = null;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise that wraps around every `period` cells, so the texture tiles without seams. */
function periodicNoise(rand: () => number, period: number) {
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => grid[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}

function build(): { data: Uint8Array; slopeScale: number } {
  const rand = mulberry32(1234);
  // Ripples: waves with whole numbers of cycles across the tile, mostly along +u (downwind).
  const waves: { m: number; n: number; a: number; ph: number }[] = [];
  for (let i = 0; i < RIPPLES; i++) {
    const kLen = 3 + Math.pow(rand(), 1.6) * 42;
    const spread = 1.3 * (rand() * 2 - 1) * (rand() < 0.2 ? 2.2 : 1);
    let m = Math.round(Math.cos(spread) * kLen);
    const n = Math.round(Math.sin(spread) * kLen);
    if (m === 0 && n === 0) m = 3;
    const k = Math.hypot(m, n);
    waves.push({ m, n, a: Math.pow(k, -1.45) * (0.6 + 0.8 * rand()), ph: rand() * Math.PI * 2 });
  }
  const gx = new Float32Array(SIZE * SIZE);
  const gy = new Float32Array(SIZE * SIZE);
  let maxG = 1e-6;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      let sx = 0;
      let sy = 0;
      for (const w of waves) {
        const s = -w.a * 2 * Math.PI * Math.sin(2 * Math.PI * (w.m * u + w.n * v) + w.ph);
        sx += s * w.m;
        sy += s * w.n;
      }
      const i = y * SIZE + x;
      gx[i] = sx;
      gy[i] = sy;
      maxG = Math.max(maxG, Math.abs(sx), Math.abs(sy));
    }
  }
  // Two tiling noise channels: soft clumps (blue) and fine bubbles (alpha).
  const nA = periodicNoise(rand, 8);
  const nB = periodicNoise(rand, 16);
  const fbm = (noise: (x: number, y: number) => number, base: number, x: number, y: number) => {
    let v = 0;
    let amp = 0.5;
    let f = base;
    for (let o = 0; o < 4; o++) {
      v += amp * noise(x * f, y * f);
      f *= 2;
      amp *= 0.5;
    }
    return v / 0.9375;
  };
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const u = x / SIZE;
      const v = y / SIZE;
      data[i * 4] = Math.round((gx[i] / maxG) * 127.5 + 127.5);
      data[i * 4 + 1] = Math.round((gy[i] / maxG) * 127.5 + 127.5);
      data[i * 4 + 2] = Math.round(fbm(nA, 1, u * 8, v * 8) * 255);
      data[i * 4 + 3] = Math.round(fbm(nB, 1, u * 16, v * 16) * 255);
    }
  }
  return { data, slopeScale: maxG };
}

/**
 * The detail texture and the slope it encodes: a texel value of 1 in red/green means a height
 * slope of `slopeScale` per tile (divide by the tile size in metres for a world slope).
 */
export function createWaterDetail(maxAnisotropy: number): { texture: THREE.DataTexture; slopeScale: number } {
  cached ??= build();
  const texture = new THREE.DataTexture(cached.data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return { texture, slopeScale: cached.slopeScale };
}
