/**
 * Deterministic seeded PRNG (Mulberry32) and fast 2D/3D Gradient Perlin Noise
 * implemented from scratch with zero external libraries.
 */

export function hashStringToSeed(input: string): number {
  const trimmed = input.trim();
  if (!trimmed) {
    return Math.floor(Math.random() * 2147483647) + 1;
  }
  const parsed = Number(trimmed);
  if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
    return (Math.abs(Math.floor(parsed)) % 2147483647) || 1;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < trimmed.length; i++) {
    h ^= trimmed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2147483647 || 1337;
}

export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function coordHash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1274126177);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const GRAD3: ReadonlyArray<[number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

export class SeededNoise {
  private readonly perm: Uint8Array;

  constructor(seed: number) {
    const rng = createRng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
    }
  }

  public noise2D(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const X = xi & 255;
    const Y = yi & 255;
    const xf = x - xi;
    const yf = y - yi;
    const u = fade(xf);
    const v = fade(yf);

    const perm = this.perm;
    const aa = perm[perm[X] + Y] % 12;
    const ab = perm[perm[X] + Y + 1] % 12;
    const ba = perm[perm[X + 1] + Y] % 12;
    const bb = perm[perm[X + 1] + Y + 1] % 12;

    const gaa = GRAD3[aa];
    const gba = GRAD3[ba];
    const gab = GRAD3[ab];
    const gbb = GRAD3[bb];

    const x1 = lerp(gaa[0] * xf + gaa[1] * yf, gba[0] * (xf - 1) + gba[1] * yf, u);
    const x2 = lerp(gab[0] * xf + gab[1] * (yf - 1), gbb[0] * (xf - 1) + gbb[1] * (yf - 1), u);
    return lerp(x1, x2, v);
  }

  public noise3D(x: number, y: number, z: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const X = xi & 255;
    const Y = yi & 255;
    const Z = zi & 255;
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);

    const perm = this.perm;
    const A = perm[X] + Y;
    const AA = perm[A] + Z;
    const AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y;
    const BA = perm[B] + Z;
    const BB = perm[B + 1] + Z;

    const dot = (idx: number, dx: number, dy: number, dz: number): number => {
      const g = GRAD3[idx % 12];
      return g[0] * dx + g[1] * dy + g[2] * dz;
    };

    const x1 = lerp(dot(perm[AA], xf, yf, zf), dot(perm[BA], xf - 1, yf, zf), u);
    const x2 = lerp(dot(perm[AB], xf, yf - 1, zf), dot(perm[BB], xf - 1, yf - 1, zf), u);
    const y1 = lerp(x1, x2, v);

    const x3 = lerp(dot(perm[AA + 1], xf, yf, zf - 1), dot(perm[BA + 1], xf - 1, yf, zf - 1), u);
    const x4 = lerp(dot(perm[AB + 1], xf, yf - 1, zf - 1), dot(perm[BB + 1], xf - 1, yf - 1, zf - 1), u);
    const y2 = lerp(x3, x4, v);

    return lerp(y1, y2, w);
  }

  public fbm2D(x: number, y: number, octaves = 4, persistence = 0.5, lacunarity = 2.0): number {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxVal = 0;
    for (let i = 0; i < octaves; i++) {
      total += this.noise2D(x * frequency, y * frequency) * amplitude;
      maxVal += amplitude;
      amplitude *= persistence;
      frequency *= lacunarity;
    }
    return total / maxVal;
  }

  public fbm3D(x: number, y: number, z: number, octaves = 2, persistence = 0.5): number {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxVal = 0;
    for (let i = 0; i < octaves; i++) {
      total += this.noise3D(x * frequency, y * frequency, z * frequency) * amplitude;
      maxVal += amplitude;
      amplitude *= persistence;
      frequency *= 2.0;
    }
    return total / maxVal;
  }
}
