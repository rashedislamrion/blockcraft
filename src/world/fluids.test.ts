import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId } from './blocks';
import {
  performRandomTick,
  stepFluidCell,
  stepGravityBlock,
  WorldSimulationAdapter,
} from './fluids';

class MockWorld implements WorldSimulationAdapter {
  private blocks = new Map<string, number>();
  private metas = new Map<string, number>();
  public popped: Array<{ x: number; y: number; z: number; blockId: number }> = [];

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  public getBlock(x: number, y: number, z: number): number {
    return this.blocks.get(this.key(x, y, z)) ?? BlockId.AIR;
  }

  public getMeta(x: number, y: number, z: number): number {
    return this.metas.get(this.key(x, y, z)) ?? 0;
  }

  public setBlockWithMeta(x: number, y: number, z: number, blockId: number, meta = 0): void {
    const k = this.key(x, y, z);
    if (blockId === BlockId.AIR) {
      this.blocks.delete(k);
      this.metas.delete(k);
    } else {
      this.blocks.set(k, blockId);
      this.metas.set(k, meta);
    }
  }

  public onBlockPopped(x: number, y: number, z: number, blockId: number): void {
    this.popped.push({ x, y, z, blockId });
  }
}

test('water flows horizontally up to 7 blocks and stops at level 7', () => {
  const world = new MockWorld();
  // Stone floor along X = 0..10 at y = 9
  for (let x = -2; x <= 10; x++) {
    for (let z = -2; z <= 2; z++) {
      world.setBlockWithMeta(x, 9, z, BlockId.STONE, 0);
    }
  }
  // Confine to a 1-wide channel along z = 0 with walls at z = -1, z = 1, x = -1
  for (let x = -1; x <= 10; x++) {
    world.setBlockWithMeta(x, 10, -1, BlockId.STONE, 0);
    world.setBlockWithMeta(x, 10, 1, BlockId.STONE, 0);
  }
  world.setBlockWithMeta(-1, 10, 0, BlockId.STONE, 0);

  // Place water source at (0, 10, 0)
  world.setBlockWithMeta(0, 10, 0, BlockId.WATER, 0);

  // Iteratively step scheduled cells
  let queue: Array<[number, number, number]> = [[0, 10, 0]];
  for (let step = 0; step < 12 && queue.length > 0; step++) {
    const next: Array<[number, number, number]> = [];
    for (const [x, y, z] of queue) {
      const res = stepFluidCell(world, x, y, z);
      next.push(...res.scheduleCoords);
    }
    queue = next;
  }

  for (let x = 0; x <= 7; x++) {
    assert.equal(world.getBlock(x, 10, 0), BlockId.WATER, `expected water at x=${x}`);
    assert.equal(world.getMeta(x, 10, 0), x, `expected level ${x} at x=${x}`);
  }
  assert.equal(world.getBlock(8, 10, 0), BlockId.AIR, 'water must stop after 7 blocks');
});

test('infinite water source forms between two adjacent water sources', () => {
  const world = new MockWorld();
  for (let x = 0; x <= 2; x++) {
    world.setBlockWithMeta(x, 9, 0, BlockId.STONE, 0);
  }
  world.setBlockWithMeta(0, 10, 0, BlockId.WATER, 0);
  world.setBlockWithMeta(2, 10, 0, BlockId.WATER, 0);
  world.setBlockWithMeta(1, 10, 0, BlockId.WATER, 1);

  stepFluidCell(world, 1, 10, 0);
  assert.equal(world.getBlock(1, 10, 0), BlockId.WATER);
  assert.equal(world.getMeta(1, 10, 0), 0, 'center cell between 2 sources should become a source (meta=0)');
});

test('water touching lava forms obsidian on lava source and cobblestone on flowing lava', () => {
  const world = new MockWorld();
  world.setBlockWithMeta(0, 9, 0, BlockId.STONE, 0);
  world.setBlockWithMeta(1, 9, 0, BlockId.STONE, 0);
  world.setBlockWithMeta(2, 9, 0, BlockId.STONE, 0);
  world.setBlockWithMeta(3, 9, 0, BlockId.STONE, 0);

  // Case A: water next to lava source -> Obsidian
  world.setBlockWithMeta(0, 10, 0, BlockId.WATER, 0);
  world.setBlockWithMeta(1, 10, 0, BlockId.LAVA, 0);
  stepFluidCell(world, 0, 10, 0);
  assert.equal(world.getBlock(1, 10, 0), BlockId.OBSIDIAN);

  // Case B: water next to flowing lava -> Cobblestone
  world.setBlockWithMeta(2, 10, 0, BlockId.WATER, 0);
  world.setBlockWithMeta(3, 10, 0, BlockId.LAVA, 2);
  stepFluidCell(world, 2, 10, 0);
  assert.equal(world.getBlock(3, 10, 0), BlockId.COBBLESTONE);
});

test('sand falls with gravity onto solid ground and farmland hydrates & grows wheat', () => {
  const world = new MockWorld();
  world.setBlockWithMeta(0, 10, 0, BlockId.STONE, 0);
  world.setBlockWithMeta(0, 14, 0, BlockId.SAND, 0);

  const moved = stepGravityBlock(world, 0, 14, 0);
  assert.equal(moved, true);
  assert.equal(world.getBlock(0, 14, 0), BlockId.AIR);
  assert.equal(world.getBlock(0, 11, 0), BlockId.SAND);

  // Farmland hydration near water
  world.setBlockWithMeta(4, 10, 4, BlockId.FARMLAND, 0);
  world.setBlockWithMeta(6, 10, 4, BlockId.WATER, 0);
  const hydrated = performRandomTick(world, 4, 10, 4, 15, () => 0.01);
  assert.equal(hydrated, true);
  assert.equal(world.getBlock(4, 10, 4), BlockId.FARMLAND_WET);

  // Wheat crop advances stage on random tick
  world.setBlockWithMeta(4, 11, 4, BlockId.WHEAT_CROP, 0);
  const grew = performRandomTick(world, 4, 11, 4, 15, () => 0.01);
  assert.equal(grew, true);
  assert.equal(world.getMeta(4, 11, 4), 1);
});
