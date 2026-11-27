import { CHUNK_HEIGHT, CHUNK_SIZE } from '../types/game';
import { BlockId, getBlockDef } from './blocks';
import { chunkIndex } from './terrainGen';

const TOTAL_VOXELS = CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE;

/**
 * Optional 1-voxel-thick light edge strips from adjacent chunks (16 * 128 bytes each, indexed by y * 16 + axis)
 * so cross-chunk light propagates smoothly across chunk seams with zero dark lines.
 */
export interface NeighborLightStrips {
  px?: Uint8Array; // neighbor cx + 1, their lx = 0 face (indexed y * 16 + lz)
  nx?: Uint8Array; // neighbor cx - 1, their lx = 15 face (indexed y * 16 + lz)
  pz?: Uint8Array; // neighbor cz + 1, their lz = 0 face (indexed y * 16 + lx)
  nz?: Uint8Array; // neighbor cz - 1, their lz = 15 face (indexed y * 16 + lx)
}

export function extractEdgeLightStrip(light: Uint8Array, face: 'px' | 'nx' | 'pz' | 'nz'): Uint8Array {
  const strip = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT);
  if (face === 'px') {
    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        strip[y * CHUNK_SIZE + lz] = light[chunkIndex(0, y, lz)];
      }
    }
  } else if (face === 'nx') {
    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        strip[y * CHUNK_SIZE + lz] = light[chunkIndex(CHUNK_SIZE - 1, y, lz)];
      }
    }
  } else if (face === 'pz') {
    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        strip[y * CHUNK_SIZE + lx] = light[chunkIndex(lx, y, 0)];
      }
    }
  } else {
    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        strip[y * CHUNK_SIZE + lx] = light[chunkIndex(lx, y, CHUNK_SIZE - 1)];
      }
    }
  }
  return strip;
}

export function extractEdgeBlockStrip(blocks: Uint8Array, face: 'px' | 'nx' | 'pz' | 'nz'): Uint8Array {
  return extractEdgeLightStrip(blocks, face);
}

/**
 * Computes effective light level 0..15 given packed sky/block byte and current sky daylight (0.15..1.0).
 */
export function getEffectiveLight(packed: number, skyDaylight: number): number {
  const sky = Math.floor(((packed >> 4) & 0x0f) * Math.max(0.15, Math.min(1, skyDaylight)));
  const block = packed & 0x0f;
  return Math.max(sky, block);
}

// Reusable scratch queues (safe inside single-threaded JS / Web Worker)
const SKY_QUEUE = new Int32Array(TOTAL_VOXELS * 2);
const BLOCK_QUEUE = new Int32Array(TOTAL_VOXELS * 2);

const DIRS: ReadonlyArray<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Computes packed lighting per voxel in a chunk:
 *   high nibble (bits 4..7): sky light 0..15
 *   low nibble  (bits 0..3): block light 0..15 (torches, glowstone, lava, lit furnace, fire)
 */
export function computeChunkLight(blocks: Uint8Array, neighborLight?: NeighborLightStrips): Uint8Array {
  const light = new Uint8Array(TOTAL_VOXELS);
  let skyHead = 0;
  let skyTail = 0;
  let blockHead = 0;
  let blockTail = 0;

  // 1. Seed downward skylight columns and block light emitters
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      let sky = 15;
      for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
        const idx = chunkIndex(lx, y, lz);
        const bid = blocks[idx];
        const def = getBlockDef(bid);

        if (def.lightLevel > 0) {
          light[idx] = (light[idx] & 0xf0) | def.lightLevel;
          blockQueuePush(idx);
        }

        if (
          bid === BlockId.AIR ||
          def.shape === 'cross' ||
          def.shape === 'torch' ||
          def.shape === 'snow_layer' ||
          def.shape === 'ladder' ||
          def.shape === 'fence' ||
          def.shape === 'fence_gate' ||
          def.shape === 'door_open' ||
          def.shape === 'sign' ||
          def.shape === 'crop' ||
          def.shape === 'fire'
        ) {
          if (sky > 0) {
            light[idx] = (sky << 4) | (light[idx] & 0x0f);
            skyQueuePush(idx);
          }
        } else if (def.transparent) {
          sky = Math.max(0, sky - (def.liquid ? 2 : 1));
          if (sky > 0) {
            light[idx] = (sky << 4) | (light[idx] & 0x0f);
            skyQueuePush(idx);
          }
        } else {
          sky = 0;
        }
      }
    }
  }

  function skyQueuePush(idx: number): void {
    if (skyTail < SKY_QUEUE.length) SKY_QUEUE[skyTail++] = idx;
  }

  function blockQueuePush(idx: number): void {
    if (blockTail < BLOCK_QUEUE.length) BLOCK_QUEUE[blockTail++] = idx;
  }

  // 1b. Seed cross-chunk light from neighbor edge strips
  if (neighborLight) {
    const seedFromEdge = (lx: number, y: number, lz: number, neighborPacked: number) => {
      const idx = chunkIndex(lx, y, lz);
      const bid = blocks[idx];
      if (bid !== BlockId.AIR && !getBlockDef(bid).transparent) return;
      const nSky = (neighborPacked >> 4) - 1;
      const nBlk = (neighborPacked & 0x0f) - 1;
      if (nSky > (light[idx] >> 4)) {
        light[idx] = (nSky << 4) | (light[idx] & 0x0f);
        skyQueuePush(idx);
      }
      if (nBlk > (light[idx] & 0x0f)) {
        light[idx] = (light[idx] & 0xf0) | nBlk;
        blockQueuePush(idx);
      }
    };

    if (neighborLight.nx) {
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          seedFromEdge(0, y, lz, neighborLight.nx[y * CHUNK_SIZE + lz]);
        }
      }
    }
    if (neighborLight.px) {
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          seedFromEdge(CHUNK_SIZE - 1, y, lz, neighborLight.px[y * CHUNK_SIZE + lz]);
        }
      }
    }
    if (neighborLight.nz) {
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          seedFromEdge(lx, y, 0, neighborLight.nz[y * CHUNK_SIZE + lx]);
        }
      }
    }
    if (neighborLight.pz) {
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          seedFromEdge(lx, y, CHUNK_SIZE - 1, neighborLight.pz[y * CHUNK_SIZE + lx]);
        }
      }
    }
  }

  // 2. Flood-fill skylight
  while (skyHead < skyTail) {
    const idx = SKY_QUEUE[skyHead++];
    const curSky = light[idx] >> 4;
    if (curSky <= 1) continue;

    const lx = idx & 15;
    const tmp = idx >> 4;
    const lz = tmp & 15;
    const y = tmp >> 4;
    const nextSky = curSky - 1;

    for (let d = 0; d < 6; d++) {
      const nx = lx + DIRS[d][0];
      const ny = y + DIRS[d][1];
      const nz = lz + DIRS[d][2];
      if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE || ny < 0 || ny >= CHUNK_HEIGHT) continue;
      const nIdx = chunkIndex(nx, ny, nz);
      const nBid = blocks[nIdx];
      if (nBid !== BlockId.AIR && !getBlockDef(nBid).transparent) continue;
      const existingSky = light[nIdx] >> 4;
      if (nextSky > existingSky) {
        light[nIdx] = (nextSky << 4) | (light[nIdx] & 0x0f);
        skyQueuePush(nIdx);
      }
    }
  }

  // 3. Flood-fill block light
  while (blockHead < blockTail) {
    const idx = BLOCK_QUEUE[blockHead++];
    const curBlock = light[idx] & 0x0f;
    if (curBlock <= 1) continue;

    const lx = idx & 15;
    const tmp = idx >> 4;
    const lz = tmp & 15;
    const y = tmp >> 4;
    const nextBlock = curBlock - 1;

    for (let d = 0; d < 6; d++) {
      const nx = lx + DIRS[d][0];
      const ny = y + DIRS[d][1];
      const nz = lz + DIRS[d][2];
      if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE || ny < 0 || ny >= CHUNK_HEIGHT) continue;
      const nIdx = chunkIndex(nx, ny, nz);
      const nBid = blocks[nIdx];
      if (nBid !== BlockId.AIR && !getBlockDef(nBid).transparent) continue;
      const existingBlock = light[nIdx] & 0x0f;
      if (nextBlock > existingBlock) {
        light[nIdx] = (light[nIdx] & 0xf0) | nextBlock;
        blockQueuePush(nIdx);
      }
    }
  }

  return light;
}
