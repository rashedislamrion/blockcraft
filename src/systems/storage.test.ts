import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteWorld,
  getStorageBackend,
  listWorlds,
  loadWorld,
  parseWorldBackup,
  resetStorageStateForTest,
  saveWorld,
  serializeWorldBackup,
  subscribeStorageWarnings,
} from './storage';
import { createEmptySlots, INVENTORY_SIZE } from './inventory';
import { SavedWorldData } from '../types/game';

function createSampleWorld(id = 'world_test_1'): SavedWorldData {
  return {
    meta: {
      id,
      name: 'Test Island',
      seed: 12345,
      seedText: '12345',
      mode: 'survival',
      difficulty: 'normal',
      keepInventory: false,
      createdAt: 1700000000000,
      lastPlayed: 1700000001000,
      timeOfDay: 0.25,
      weather: 'clear',
      spawn: { x: 0, y: 50, z: 0 },
    },
    player: {
      x: 4.5,
      y: 52,
      z: -3.2,
      yaw: 0.5,
      pitch: -0.1,
      health: 18,
      maxHealth: 20,
      hunger: 19,
      saturation: 4,
      air: 15,
      xp: 12,
      level: 1,
      selectedSlot: 2,
      flying: false,
      inventory: createEmptySlots(INVENTORY_SIZE),
      armor: createEmptySlots(4),
    },
    chunkDiffs: { '0,0': [1024, 3] },
    chunkMetaDiffs: {},
    blockEntities: [],
  };
}

describe('Storage Fallback & World Backup Export/Import', () => {
  it('falls back cleanly to memory-only mode with a clear warning when IndexedDB and localStorage are unavailable', async () => {
    resetStorageStateForTest();
    const warnings: string[] = [];
    const unsub = subscribeStorageWarnings((msg) => warnings.push(msg));

    const world = createSampleWorld('mem_world_1');
    const res = await saveWorld(world);
    unsub();

    assert.equal(res.ok, false);
    assert.ok(res.warning && res.warning.includes('memory-only'));
    assert.equal(getStorageBackend(), 'memory');
    assert.equal(warnings.length, 1);

    const loaded = await loadWorld('mem_world_1');
    assert.ok(loaded);
    assert.equal(loaded.meta.name, 'Test Island');
    assert.deepEqual(loaded.chunkDiffs['0,0'], [1024, 3]);

    const list = await listWorlds();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'mem_world_1');

    await deleteWorld('mem_world_1');
    assert.equal(await loadWorld('mem_world_1'), null);
  });

  it('round-trips world backups via serializeWorldBackup / parseWorldBackup and rejects invalid JSON', () => {
    const sample = createSampleWorld('export_world_1');
    const serialized = serializeWorldBackup(sample);
    const parsed = parseWorldBackup(serialized);

    assert.equal(parsed.meta.name, 'Test Island');
    assert.equal(parsed.meta.seed, 12345);
    assert.equal(parsed.player.x, 4.5);
    assert.deepEqual(parsed.chunkDiffs['0,0'], [1024, 3]);

    assert.throws(() => parseWorldBackup('{"not":"a world"}'), /Invalid BlockCraft world backup/);
    assert.throws(() => parseWorldBackup('not valid json'));
  });
});
