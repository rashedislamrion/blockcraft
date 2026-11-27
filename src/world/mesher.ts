import { CHUNK_HEIGHT, CHUNK_SIZE } from '../types/game';
import { BlockId, getBlockDef, RenderLayer, TEX } from './blocks';
import { chunkIndex } from './terrainGen';

export const ATLAS_GRID = 16; // 16x16 tiles in atlas
const TILE_STEP = 1 / ATLAS_GRID;

export interface MeshLayerData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tileOrigins: Float32Array;
  colors: Float32Array;
  wind: Float32Array;
  indices: Uint32Array;
}

export interface ChunkMeshBuffers {
  opaque: MeshLayerData;
  cutout: MeshLayerData;
  transparent: MeshLayerData;
  water: MeshLayerData;
  lava: MeshLayerData;
}

/**
 * Accepts either full neighbor chunk block arrays (length 32768, e.g. from unit tests)
 * OR compact 1-voxel-thick edge strips (length 2048 = CHUNK_SIZE * CHUNK_HEIGHT) sent to Web Workers.
 */
export interface NeighborChunks {
  px?: Uint8Array;
  nx?: Uint8Array;
  pz?: Uint8Array;
  nz?: Uint8Array;
  pxLight?: Uint8Array;
  nxLight?: Uint8Array;
  pzLight?: Uint8Array;
  nzLight?: Uint8Array;
}

export interface MeshOptions {
  ambientOcclusion: boolean;
  fancyLeaves: boolean;
  skyBrightness?: number;
  biomeTints?: Float32Array; // 16*16*3 RGB per column
}

const EDGE_STRIP_LEN = CHUNK_SIZE * CHUNK_HEIGHT;

/** Dynamic typed-array builder with exponential growth to eliminate JS number[] boxing GC. */
class FastLayerBuilder {
  private pos: Float32Array;
  private norm: Float32Array;
  private uv: Float32Array;
  private origin: Float32Array;
  private col: Float32Array;
  private wnd: Float32Array;
  private idx: Uint32Array;
  private vCap: number;
  private iCap: number;
  private vCount = 0;
  private iCount = 0;

  constructor(initialQuads = 256) {
    this.vCap = initialQuads * 4;
    this.iCap = initialQuads * 6;
    this.pos = new Float32Array(this.vCap * 3);
    this.norm = new Float32Array(this.vCap * 3);
    this.uv = new Float32Array(this.vCap * 2);
    this.origin = new Float32Array(this.vCap * 2);
    this.col = new Float32Array(this.vCap * 3);
    this.wnd = new Float32Array(this.vCap);
    this.idx = new Uint32Array(this.iCap);
  }

  private ensureCapacity(addVerts: number, addIndices: number): void {
    if (this.vCount + addVerts > this.vCap) {
      let next = this.vCap * 2;
      while (next < this.vCount + addVerts) next *= 2;
      this.pos = growF32(this.pos, next * 3);
      this.norm = growF32(this.norm, next * 3);
      this.uv = growF32(this.uv, next * 2);
      this.origin = growF32(this.origin, next * 2);
      this.col = growF32(this.col, next * 3);
      this.wnd = growF32(this.wnd, next);
      this.vCap = next;
    }
    if (this.iCount + addIndices > this.iCap) {
      let next = this.iCap * 2;
      while (next < this.iCount + addIndices) next *= 2;
      const nIdx = new Uint32Array(next);
      nIdx.set(this.idx);
      this.idx = nIdx;
      this.iCap = next;
    }
  }

  public addQuad(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    nx: number, ny: number, nz: number,
    tileIndex: number,
    u0: number, v0: number,
    u1: number, v1: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number,
    r2: number, g2: number, b2: number,
    r3: number, g3: number, b3: number,
    w0 = 0, w1 = 0, w2 = 0, w3 = 0,
    flipDiag = false
  ): void {
    this.ensureCapacity(4, 6);
    const base = this.vCount;
    const p3 = base * 3;
    const p2 = base * 2;

    this.pos[p3] = x0; this.pos[p3 + 1] = y0; this.pos[p3 + 2] = z0;
    this.pos[p3 + 3] = x1; this.pos[p3 + 4] = y1; this.pos[p3 + 5] = z1;
    this.pos[p3 + 6] = x2; this.pos[p3 + 7] = y2; this.pos[p3 + 8] = z2;
    this.pos[p3 + 9] = x3; this.pos[p3 + 10] = y3; this.pos[p3 + 11] = z3;

    this.norm[p3] = nx; this.norm[p3 + 1] = ny; this.norm[p3 + 2] = nz;
    this.norm[p3 + 3] = nx; this.norm[p3 + 4] = ny; this.norm[p3 + 5] = nz;
    this.norm[p3 + 6] = nx; this.norm[p3 + 7] = ny; this.norm[p3 + 8] = nz;
    this.norm[p3 + 9] = nx; this.norm[p3 + 10] = ny; this.norm[p3 + 11] = nz;

    this.uv[p2] = u0; this.uv[p2 + 1] = v0;
    this.uv[p2 + 2] = u1; this.uv[p2 + 3] = v0;
    this.uv[p2 + 4] = u1; this.uv[p2 + 5] = v1;
    this.uv[p2 + 6] = u0; this.uv[p2 + 7] = v1;

    const colTile = tileIndex & 15;
    const rowTile = tileIndex >> 4;
    const ox = colTile * TILE_STEP;
    const oy = 1.0 - (rowTile + 1) * TILE_STEP;
    this.origin[p2] = ox; this.origin[p2 + 1] = oy;
    this.origin[p2 + 2] = ox; this.origin[p2 + 3] = oy;
    this.origin[p2 + 4] = ox; this.origin[p2 + 5] = oy;
    this.origin[p2 + 6] = ox; this.origin[p2 + 7] = oy;

    this.col[p3] = r0; this.col[p3 + 1] = g0; this.col[p3 + 2] = b0;
    this.col[p3 + 3] = r1; this.col[p3 + 4] = g1; this.col[p3 + 5] = b1;
    this.col[p3 + 6] = r2; this.col[p3 + 7] = g2; this.col[p3 + 8] = b2;
    this.col[p3 + 9] = r3; this.col[p3 + 10] = g3; this.col[p3 + 11] = b3;

    this.wnd[base] = w0;
    this.wnd[base + 1] = w1;
    this.wnd[base + 2] = w2;
    this.wnd[base + 3] = w3;

    const ic = this.iCount;
    if (flipDiag) {
      this.idx[ic] = base;
      this.idx[ic + 1] = base + 1;
      this.idx[ic + 2] = base + 3;
      this.idx[ic + 3] = base + 1;
      this.idx[ic + 4] = base + 2;
      this.idx[ic + 5] = base + 3;
    } else {
      this.idx[ic] = base;
      this.idx[ic + 1] = base + 1;
      this.idx[ic + 2] = base + 2;
      this.idx[ic + 3] = base;
      this.idx[ic + 4] = base + 2;
      this.idx[ic + 5] = base + 3;
    }

    this.vCount += 4;
    this.iCount += 6;
  }

  public toBuffers(): MeshLayerData {
    return {
      positions: this.pos.slice(0, this.vCount * 3),
      normals: this.norm.slice(0, this.vCount * 3),
      uvs: this.uv.slice(0, this.vCount * 2),
      tileOrigins: this.origin.slice(0, this.vCount * 2),
      colors: this.col.slice(0, this.vCount * 3),
      wind: this.wnd.slice(0, this.vCount),
      indices: this.idx.slice(0, this.iCount),
    };
  }
}

function growF32(src: Float32Array, newLen: number): Float32Array {
  const dst = new Float32Array(newLen);
  dst.set(src);
  return dst;
}

const AO_TABLE = [1.0, 0.82, 0.68, 0.54];
const FACE_SHADE = [1.0, 0.56, 0.88, 0.84, 0.78, 0.74]; // +Y, -Y, +Z, -Z, +X, -X

const LIGHT_SKY_LUT = new Float32Array(16);
const LIGHT_BLK_LUT = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  LIGHT_SKY_LUT[i] = Math.pow(Math.max(0.08, i / 15), 1.32);
  LIGHT_BLK_LUT[i] = Math.pow(i / 15, 1.22);
}

// Reusable greedy slice buffers (max slice is 16 x 128 = 2048 cells)
const GREEDY_KEY = new Int32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_R0 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_G0 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_B0 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_R1 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_G1 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_B1 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_R2 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_G2 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_B2 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_R3 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_G3 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_B3 = new Float32Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_TILE = new Uint16Array(CHUNK_SIZE * CHUNK_HEIGHT);
const GREEDY_FLIP = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT);

const EMPTY_META = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);

interface BoxFace {
  dir: [number, number, number];
  corners: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  shade: number;
  faceType: 'top' | 'bottom' | 'side' | 'front';
}

const BOX_FACES: BoxFace[] = [
  { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0, faceType: 'top' },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.56, faceType: 'bottom' },
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.88, faceType: 'front' },
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.84, faceType: 'side' },
  { dir: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.78, faceType: 'side' },
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.74, faceType: 'side' },
];

export function buildChunkMesh(
  blocks: Uint8Array,
  light: Uint8Array,
  neighbors: NeighborChunks,
  options: MeshOptions,
  meta: Uint8Array = EMPTY_META
): ChunkMeshBuffers {
  const layers: Record<RenderLayer, FastLayerBuilder> = {
    opaque: new FastLayerBuilder(384),
    cutout: new FastLayerBuilder(128),
    transparent: new FastLayerBuilder(32),
    water: new FastLayerBuilder(96),
    lava: new FastLayerBuilder(16),
  };

  const getNeighborVal = (arr: Uint8Array | undefined, isX: boolean, y: number, axisCoord: number, isPositive: boolean): number => {
    if (!arr) return -1;
    if (arr.length === EDGE_STRIP_LEN) {
      return arr[y * CHUNK_SIZE + axisCoord];
    }
    // Full 32768 chunk array (for unit tests or sync fallback)
    if (isX) {
      return arr[chunkIndex(isPositive ? 0 : CHUNK_SIZE - 1, y, axisCoord)];
    }
    return arr[chunkIndex(axisCoord, y, isPositive ? 0 : CHUNK_SIZE - 1)];
  };

  const getBlock = (x: number, y: number, z: number): number => {
    if (y < 0) return BlockId.BEDROCK;
    if (y >= CHUNK_HEIGHT) return BlockId.AIR;
    if (x < 0) {
      const v = getNeighborVal(neighbors.nx, true, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)), false);
      return v >= 0 ? v : BlockId.AIR;
    }
    if (x >= CHUNK_SIZE) {
      const v = getNeighborVal(neighbors.px, true, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)), true);
      return v >= 0 ? v : BlockId.AIR;
    }
    if (z < 0) {
      const v = getNeighborVal(neighbors.nz, false, y, Math.max(0, Math.min(CHUNK_SIZE - 1, x)), false);
      return v >= 0 ? v : BlockId.AIR;
    }
    if (z >= CHUNK_SIZE) {
      const v = getNeighborVal(neighbors.pz, false, y, Math.max(0, Math.min(CHUNK_SIZE - 1, x)), true);
      return v >= 0 ? v : BlockId.AIR;
    }
    return blocks[chunkIndex(x, y, z)];
  };

  const getPackedLight = (x: number, y: number, z: number): number => {
    if (y >= CHUNK_HEIGHT) return 0xf0;
    if (y < 0) return 0;
    if (x < 0) {
      const v = getNeighborVal(neighbors.nxLight, true, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)), false);
      return v >= 0 ? v : light[chunkIndex(0, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)))];
    }
    if (x >= CHUNK_SIZE) {
      const v = getNeighborVal(neighbors.pxLight, true, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)), true);
      return v >= 0 ? v : light[chunkIndex(CHUNK_SIZE - 1, y, Math.max(0, Math.min(CHUNK_SIZE - 1, z)))];
    }
    if (z < 0) {
      const v = getNeighborVal(neighbors.nzLight, false, y, Math.max(0, Math.min(CHUNK_SIZE - 1, x)), false);
      return v >= 0 ? v : light[chunkIndex(Math.max(0, Math.min(CHUNK_SIZE - 1, x)), y, 0)];
    }
    if (z >= CHUNK_SIZE) {
      const v = getNeighborVal(neighbors.pzLight, false, y, Math.max(0, Math.min(CHUNK_SIZE - 1, x)), true);
      return v >= 0 ? v : light[chunkIndex(Math.max(0, Math.min(CHUNK_SIZE - 1, x)), y, CHUNK_SIZE - 1)];
    }
    return light[chunkIndex(x, y, z)];
  };

  const isOpaqueOccluder = (bid: number, m = 0): boolean => {
    if (bid === BlockId.AIR) return false;
    const def = getBlockDef(bid);
    if (!options.fancyLeaves && (bid === BlockId.OAK_LEAVES || bid === BlockId.BIRCH_LEAVES || bid === BlockId.SPRUCE_LEAVES)) {
      return true;
    }
    if (def.shape === 'slab' && (m & 3) === 2) return true;
    return !def.transparent && def.shape === 'cube';
  };

  const isOpaqueSolidAt = (x: number, y: number, z: number): boolean => {
    const bid = getBlock(x, y, z);
    if (bid === BlockId.AIR) return false;
    const m = x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE && y >= 0 && y < CHUNK_HEIGHT
      ? meta[chunkIndex(x, y, z)]
      : 0;
    return isOpaqueOccluder(bid, m);
  };

  const getTint = (lx: number, lz: number, kind?: 'grass' | 'leaves' | 'birch' | 'spruce'): [number, number, number] => {
    if (!kind) return [1, 1, 1];
    if (kind === 'spruce') return [0.76, 0.90, 0.80];
    if (kind === 'birch') return [0.88, 0.98, 0.72];
    if (options.biomeTints) {
      const ci = (Math.max(0, Math.min(15, lz)) * CHUNK_SIZE + Math.max(0, Math.min(15, lx))) * 3;
      const r = options.biomeTints[ci];
      const g = options.biomeTints[ci + 1];
      const b = options.biomeTints[ci + 2];
      return kind === 'leaves' ? [r * 0.96, g * 1.02, b * 0.94] : [r, g, b];
    }
    return kind === 'leaves' ? [0.85, 1.02, 0.78] : [0.88, 1.04, 0.78];
  };

  const computeLightRGB = (
    packed: number,
    ao: number,
    shade: number,
    emissive: boolean,
    tr = 1,
    tg = 1,
    tb = 1
  ): [number, number, number] => {
    if (emissive) return [1.0 * tr, 0.96 * tg, 0.88 * tb];
    const skyNorm = LIGHT_SKY_LUT[(packed >> 4) & 0x0f];
    const blkNorm = LIGHT_BLK_LUT[packed & 0x0f];
    const mult = ao * shade;
    return [
      Math.min(1.0, Math.max(skyNorm, blkNorm * 1.08)) * mult * tr,
      Math.min(1.0, Math.max(skyNorm, blkNorm * 0.92)) * mult * tg,
      Math.min(1.0, Math.max(skyNorm, blkNorm * 0.70)) * mult * tb,
    ];
  };

  const getFaceTile = (bid: number, m: number, faceIdx: number, lx: number, y: number, lz: number): number => {
    const def = getBlockDef(bid);
    // Oriented logs: (meta >> 2) = 0:Y, 1:X, 2:Z
    if (bid === BlockId.OAK_LOG || bid === BlockId.BIRCH_LOG || bid === BlockId.SPRUCE_LOG) {
      const axis = (m >> 2) & 3;
      if (axis === 1) {
        return faceIdx === 4 || faceIdx === 5 ? def.textures.top : def.textures.side;
      }
      if (axis === 2) {
        return faceIdx === 2 || faceIdx === 3 ? def.textures.top : def.textures.side;
      }
    }

    if (faceIdx === 0) return def.textures.top;
    if (faceIdx === 1) return def.textures.bottom;

    // Directional front face for furnace/chest: meta & 3 -> 0:+Z, 1:-Z, 2:+X, 3:-X
    if (def.textures.front !== undefined) {
      const facing = m & 3;
      const frontFace = facing === 0 ? 2 : facing === 1 ? 3 : facing === 2 ? 4 : 5;
      if (faceIdx === frontFace) return def.textures.front;
    }

    if (bid === BlockId.GRASS && faceIdx >= 2) {
      const above = getBlock(lx, y + 1, lz);
      if (above === BlockId.SNOW || above === BlockId.SNOW_LAYER) return TEX.GRASS_SNOW_SIDE;
    }
    return def.textures.side;
  };

  // =========================================================================
  // PASS 1: GREEDY MESHING FOR OPAQUE CUBE FACES (6 face directions)
  // Cuts opaque triangle count by 65–85% while preserving exact AO & biome tints.
  // =========================================================================
  // Face directions: 0:+Y, 1:-Y, 2:+Z, 3:-Z, 4:+X, 5:-X
  const faceDirs: ReadonlyArray<[number, number, number]> = [
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [1, 0, 0],
    [-1, 0, 0],
  ];
  const faceUAxes: ReadonlyArray<[number, number, number]> = [
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, -1],
    [0, 0, 1],
  ];
  const faceVAxes: ReadonlyArray<[number, number, number]> = [
    [0, 0, -1],
    [0, 0, 1],
    [0, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
  ];
  const cornerSigns: ReadonlyArray<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  const opaqueBuilder = layers.opaque;

  for (let f = 0; f < 6; f++) {
    const dir = faceDirs[f];
    const uAx = faceUAxes[f];
    const vAx = faceVAxes[f];
    const shade = FACE_SHADE[f];
    const isYFace = f === 0 || f === 1;
    const isZFace = f === 2 || f === 3;

    const sliceCount = isYFace ? CHUNK_HEIGHT : CHUNK_SIZE;
    const uMax = CHUNK_SIZE;
    const vMax = isYFace ? CHUNK_SIZE : CHUNK_HEIGHT;

    for (let d = 0; d < sliceCount; d++) {
      let hasAny = false;
      const sliceLen = uMax * vMax;
      GREEDY_KEY.fill(0, 0, sliceLen);

      for (let v = 0; v < vMax; v++) {
        for (let u = 0; u < uMax; u++) {
          let lx: number, y: number, lz: number;
          if (isYFace) {
            lx = u;
            y = d;
            lz = v;
          } else if (isZFace) {
            lx = u;
            y = v;
            lz = d;
          } else {
            lx = d;
            y = v;
            lz = u;
          }

          const idx = chunkIndex(lx, y, lz);
          const bid = blocks[idx];
          if (bid === BlockId.AIR) continue;
          const m = meta[idx];
          if (!isOpaqueOccluder(bid, m)) continue;

          // Only greedy-mesh opaque cubes & double-slabs (non-fancy leaves also go here)
          const def = getBlockDef(bid);
          const isDoubleSlab = def.shape === 'slab' && (m & 3) === 2;
          if (def.shape !== 'cube' && !isDoubleSlab) continue;

          const nx = lx + dir[0];
          const ny = y + dir[1];
          const nz = lz + dir[2];
          if (isOpaqueSolidAt(nx, ny, nz)) continue;

          const tile = getFaceTile(bid, m, f, lx, y, lz);
          const emissive = def.lightLevel >= 12;
          const packed = getPackedLight(nx, ny, nz);

          // Apply biome tint on Grass top & non-fancy leaves
          const tintKind =
            bid === BlockId.GRASS
              ? f === 0
                ? 'grass'
                : undefined
              : def.foliageTint;
          const [tr, tg, tb] = getTint(lx, lz, tintKind);
          const tintKey = tintKind ? ((Math.round(tr * 15) << 8) | (Math.round(tg * 15) << 4) | Math.round(tb * 15)) : 0;

          let ao0 = 0, ao1 = 0, ao2 = 0, ao3 = 0;
          if (options.ambientOcclusion && !emissive) {
            for (let c = 0; c < 4; c++) {
              const su = cornerSigns[c][0];
              const sv = cornerSigns[c][1];
              const s1 = isOpaqueSolidAt(nx + uAx[0] * su, ny + uAx[1] * su, nz + uAx[2] * su) ? 1 : 0;
              const s2 = isOpaqueSolidAt(nx + vAx[0] * sv, ny + vAx[1] * sv, nz + vAx[2] * sv) ? 1 : 0;
              const cr = s1 && s2 ? 1 : isOpaqueSolidAt(
                nx + uAx[0] * su + vAx[0] * sv,
                ny + uAx[1] * su + vAx[1] * sv,
                nz + uAx[2] * su + vAx[2] * sv
              ) ? 1 : 0;
              const occ = s1 && s2 ? 3 : s1 + s2 + cr;
              if (c === 0) ao0 = occ;
              else if (c === 1) ao1 = occ;
              else if (c === 2) ao2 = occ;
              else ao3 = occ;
            }
          }

          const cell = v * uMax + u;
          const aoBits = ao0 | (ao1 << 2) | (ao2 << 4) | (ao3 << 6);
          // Only merge faces with uniform AO (all 4 corners equal) so AO gradients stay razor-sharp!
          const canMerge = ao0 === ao1 && ao1 === ao2 && ao2 === ao3;
          // Pack merge signature into a non-zero 32-bit int
          const key = canMerge
            ? (((tile + 1) & 0xff) | ((packed & 0xff) << 8) | ((ao0 & 3) << 16) | ((tintKey & 0xfff) << 18) | (emissive ? 0x40000000 : 0))
            : -1 - cell; // negative unique key => emit as single 1x1 quad with exact corner AO

          GREEDY_KEY[cell] = key;
          GREEDY_TILE[cell] = tile;
          GREEDY_FLIP[cell] = ao0 + ao2 > ao1 + ao3 ? 1 : 0;

          const c0 = computeLightRGB(packed, AO_TABLE[ao0], shade, emissive, tr, tg, tb);
          const c1 = computeLightRGB(packed, AO_TABLE[ao1], shade, emissive, tr, tg, tb);
          const c2 = computeLightRGB(packed, AO_TABLE[ao2], shade, emissive, tr, tg, tb);
          const c3 = computeLightRGB(packed, AO_TABLE[ao3], shade, emissive, tr, tg, tb);

          GREEDY_R0[cell] = c0[0]; GREEDY_G0[cell] = c0[1]; GREEDY_B0[cell] = c0[2];
          GREEDY_R1[cell] = c1[0]; GREEDY_G1[cell] = c1[1]; GREEDY_B1[cell] = c1[2];
          GREEDY_R2[cell] = c2[0]; GREEDY_G2[cell] = c2[1]; GREEDY_B2[cell] = c2[2];
          GREEDY_R3[cell] = c3[0]; GREEDY_G3[cell] = c3[1]; GREEDY_B3[cell] = c3[2];
          hasAny = true;
        }
      }

      if (!hasAny) continue;

      // 2D greedy rectangle merge across the slice
      for (let v = 0; v < vMax; v++) {
        for (let u = 0; u < uMax; ) {
          const cell = v * uMax + u;
          const key = GREEDY_KEY[cell];
          if (key === 0) {
            u++;
            continue;
          }

          let w = 1;
          let h = 1;
          if (key > 0) {
            while (u + w < uMax && GREEDY_KEY[v * uMax + (u + w)] === key) {
              w++;
            }
            outer: while (v + h < vMax) {
              const rowBase = (v + h) * uMax + u;
              for (let k = 0; k < w; k++) {
                if (GREEDY_KEY[rowBase + k] !== key) break outer;
              }
              h++;
            }
          }

          // Clear merged cells
          for (let dv = 0; dv < h; dv++) {
            const rowBase = (v + dv) * uMax + u;
            for (let du = 0; du < w; du++) {
              GREEDY_KEY[rowBase + du] = 0;
            }
          }

          const tile = GREEDY_TILE[cell];
          const flip = GREEDY_FLIP[cell] === 1;
          const r0 = GREEDY_R0[cell], g0 = GREEDY_G0[cell], b0 = GREEDY_B0[cell];
          const r1 = GREEDY_R1[cell], g1 = GREEDY_G1[cell], b1 = GREEDY_B1[cell];
          const r2 = GREEDY_R2[cell], g2 = GREEDY_G2[cell], b2 = GREEDY_B2[cell];
          const r3 = GREEDY_R3[cell], g3 = GREEDY_G3[cell], b3 = GREEDY_B3[cell];

          // Emit merged quad with correct CCW winding matching CUBE_FACES
          if (f === 0) {
            // +Y top (u=x, v=z)
            opaqueBuilder.addQuad(
              u, d + 1, v + h,
              u + w, d + 1, v + h,
              u + w, d + 1, v,
              u, d + 1, v,
              0, 1, 0, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          } else if (f === 1) {
            // -Y bottom (u=x, v=z)
            opaqueBuilder.addQuad(
              u, d, v,
              u + w, d, v,
              u + w, d, v + h,
              u, d, v + h,
              0, -1, 0, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          } else if (f === 2) {
            // +Z front (u=x, v=y)
            opaqueBuilder.addQuad(
              u, v, d + 1,
              u + w, v, d + 1,
              u + w, v + h, d + 1,
              u, v + h, d + 1,
              0, 0, 1, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          } else if (f === 3) {
            // -Z back (u=x, v=y)
            opaqueBuilder.addQuad(
              u + w, v, d,
              u, v, d,
              u, v + h, d,
              u + w, v + h, d,
              0, 0, -1, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          } else if (f === 4) {
            // +X right (u=z, v=y)
            opaqueBuilder.addQuad(
              d + 1, v, u + w,
              d + 1, v, u,
              d + 1, v + h, u,
              d + 1, v + h, u + w,
              1, 0, 0, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          } else {
            // -X left (u=z, v=y)
            opaqueBuilder.addQuad(
              d, v, u,
              d, v, u + w,
              d, v + h, u + w,
              d, v + h, u,
              -1, 0, 0, tile,
              0, 0, w, h,
              r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3,
              0, 0, 0, 0, flip
            );
          }

          u += w;
        }
      }
    }
  }

  // Helper to emit an arbitrary axis-aligned sub-box
  const addBox = (
    builder: FastLayerBuilder,
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    topTile: number,
    sideTile: number,
    packed: number,
    emissive = false,
    frontTile?: number,
    frontFaceIdx = 2,
    tr = 1, tg = 1, tb = 1,
    windAmt = 0
  ): void => {
    for (let f = 0; f < 6; f++) {
      const face = BOX_FACES[f];
      const tile =
        f === 0 || f === 1
          ? topTile
          : frontTile !== undefined && f === frontFaceIdx
          ? frontTile
          : sideTile;
      const [r, g, b] = computeLightRGB(packed, 1.0, face.shade, emissive, tr, tg, tb);
      const c = face.corners;
      const p0x = c[0][0] ? x1 : x0, p0y = c[0][1] ? y1 : y0, p0z = c[0][2] ? z1 : z0;
      const p1x = c[1][0] ? x1 : x0, p1y = c[1][1] ? y1 : y0, p1z = c[1][2] ? z1 : z0;
      const p2x = c[2][0] ? x1 : x0, p2y = c[2][1] ? y1 : y0, p2z = c[2][2] ? z1 : z0;
      const p3x = c[3][0] ? x1 : x0, p3y = c[3][1] ? y1 : y0, p3z = c[3][2] ? z1 : z0;

      // Sub-tile UVs scaled cleanly to box dimensions
      const dx = Math.max(0.05, Math.min(1, x1 - x0));
      const dy = Math.max(0.05, Math.min(1, y1 - y0));
      const dz = Math.max(0.05, Math.min(1, z1 - z0));
      const uSpan = f === 4 || f === 5 ? dz : dx;
      const vSpan = f === 0 || f === 1 ? dz : dy;

      builder.addQuad(
        p0x, p0y, p0z,
        p1x, p1y, p1z,
        p2x, p2y, p2z,
        p3x, p3y, p3z,
        face.dir[0], face.dir[1], face.dir[2],
        tile,
        0, 0, uSpan, vSpan,
        r, g, b, r, g, b, r, g, b, r, g, b,
        windAmt, windAmt, windAmt, windAmt
      );
    }
  };

  // =========================================================================
  // PASS 2: CUTOUT, TRANSPARENT, WATER, LAVA & NON-CUBE 3D MODELS
  // =========================================================================
  for (let y = 0; y < CHUNK_HEIGHT; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const idx = chunkIndex(lx, y, lz);
        const bid = blocks[idx];
        if (bid === BlockId.AIR) continue;
        const m = meta[idx];
        const def = getBlockDef(bid);

        // Skip blocks already handled by greedy opaque pass
        const isDoubleSlab = def.shape === 'slab' && (m & 3) === 2;
        if (isOpaqueOccluder(bid, m) && (def.shape === 'cube' || isDoubleSlab)) continue;

        const builder = layers[def.renderLayer];
        const packed = getPackedLight(lx, y, lz);
        const emissive = def.lightLevel >= 12;

        // 1. Cross vegetation (tall grass, flowers, saplings, reeds, mushrooms)
        if (def.shape === 'cross') {
          const [tr, tg, tb] = getTint(lx, lz, def.foliageTint);
          const [r, g, b] = computeLightRGB(packed, 0.96, 0.96, false, tr, tg, tb);
          const tile = def.textures.side;
          const swayTop = def.sway ? 1.0 : 0.0;
          const margin = 0.14;
          const hTop = bid === BlockId.MUSHROOM_RED || bid === BlockId.MUSHROOM_BROWN ? 0.62 : 0.95;

          builder.addQuad(
            lx + margin, y, lz + margin,
            lx + 1 - margin, y, lz + 1 - margin,
            lx + 1 - margin, y + hTop, lz + 1 - margin,
            lx + margin, y + hTop, lz + margin,
            0.7, 0.2, -0.7, tile, 0, 0, 1, 1,
            r, g, b, r, g, b, r, g, b, r, g, b,
            0, 0, swayTop, swayTop
          );
          builder.addQuad(
            lx + 1 - margin, y, lz + 1 - margin,
            lx + margin, y, lz + margin,
            lx + margin, y + hTop, lz + margin,
            lx + 1 - margin, y + hTop, lz + 1 - margin,
            -0.7, 0.2, 0.7, tile, 0, 0, 1, 1,
            r, g, b, r, g, b, r, g, b, r, g, b,
            0, 0, swayTop, swayTop
          );
          builder.addQuad(
            lx + margin, y, lz + 1 - margin,
            lx + 1 - margin, y, lz + margin,
            lx + 1 - margin, y + hTop, lz + margin,
            lx + margin, y + hTop, lz + 1 - margin,
            0.7, 0.2, 0.7, tile, 0, 0, 1, 1,
            r, g, b, r, g, b, r, g, b, r, g, b,
            0, 0, swayTop, swayTop
          );
          builder.addQuad(
            lx + 1 - margin, y, lz + margin,
            lx + margin, y, lz + 1 - margin,
            lx + margin, y + hTop, lz + 1 - margin,
            lx + 1 - margin, y + hTop, lz + margin,
            -0.7, 0.2, -0.7, tile, 0, 0, 1, 1,
            r, g, b, r, g, b, r, g, b, r, g, b,
            0, 0, swayTop, swayTop
          );
          continue;
        }

        // 2. Crops (# 4-plane hashtag with growth stage height & texture)
        if (def.shape === 'crop') {
          const stage = m & 7;
          const [r, g, b] = computeLightRGB(packed, 0.96, 0.96, false);
          let tile: number = def.textures.side;
          if (bid === BlockId.WHEAT_CROP) {
            tile = stage <= 1 ? TEX.WHEAT_STAGE_0 : stage <= 3 ? TEX.WHEAT_STAGE_1 : stage <= 5 ? TEX.WHEAT_STAGE_2 : TEX.WHEAT_STAGE_3;
          }
          const hCrop = 0.22 + (stage / 7) * 0.74;
          const planes: Array<[number, number, number, number]> = [
            [lx + 0.25, lz + 0.05, lx + 0.25, lz + 0.95],
            [lx + 0.75, lz + 0.05, lx + 0.75, lz + 0.95],
            [lx + 0.05, lz + 0.25, lx + 0.95, lz + 0.25],
            [lx + 0.05, lz + 0.75, lx + 0.95, lz + 0.75],
          ];
          for (const [ax, az, bx, bz] of planes) {
            builder.addQuad(
              ax, y - 0.06, az, bx, y - 0.06, bz, bx, y + hCrop, bz, ax, y + hCrop, az,
              0, 1, 0, tile, 0, 0, 1, 1,
              r, g, b, r, g, b, r, g, b, r, g, b,
              0, 0, 0.75, 0.75
            );
            builder.addQuad(
              bx, y - 0.06, bz, ax, y - 0.06, az, ax, y + hCrop, az, bx, y + hCrop, bz,
              0, 1, 0, tile, 0, 0, 1, 1,
              r, g, b, r, g, b, r, g, b, r, g, b,
              0, 0, 0.75, 0.75
            );
          }
          continue;
        }

        // 3. Fire (emissive flickering cross planes)
        if (def.shape === 'fire') {
          const tile = TEX.FIRE;
          builder.addQuad(
            lx + 0.08, y, lz + 0.08, lx + 0.92, y, lz + 0.92, lx + 0.92, y + 0.95, lz + 0.92, lx + 0.08, y + 0.95, lz + 0.08,
            0, 1, 0, tile, 0, 0, 1, 1, 1, 0.95, 0.85, 1, 0.95, 0.85, 1, 0.95, 0.85, 1, 0.95, 0.85, 0, 0, 1.2, 1.2
          );
          builder.addQuad(
            lx + 0.92, y, lz + 0.08, lx + 0.08, y, lz + 0.92, lx + 0.08, y + 0.95, lz + 0.92, lx + 0.92, y + 0.95, lz + 0.08,
            0, 1, 0, tile, 0, 0, 1, 1, 1, 0.95, 0.85, 1, 0.95, 0.85, 1, 0.95, 0.85, 1, 0.95, 0.85, 0, 0, 1.2, 1.2
          );
          continue;
        }

        // 4. Torch (floor upright meta=0, or wall tilted meta=1..4)
        if (def.shape === 'torch') {
          const tile = def.textures.side;
          if (m === 0) {
            addBox(builder, lx + 0.43, y, lz + 0.43, lx + 0.57, y + 0.64, lz + 0.57, tile, tile, packed, true);
          } else {
            // Wall-mounted torch leaned slightly away from host wall
            let bx0 = lx + 0.43, bx1 = lx + 0.57, bz0 = lz + 0.43, bz1 = lz + 0.57;
            if (m === 1) { bx0 = lx + 0.06; bx1 = lx + 0.22; }      // -X wall
            else if (m === 2) { bx0 = lx + 0.78; bx1 = lx + 0.94; } // +X wall
            else if (m === 3) { bz0 = lz + 0.06; bz1 = lz + 0.22; } // -Z wall
            else if (m === 4) { bz0 = lz + 0.78; bz1 = lz + 0.94; } // +Z wall
            addBox(builder, bx0, y + 0.22, bz0, bx1, y + 0.84, bz1, tile, tile, packed, true);
          }
          continue;
        }

        // 5. Ladder (oriented to host wall via meta & 3)
        if (def.shape === 'ladder') {
          const facing = m & 3;
          if (facing === 0) addBox(builder, lx + 0.05, y, lz + 0.88, lx + 0.95, y + 1, lz + 0.98, def.textures.side, def.textures.side, packed);
          else if (facing === 1) addBox(builder, lx + 0.05, y, lz + 0.02, lx + 0.95, y + 1, lz + 0.12, def.textures.side, def.textures.side, packed);
          else if (facing === 2) addBox(builder, lx + 0.88, y, lz + 0.05, lx + 0.98, y + 1, lz + 0.95, def.textures.side, def.textures.side, packed);
          else addBox(builder, lx + 0.02, y, lz + 0.05, lx + 0.12, y + 1, lz + 0.95, def.textures.side, def.textures.side, packed);
          continue;
        }

        // 6. Doors
        if (def.shape === 'door_closed') {
          const facing = m & 3;
          if (facing <= 1) addBox(builder, lx, y, lz + 0.42, lx + 1, y + 1, lz + 0.58, def.textures.side, def.textures.side, packed);
          else addBox(builder, lx + 0.42, y, lz, lx + 0.58, y + 1, lz + 1, def.textures.side, def.textures.side, packed);
          continue;
        }
        if (def.shape === 'door_open') {
          const facing = m & 3;
          if (facing <= 1) addBox(builder, lx + 0.84, y, lz, lx + 1, y + 1, lz + 1, def.textures.side, def.textures.side, packed);
          else addBox(builder, lx, y, lz + 0.84, lx + 1, y + 1, lz + 1, def.textures.side, def.textures.side, packed);
          continue;
        }

        // 7. Fence & Fence Gate
        if (def.shape === 'fence') {
          addBox(builder, lx + 0.375, y, lz + 0.375, lx + 0.625, y + 1.0, lz + 0.625, def.textures.side, def.textures.side, packed);
          const conn = (nx: number, nz: number) => {
            const nb = getBlock(nx, y, nz);
            return nb === BlockId.OAK_FENCE || nb === BlockId.OAK_FENCE_GATE || (nb !== BlockId.AIR && getBlockDef(nb).solid);
          };
          if (conn(lx + 1, lz)) {
            addBox(builder, lx + 0.5, y + 0.72, lz + 0.44, lx + 1, y + 0.88, lz + 0.56, def.textures.side, def.textures.side, packed);
            addBox(builder, lx + 0.5, y + 0.32, lz + 0.44, lx + 1, y + 0.48, lz + 0.56, def.textures.side, def.textures.side, packed);
          }
          if (conn(lx - 1, lz)) {
            addBox(builder, lx, y + 0.72, lz + 0.44, lx + 0.5, y + 0.88, lz + 0.56, def.textures.side, def.textures.side, packed);
            addBox(builder, lx, y + 0.32, lz + 0.44, lx + 0.5, y + 0.48, lz + 0.56, def.textures.side, def.textures.side, packed);
          }
          if (conn(lx, lz + 1)) {
            addBox(builder, lx + 0.44, y + 0.72, lz + 0.5, lx + 0.56, y + 0.88, lz + 1, def.textures.side, def.textures.side, packed);
            addBox(builder, lx + 0.44, y + 0.32, lz + 0.5, lx + 0.56, y + 0.48, lz + 1, def.textures.side, def.textures.side, packed);
          }
          if (conn(lx, lz - 1)) {
            addBox(builder, lx + 0.44, y + 0.72, lz, lx + 0.56, y + 0.88, lz + 0.5, def.textures.side, def.textures.side, packed);
            addBox(builder, lx + 0.44, y + 0.32, lz, lx + 0.56, y + 0.48, lz + 0.5, def.textures.side, def.textures.side, packed);
          }
          continue;
        }

        if (def.shape === 'fence_gate') {
          const isOpen = (m & 4) !== 0;
          const alongZ = (m & 1) !== 0;
          if (!alongZ) {
            addBox(builder, lx + 0.02, y, lz + 0.42, lx + 0.16, y + 0.96, lz + 0.58, def.textures.side, def.textures.side, packed);
            addBox(builder, lx + 0.84, y, lz + 0.42, lx + 0.98, y + 0.96, lz + 0.58, def.textures.side, def.textures.side, packed);
            if (!isOpen) {
              addBox(builder, lx + 0.14, y + 0.32, lz + 0.44, lx + 0.86, y + 0.86, lz + 0.56, def.textures.side, def.textures.side, packed);
            } else {
              addBox(builder, lx + 0.04, y + 0.32, lz + 0.56, lx + 0.16, y + 0.86, lz + 0.98, def.textures.side, def.textures.side, packed);
              addBox(builder, lx + 0.84, y + 0.32, lz + 0.56, lx + 0.96, y + 0.86, lz + 0.98, def.textures.side, def.textures.side, packed);
            }
          } else {
            addBox(builder, lx + 0.42, y, lz + 0.02, lx + 0.58, y + 0.96, lz + 0.16, def.textures.side, def.textures.side, packed);
            addBox(builder, lx + 0.42, y, lz + 0.84, lx + 0.58, y + 0.96, lz + 0.98, def.textures.side, def.textures.side, packed);
            if (!isOpen) {
              addBox(builder, lx + 0.44, y + 0.32, lz + 0.14, lx + 0.56, y + 0.86, lz + 0.86, def.textures.side, def.textures.side, packed);
            }
          }
          continue;
        }

        // 8. Stairs (2-box L-step, facing = meta & 3, upside-down = meta & 4)
        if (def.shape === 'stairs') {
          const facing = m & 3; // 0:+X, 1:-X, 2:+Z, 3:-Z
          const topHalf = (m & 4) !== 0;
          const baseY0 = topHalf ? y + 0.5 : y;
          const baseY1 = topHalf ? y + 1.0 : y + 0.5;
          const stepY0 = topHalf ? y : y + 0.5;
          const stepY1 = topHalf ? y + 0.5 : y + 1.0;

          // Full slab base
          addBox(builder, lx, baseY0, lz, lx + 1, baseY1, lz + 1, def.textures.top, def.textures.side, packed);
          // Raised half-step
          if (facing === 0) addBox(builder, lx + 0.5, stepY0, lz, lx + 1, stepY1, lz + 1, def.textures.top, def.textures.side, packed);
          else if (facing === 1) addBox(builder, lx, stepY0, lz, lx + 0.5, stepY1, lz + 1, def.textures.top, def.textures.side, packed);
          else if (facing === 2) addBox(builder, lx, stepY0, lz + 0.5, lx + 1, stepY1, lz + 1, def.textures.top, def.textures.side, packed);
          else addBox(builder, lx, stepY0, lz, lx + 1, stepY1, lz + 0.5, def.textures.top, def.textures.side, packed);
          continue;
        }

        // 9. Slab (meta=0 bottom half, meta=1 top half)
        if (def.shape === 'slab') {
          const isTop = (m & 3) === 1;
          addBox(
            builder,
            lx, isTop ? y + 0.5 : y, lz,
            lx + 1, isTop ? y + 1.0 : y + 0.5, lz + 1,
            def.textures.top, def.textures.side, packed
          );
          continue;
        }

        // 10. Bed (low mattress + 4 wooden legs)
        if (def.shape === 'bed') {
          const isHead = (m & 8) !== 0;
          const topTile = isHead ? def.textures.top : (def.textures.front ?? def.textures.top);
          // Legs
          addBox(builder, lx + 0.04, y, lz + 0.04, lx + 0.2, y + 0.22, lz + 0.2, TEX.OAK_PLANKS, TEX.OAK_PLANKS, packed);
          addBox(builder, lx + 0.8, y, lz + 0.04, lx + 0.96, y + 0.22, lz + 0.2, TEX.OAK_PLANKS, TEX.OAK_PLANKS, packed);
          addBox(builder, lx + 0.04, y, lz + 0.8, lx + 0.2, y + 0.22, lz + 0.96, TEX.OAK_PLANKS, TEX.OAK_PLANKS, packed);
          addBox(builder, lx + 0.8, y, lz + 0.8, lx + 0.96, y + 0.22, lz + 0.96, TEX.OAK_PLANKS, TEX.OAK_PLANKS, packed);
          // Mattress
          addBox(builder, lx + 0.02, y + 0.22, lz + 0.02, lx + 0.98, y + 0.56, lz + 0.98, topTile, def.textures.side, packed);
          continue;
        }

        // 11. Sign
        if (def.shape === 'sign') {
          addBox(builder, lx + 0.45, y, lz + 0.45, lx + 0.55, y + 0.55, lz + 0.55, TEX.OAK_PLANKS, TEX.OAK_PLANKS, packed);
          const facing = m & 3;
          if (facing <= 1) {
            addBox(builder, lx + 0.06, y + 0.5, lz + 0.44, lx + 0.94, y + 0.96, lz + 0.56, def.textures.side, def.textures.side, packed);
          } else {
            addBox(builder, lx + 0.44, y + 0.5, lz + 0.06, lx + 0.56, y + 0.96, lz + 0.94, def.textures.side, def.textures.side, packed);
          }
          continue;
        }

        // 12. Chest (inset 14/16 model + latch)
        if (def.shape === 'chest') {
          const facing = m & 3;
          const frontFaceIdx = facing === 0 ? 2 : facing === 1 ? 3 : facing === 2 ? 4 : 5;
          addBox(
            builder,
            lx + 0.06, y, lz + 0.06,
            lx + 0.94, y + 0.88, lz + 0.94,
            def.textures.top, def.textures.side, packed, false, def.textures.front, frontFaceIdx
          );
          continue;
        }

        // 13. Farmland (15/16 height)
        if (def.shape === 'farmland') {
          addBox(builder, lx, y, lz, lx + 1, y + 0.9375, lz + 1, def.textures.top, def.textures.side, packed);
          continue;
        }

        // 14. Snow Layer
        if (def.shape === 'snow_layer') {
          addBox(builder, lx, y, lz, lx + 1, y + 0.16, lz + 1, def.textures.top, def.textures.top, packed);
          continue;
        }

        // 15. Glass Pane
        if (def.shape === 'pane') {
          addBox(builder, lx + 0.44, y, lz + 0.44, lx + 0.56, y + 1, lz + 0.56, def.textures.side, def.textures.side, packed);
          const conn = (nx: number, nz: number) => {
            const nb = getBlock(nx, y, nz);
            return nb === BlockId.GLASS_PANE || nb === BlockId.GLASS || (nb !== BlockId.AIR && getBlockDef(nb).solid);
          };
          if (conn(lx + 1, lz)) addBox(builder, lx + 0.5, y, lz + 0.45, lx + 1, y + 1, lz + 0.55, def.textures.side, def.textures.side, packed);
          if (conn(lx - 1, lz)) addBox(builder, lx, y, lz + 0.45, lx + 0.5, y + 1, lz + 0.55, def.textures.side, def.textures.side, packed);
          if (conn(lx, lz + 1)) addBox(builder, lx + 0.45, y, lz + 0.5, lx + 0.55, y + 1, lz + 1, def.textures.side, def.textures.side, packed);
          if (conn(lx, lz - 1)) addBox(builder, lx + 0.45, y, lz, lx + 0.55, y + 1, lz + 0.5, def.textures.side, def.textures.side, packed);
          continue;
        }

        // 16. Cutout cubes (Fancy leaves, Monster Spawner), Transparent cubes (Glass, Ice), & Liquids (Water, Lava)
        const isLiquid = def.shape === 'liquid';
        const fluidLvl = isLiquid ? (m & 15) : 0;
        const maxLvl = bid === BlockId.LAVA ? 3 : 7;
        const aboveSame = isLiquid && getBlock(lx, y + 1, lz) === bid;
        const topYOffset = !isLiquid
          ? 1.0
          : aboveSame || fluidLvl === 8
          ? 1.0
          : Math.max(0.18, 0.88 - (fluidLvl / (maxLvl + 1)) * 0.72);

        const [tr, tg, tb] = getTint(lx, lz, def.foliageTint);
        const swayAmt = def.sway ? 0.45 : 0.0;

        // Compute water shoreline/depth hint for custom GLSL water shader
        let waterDepthNorm = 0.5;
        let shoreFoam = 0.0;
        if (bid === BlockId.WATER) {
          let depthBlocks = 1;
          for (let dy = 1; dy <= 6 && y - dy >= 1; dy++) {
            if (getBlock(lx, y - dy, lz) === BlockId.WATER) depthBlocks++;
            else break;
          }
          waterDepthNorm = Math.min(1, depthBlocks / 6);
          if (
            isOpaqueSolidAt(lx + 1, y, lz) ||
            isOpaqueSolidAt(lx - 1, y, lz) ||
            isOpaqueSolidAt(lx, y, lz + 1) ||
            isOpaqueSolidAt(lx, y, lz - 1)
          ) {
            shoreFoam = 1.0;
          }
        }

        for (let f = 0; f < 6; f++) {
          const face = BOX_FACES[f];
          const nx = lx + face.dir[0];
          const ny = y + face.dir[1];
          const nz = lz + face.dir[2];
          const nBid = getBlock(nx, ny, nz);

          if (nBid !== BlockId.AIR) {
            if (isLiquid && nBid === bid) continue;
            if ((bid === BlockId.GLASS || bid === BlockId.ICE) && nBid === bid) continue;
            if (isOpaqueSolidAt(nx, ny, nz) && (!isLiquid || f !== 0)) continue;
          }

          const tile = f === 0 ? def.textures.top : f === 1 ? def.textures.bottom : def.textures.side;
          const nPacked = getPackedLight(nx, ny, nz);

          let r: number, g: number, b: number;
          if (bid === BlockId.WATER) {
            // Pack (skyLightNorm, waterDepthNorm, shoreFoam) into vertex color for water GLSL shader!
            const skyBright = LIGHT_SKY_LUT[(nPacked >> 4) & 0x0f];
            const blkBright = LIGHT_BLK_LUT[nPacked & 0x0f];
            r = Math.max(skyBright, blkBright) * face.shade;
            g = waterDepthNorm;
            b = shoreFoam;
          } else {
            const rgb = computeLightRGB(nPacked, 1.0, face.shade, emissive, tr, tg, tb);
            r = rgb[0];
            g = rgb[1];
            b = rgb[2];
          }

          const c = face.corners;
          builder.addQuad(
            lx + c[0][0], y + (c[0][1] ? topYOffset : 0), lz + c[0][2],
            lx + c[1][0], y + (c[1][1] ? topYOffset : 0), lz + c[1][2],
            lx + c[2][0], y + (c[2][1] ? topYOffset : 0), lz + c[2][2],
            lx + c[3][0], y + (c[3][1] ? topYOffset : 0), lz + c[3][2],
            face.dir[0], face.dir[1], face.dir[2],
            tile, 0, 0, 1, 1,
            r, g, b, r, g, b, r, g, b, r, g, b,
            swayAmt, swayAmt, swayAmt, swayAmt
          );
        }
      }
    }
  }

  return {
    opaque: layers.opaque.toBuffers(),
    cutout: layers.cutout.toBuffers(),
    transparent: layers.transparent.toBuffers(),
    water: layers.water.toBuffers(),
    lava: layers.lava.toBuffers(),
  };
}
