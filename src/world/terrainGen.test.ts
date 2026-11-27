import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_HEIGHT, CHUNK_SIZE, SEA_LEVEL } from '../types/game';
import { BlockId } from './blocks';
import { hashStringToSeed } from './noise';
import { chunkIndex, findSafeSpawn, TerrainGenerator } from './terrainGen';
import { computeChunkLight } from './lighting';

test('seed hashing is deterministic for identical strings and numbers', () => {
  assert.equal(hashStringToSeed('EmeraldValley'), hashStringToSeed('EmeraldValley'));
  assert.equal(hashStringToSeed('42077'), 42077);
  assert.notEqual(hashStringToSeed('Alpha'), hashStringToSeed('Beta'));
});

test('terrain generation is deterministic, puts bedrock at y=0, and creates safe spawn above sea level', () => {
  const genA = new TerrainGenerator(42077);
  const genB = new TerrainGenerator(42077);

  const chunkA = genA.generateChunk(0, 0);
  const chunkB = genB.generateChunk(0, 0);
  assert.equal(chunkA.length, CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
  assert.deepEqual(chunkA, chunkB);

  // Bedrock layer at y=0 across entire chunk
  for (let z = 0; z < CHUNK_SIZE; z++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      assert.equal(chunkA[chunkIndex(x, 0, z)], BlockId.BEDROCK);
    }
  }

  // Safe spawn is above sea level and on solid land
  const spawn = findSafeSpawn(42077);
  assert.ok(spawn.y > SEA_LEVEL, `expected spawn.y (${spawn.y}) > SEA_LEVEL (${SEA_LEVEL})`);

  // Chunk (0, 0) contains at least one oak log near spawn so player can gather wood
  let oakLogs = 0;
  for (let i = 0; i < chunkA.length; i++) {
    if (chunkA[i] === BlockId.OAK_LOG) oakLogs++;
  }
  assert.ok(oakLogs >= 4, `expected oak trees in spawn chunk, found ${oakLogs} logs`);
});

test('lighting propagates skylight downward and block light from torches', () => {
  const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
  // Floor at y=10, enclosed stone roof at y=20
  for (let z = 0; z < CHUNK_SIZE; z++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      blocks[chunkIndex(x, 10, z)] = BlockId.STONE;
      blocks[chunkIndex(x, 20, z)] = BlockId.STONE;
    }
  }
  // Place torch inside dark room at (8, 11, 8)
  blocks[chunkIndex(8, 11, 8)] = BlockId.TORCH;

  const light = computeChunkLight(blocks);
  const aboveRoofSky = light[chunkIndex(8, 25, 8)] >> 4;
  const torchBlockLight = light[chunkIndex(8, 11, 8)] & 0x0f;
  const nearbyBlockLight = light[chunkIndex(10, 11, 8)] & 0x0f;

  assert.equal(aboveRoofSky, 15);
  assert.equal(torchBlockLight, 14);
  assert.equal(nearbyBlockLight, 12);
});
