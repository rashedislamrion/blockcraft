import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_HEIGHT, CHUNK_SIZE } from '../types/game';
import { BlockId } from './blocks';
import { computeChunkLight } from './lighting';
import { buildChunkMesh } from './mesher';
import { chunkIndex } from './terrainGen';

test('greedy meshing merges a flat 16x16 top layer into a single quad', () => {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
  // Fill y = 0..10 uniformly with stone
  for (let y = 0; y <= 10; y++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        blocks[chunkIndex(x, y, z)] = BlockId.STONE;
      }
    }
  }
  const light = computeChunkLight(blocks);

  // Provide matching solid neighbor chunks so side seam faces are completely culled
  const neighborSolid = blocks;
  const mesh = buildChunkMesh(
    blocks,
    light,
    {
      px: neighborSolid,
      nx: neighborSolid,
      pz: neighborSolid,
      nz: neighborSolid,
      pxLight: light,
      nxLight: light,
      pzLight: light,
      nzLight: light,
    },
    { ambientOcclusion: true, fancyLeaves: true },
  );

  // With greedy meshing and y=0 bottom-face culling, the entire 16x16 flat slab merges into 1 single quad (6 indices)!
  const quadCount = mesh.opaque.indices.length / 6;
  assert.equal(quadCount, 1, 'expected 1 merged top quad with zero seam faces and culled world bottom');
});

test('non-cube shapes (stairs, slabs, torches) emit valid geometry', () => {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
  const meta = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);

  // Solid base platform
  for (let z = 2; z <= 6; z++) {
    for (let x = 2; x <= 6; x++) {
      blocks[chunkIndex(x, 10, z)] = BlockId.OAK_PLANKS;
    }
  }
  blocks[chunkIndex(3, 11, 3)] = BlockId.OAK_STAIRS;
  meta[chunkIndex(3, 11, 3)] = 1;
  blocks[chunkIndex(4, 11, 3)] = BlockId.OAK_SLAB;
  meta[chunkIndex(4, 11, 3)] = 0;
  blocks[chunkIndex(5, 11, 3)] = BlockId.TORCH;
  meta[chunkIndex(5, 11, 3)] = 0;

  const light = computeChunkLight(blocks);
  const mesh = buildChunkMesh(blocks, light, {}, { ambientOcclusion: true, fancyLeaves: true }, meta);

  assert.ok(mesh.opaque.indices.length > 0, 'stairs and slabs should emit opaque geometry');
  assert.ok(mesh.cutout.indices.length > 0, 'torch should emit cutout geometry');
});
