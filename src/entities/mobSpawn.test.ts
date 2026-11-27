import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId } from '../world/blocks';
import { findValidSpawnY } from './mobManager';

test('passive mobs spawn on grass even under tall grass and canopy leaves in daylight', () => {
  const getBlock = (_x: number, y: number, _z: number): number => {
    if (y <= 40) return BlockId.STONE;
    if (y === 41) return BlockId.GRASS;
    if (y === 42) return BlockId.TALL_GRASS;
    if (y === 46) return BlockId.OAK_LEAVES;
    return BlockId.AIR;
  };
  const daylight = () => 15;

  const spawnY = findValidSpawnY(getBlock, daylight, 10, 42, 10, false, 'normal');
  assert.equal(spawnY, 42, 'passive mob should stand at y=42 above grass even with tall grass and overhead leaves');

  // Darkness should block passive mob spawning
  const dark = () => 4;
  const darkSpawnY = findValidSpawnY(getBlock, dark, 10, 42, 10, false, 'normal');
  assert.equal(darkSpawnY, -1, 'passive mob must not spawn when light level < 9');
});

test('hostile mobs spawn in darkness (light <= 7) and are blocked in peaceful difficulty or daylight', () => {
  const getBlock = (_x: number, y: number, _z: number): number => {
    if (y <= 30) return BlockId.STONE;
    return BlockId.AIR;
  };

  const dark = () => 5;
  const bright = () => 14;

  assert.equal(
    findValidSpawnY(getBlock, dark, 0, 32, 0, true, 'normal'),
    31,
    'hostile mob should spawn on solid stone in darkness',
  );
  assert.equal(
    findValidSpawnY(getBlock, bright, 0, 32, 0, true, 'normal'),
    -1,
    'hostile mob must not spawn in bright daylight (light > 7)',
  );
  assert.equal(
    findValidSpawnY(getBlock, dark, 0, 32, 0, true, 'peaceful'),
    -1,
    'hostile mob must never spawn in peaceful difficulty',
  );
});
