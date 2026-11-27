import { CHUNK_HEIGHT, InventorySlot } from '../types/game';
import { BlockId, getBlockDef, ItemId } from './blocks';
import { growTreeInWorld } from './terrainGen';

/**
 * Pure interface decoupling fluid/gravity/random-tick simulation from Three.js
 * so every rule can be cleanly unit-tested in Node.js.
 */
export interface WorldSimulationAdapter {
  getBlock(x: number, y: number, z: number): number;
  getMeta(x: number, y: number, z: number): number;
  setBlockWithMeta(x: number, y: number, z: number, blockId: number, meta: number): void;
  getEffectiveLight?(x: number, y: number, z: number): number;
  onBlockPopped?(x: number, y: number, z: number, blockId: number, meta: number): void;
}

export interface FluidUpdateResult {
  scheduleCoords: Array<[number, number, number]>;
}

const H_DIRS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function maxFluidLevel(fluidId: number): number {
  return fluidId === BlockId.LAVA ? 3 : 7;
}

export function isFluidReplaceable(blockId: number): boolean {
  if (blockId === BlockId.AIR) return true;
  const def = getBlockDef(blockId);
  return !def.solid && !def.liquid;
}

/**
 * Steps a single water or lava block with authentic Minecraft fluid mechanics:
 * - meta = 0: source block
 * - meta = 1..7 (water) / 1..3 (lava): flowing decay level
 * - meta = 8: falling fluid column
 * - Infinite water source: flowing water with >= 2 horizontally adjacent water sources becomes a source.
 * - Water + Lava mixing: lava source -> Obsidian; flowing lava or water hit by lava -> Cobblestone.
 */
export function stepFluidCell(
  world: WorldSimulationAdapter,
  x: number,
  y: number,
  z: number
): FluidUpdateResult {
  const scheduleCoords: Array<[number, number, number]> = [];
  const fluidId = world.getBlock(x, y, z);
  if (fluidId !== BlockId.WATER && fluidId !== BlockId.LAVA) {
    return { scheduleCoords };
  }

  const otherFluid = fluidId === BlockId.WATER ? BlockId.LAVA : BlockId.WATER;
  let level = world.getMeta(x, y, z) & 15;
  const maxLvl = maxFluidLevel(fluidId);

  // 1. Check direct horizontal & vertical fluid mixing first
  for (const [dx, dz] of H_DIRS) {
    const nx = x + dx;
    const nz = z + dz;
    if (world.getBlock(nx, y, nz) === otherFluid) {
      if (fluidId === BlockId.WATER) {
        const lavaMeta = world.getMeta(nx, y, nz);
        world.setBlockWithMeta(nx, y, nz, lavaMeta === 0 ? BlockId.OBSIDIAN : BlockId.COBBLESTONE, 0);
      } else {
        world.setBlockWithMeta(x, y, z, level === 0 ? BlockId.OBSIDIAN : BlockId.COBBLESTONE, 0);
        return { scheduleCoords };
      }
    }
  }

  // 2. If non-source, validate upstream supply & check infinite water source rule
  if (level !== 0) {
    const above = world.getBlock(x, y + 1, z);
    let minNeighborLevel = 99;
    let adjWaterSources = 0;

    for (const [dx, dz] of H_DIRS) {
      const nb = world.getBlock(x + dx, y, z + dz);
      if (nb === fluidId) {
        const nm = world.getMeta(x + dx, y, z + dz) & 15;
        if (nm === 0) adjWaterSources++;
        const effectiveLvl = nm === 8 ? 0 : nm;
        if (effectiveLvl < minNeighborLevel) minNeighborLevel = effectiveLvl;
      }
    }

    // Infinite water source: >= 2 horizontal water sources + solid/water below
    if (fluidId === BlockId.WATER && adjWaterSources >= 2) {
      const below = world.getBlock(x, y - 1, z);
      const belowDef = getBlockDef(below);
      if (belowDef.solid || (below === BlockId.WATER && world.getMeta(x, y - 1, z) === 0)) {
        world.setBlockWithMeta(x, y, z, BlockId.WATER, 0);
        level = 0;
      }
    }

    if (level !== 0) {
      let targetLevel = 99;
      if (above === fluidId) {
        targetLevel = 8; // falling column
      } else if (minNeighborLevel < maxLvl) {
        targetLevel = minNeighborLevel + 1;
      }

      if (targetLevel > maxLvl && targetLevel !== 8) {
        // Drain away
        world.setBlockWithMeta(x, y, z, BlockId.AIR, 0);
        for (const [dx, dz] of H_DIRS) {
          if (world.getBlock(x + dx, y, z + dz) === fluidId) scheduleCoords.push([x + dx, y, z + dz]);
        }
        if (y > 1 && world.getBlock(x, y - 1, z) === fluidId) scheduleCoords.push([x, y - 1, z]);
        return { scheduleCoords };
      } else if (targetLevel !== level) {
        world.setBlockWithMeta(x, y, z, fluidId, targetLevel);
        level = targetLevel;
        scheduleCoords.push([x, y, z]);
      }
    }
  }

  // 3. Flow straight down first
  if (y > 1) {
    const below = world.getBlock(x, y - 1, z);
    if (below === otherFluid) {
      const belowMeta = world.getMeta(x, y - 1, z);
      if (fluidId === BlockId.WATER) {
        world.setBlockWithMeta(x, y - 1, z, belowMeta === 0 ? BlockId.OBSIDIAN : BlockId.COBBLESTONE, 0);
      } else {
        world.setBlockWithMeta(x, y - 1, z, BlockId.STONE, 0);
      }
      return { scheduleCoords };
    }
    if (isFluidReplaceable(below)) {
      if (below !== BlockId.AIR) {
        world.onBlockPopped?.(x, y - 1, z, below, world.getMeta(x, y - 1, z));
      }
      world.setBlockWithMeta(x, y - 1, z, fluidId, 8);
      scheduleCoords.push([x, y - 1, z]);
      // Flowing fluid falls downward instead of spreading sideways unless it's a source block
      if (level !== 0) {
        return { scheduleCoords };
      }
    }
  }

  // 4. Spread horizontally if we have remaining range
  const nextLevel = level === 0 || level === 8 ? 1 : level + 1;
  if (nextLevel <= maxLvl) {
    // Only spread horizontally if sitting on a solid/non-replaceable block or if source
    const below = y > 1 ? world.getBlock(x, y - 1, z) : BlockId.BEDROCK;
    const canSpreadHoriz = level === 0 || (!isFluidReplaceable(below) && below !== fluidId);
    if (canSpreadHoriz) {
      for (const [dx, dz] of H_DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        const nb = world.getBlock(nx, y, nz);
        if (nb === otherFluid) {
          const nm = world.getMeta(nx, y, nz);
          if (fluidId === BlockId.WATER) {
            world.setBlockWithMeta(nx, y, nz, nm === 0 ? BlockId.OBSIDIAN : BlockId.COBBLESTONE, 0);
          } else {
            world.setBlockWithMeta(nx, y, nz, BlockId.COBBLESTONE, 0);
          }
        } else if (isFluidReplaceable(nb)) {
          if (nb !== BlockId.AIR) {
            world.onBlockPopped?.(nx, y, nz, nb, world.getMeta(nx, y, nz));
          }
          world.setBlockWithMeta(nx, y, nz, fluidId, nextLevel);
          scheduleCoords.push([nx, y, nz]);
        } else if (nb === fluidId) {
          const nm = world.getMeta(nx, y, nz) & 15;
          if (nm > nextLevel && nm !== 8) {
            world.setBlockWithMeta(nx, y, nz, fluidId, nextLevel);
            scheduleCoords.push([nx, y, nz]);
          }
        }
      }
    }
  }

  return { scheduleCoords };
}

/** Drops sand/gravel down until resting on a solid block. Returns true if moved. */
export function stepGravityBlock(
  world: WorldSimulationAdapter,
  x: number,
  y: number,
  z: number
): boolean {
  if (y <= 1) return false;
  const bid = world.getBlock(x, y, z);
  const def = getBlockDef(bid);
  if (!def.gravity) return false;

  let targetY = y;
  while (targetY > 1) {
    const below = world.getBlock(x, targetY - 1, z);
    const bDef = getBlockDef(below);
    if (below === BlockId.AIR || bDef.liquid || !bDef.solid) {
      if (below !== BlockId.AIR && !bDef.liquid) {
        world.onBlockPopped?.(x, targetY - 1, z, below, world.getMeta(x, targetY - 1, z));
      }
      targetY--;
    } else {
      break;
    }
  }

  if (targetY !== y) {
    world.setBlockWithMeta(x, y, z, BlockId.AIR, 0);
    world.setBlockWithMeta(x, targetY, z, bid, 0);
    return true;
  }
  return false;
}

/** Checks if a support-dependent block (torch, flower, crop, sapling, snow, fire) still has valid support. */
export function checkBlockSupport(
  world: WorldSimulationAdapter,
  x: number,
  y: number,
  z: number
): boolean {
  const bid = world.getBlock(x, y, z);
  if (bid === BlockId.AIR) return true;
  const def = getBlockDef(bid);
  if (!def.requiresSupport) return true;

  const meta = world.getMeta(x, y, z);

  // Wall torches (meta 1..4) attach to horizontal neighbor
  if (bid === BlockId.TORCH && meta >= 1 && meta <= 4) {
    const offsets: Record<number, [number, number]> = {
      1: [-1, 0], // attached to -X wall
      2: [1, 0],  // attached to +X wall
      3: [0, -1], // attached to -Z wall
      4: [0, 1],  // attached to +Z wall
    };
    const [dx, dz] = offsets[meta];
    const host = world.getBlock(x + dx, y, z + dz);
    if (getBlockDef(host).solid) return true;
    world.setBlockWithMeta(x, y, z, BlockId.AIR, 0);
    world.onBlockPopped?.(x, y, z, bid, meta);
    return false;
  }

  const below = y > 0 ? world.getBlock(x, y - 1, z) : BlockId.BEDROCK;
  const belowDef = getBlockDef(below);
  let supported = belowDef.solid;

  if (bid === BlockId.WHEAT_CROP || bid === BlockId.CARROT_CROP || bid === BlockId.POTATO_CROP) {
    supported = below === BlockId.FARMLAND || below === BlockId.FARMLAND_WET;
  } else if (bid === BlockId.TALL_GRASS || bid === BlockId.FLOWER_RED || bid === BlockId.FLOWER_YELLOW || bid === BlockId.OAK_SAPLING || bid === BlockId.BIRCH_SAPLING || bid === BlockId.SPRUCE_SAPLING) {
    supported = below === BlockId.GRASS || below === BlockId.DIRT || below === BlockId.FARMLAND || below === BlockId.FARMLAND_WET;
  }

  if (!supported) {
    world.setBlockWithMeta(x, y, z, BlockId.AIR, 0);
    world.onBlockPopped?.(x, y, z, bid, meta);
    return false;
  }
  return true;
}

/** Checks if any water block exists within 4 blocks horizontally (same or +1 Y) for farmland hydration. */
export function hasNearbyWater(world: WorldSimulationAdapter, x: number, y: number, z: number): boolean {
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (world.getBlock(x + dx, y, z + dz) === BlockId.WATER || world.getBlock(x + dx, y + 1, z + dz) === BlockId.WATER) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Performs a single random block tick (Minecraft-authentic):
 * - Grass spread to lit dirt / grass decay under opaque blocks
 * - Farmland hydration / dehydration
 * - Crop growth (stages 0..7)
 * - Sapling tree growth
 * - Fire spread & burnout
 */
export function performRandomTick(
  world: WorldSimulationAdapter,
  x: number,
  y: number,
  z: number,
  effectiveLight: number,
  rng: () => number = Math.random
): boolean {
  if (y <= 1 || y >= CHUNK_HEIGHT - 2) return false;
  const bid = world.getBlock(x, y, z);

  // 1. Grass spread & decay
  if (bid === BlockId.GRASS) {
    const above = world.getBlock(x, y + 1, z);
    const aboveDef = getBlockDef(above);
    if (!aboveDef.transparent && above !== BlockId.AIR) {
      world.setBlockWithMeta(x, y, z, BlockId.DIRT, 0);
      return true;
    }
    if (effectiveLight >= 9) {
      const dx = Math.floor(rng() * 3) - 1;
      const dy = Math.floor(rng() * 3) - 1;
      const dz = Math.floor(rng() * 3) - 1;
      const tx = x + dx;
      const ty = y + dy;
      const tz = z + dz;
      if (world.getBlock(tx, ty, tz) === BlockId.DIRT) {
        const tAbove = world.getBlock(tx, ty + 1, tz);
        if (tAbove === BlockId.AIR || getBlockDef(tAbove).transparent) {
          world.setBlockWithMeta(tx, ty, tz, BlockId.GRASS, 0);
          return true;
        }
      }
    }
    return false;
  }

  // 2. Farmland hydration & reversion
  if (bid === BlockId.FARMLAND || bid === BlockId.FARMLAND_WET) {
    const wet = hasNearbyWater(world, x, y, z);
    if (wet && bid === BlockId.FARMLAND) {
      world.setBlockWithMeta(x, y, z, BlockId.FARMLAND_WET, 0);
      return true;
    }
    if (!wet) {
      if (bid === BlockId.FARMLAND_WET) {
        world.setBlockWithMeta(x, y, z, BlockId.FARMLAND, 0);
        return true;
      }
      const above = world.getBlock(x, y + 1, z);
      if (above === BlockId.AIR && rng() < 0.25) {
        world.setBlockWithMeta(x, y, z, BlockId.DIRT, 0);
        return true;
      }
    }
    return false;
  }

  // 3. Crops grow from stage 0 to stage 7
  if (bid === BlockId.WHEAT_CROP || bid === BlockId.CARROT_CROP || bid === BlockId.POTATO_CROP) {
    const stage = world.getMeta(x, y, z) & 7;
    if (stage < 7 && effectiveLight >= 9) {
      const below = world.getBlock(x, y - 1, z);
      const chance = below === BlockId.FARMLAND_WET ? 0.55 : 0.22;
      if (rng() < chance) {
        world.setBlockWithMeta(x, y, z, bid, stage + 1);
        return true;
      }
    }
    return false;
  }

  // 4. Saplings grow into trees
  if (bid === BlockId.OAK_SAPLING || bid === BlockId.BIRCH_SAPLING || bid === BlockId.SPRUCE_SAPLING) {
    if (effectiveLight >= 9 && rng() < 0.28) {
      return growTreeInWorld(
        (gx, gy, gz) => world.getBlock(gx, gy, gz),
        (gx, gy, gz, nb, m = 0) => world.setBlockWithMeta(gx, gy, gz, nb, m),
        x,
        y,
        z,
        bid,
        rng
      );
    }
    return false;
  }

  // 5. Fire spread & burnout
  if (bid === BlockId.FIRE) {
    const age = world.getMeta(x, y, z) & 15;
    if (age >= 12 || rng() < 0.35) {
      world.setBlockWithMeta(x, y, z, BlockId.AIR, 0);
      return true;
    }
    // Try spreading to nearby flammable block
    const dx = Math.floor(rng() * 3) - 1;
    const dy = Math.floor(rng() * 3) - 1;
    const dz = Math.floor(rng() * 3) - 1;
    const tx = x + dx;
    const ty = y + dy;
    const tz = z + dz;
    const target = world.getBlock(tx, ty, tz);
    if (target === BlockId.TNT) {
      world.setBlockWithMeta(tx, ty, tz, BlockId.FIRE, 0);
      return true;
    }
    if (getBlockDef(target).flammable && rng() < 0.45) {
      world.setBlockWithMeta(tx, ty, tz, BlockId.FIRE, age + 2);
      return true;
    }
    world.setBlockWithMeta(x, y, z, BlockId.FIRE, Math.min(15, age + 3));
    return true;
  }

  return false;
}

/** Deterministic chest loot generator for underground dungeons and plains cabins. */
export function generateStructureLoot(lootType: 'dungeon' | 'cabin', seed: number): InventorySlot[] {
  const slots: InventorySlot[] = Array.from({ length: 27 }, () => ({ itemId: 0, count: 0 }));
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const pool: Array<{ itemId: number; min: number; max: number; weight: number }> =
    lootType === 'dungeon'
      ? [
          { itemId: ItemId.IRON_INGOT, min: 2, max: 6, weight: 0.85 },
          { itemId: ItemId.BREAD, min: 2, max: 5, weight: 0.8 },
          { itemId: ItemId.GUNPOWDER, min: 2, max: 6, weight: 0.7 },
          { itemId: ItemId.STRING, min: 2, max: 5, weight: 0.7 },
          { itemId: ItemId.BUCKET, min: 1, max: 1, weight: 0.6 },
          { itemId: ItemId.WHEAT_SEEDS, min: 3, max: 8, weight: 0.65 },
          { itemId: ItemId.GOLD_INGOT, min: 1, max: 4, weight: 0.5 },
          { itemId: ItemId.GOLDEN_APPLE, min: 1, max: 1, weight: 0.35 },
          { itemId: ItemId.DIAMOND, min: 1, max: 2, weight: 0.25 },
          { itemId: BlockId.TORCH, min: 4, max: 12, weight: 0.75 },
        ]
      : [
          { itemId: ItemId.BREAD, min: 2, max: 6, weight: 0.9 },
          { itemId: ItemId.APPLE, min: 2, max: 5, weight: 0.8 },
          { itemId: ItemId.CARROT, min: 2, max: 5, weight: 0.75 },
          { itemId: ItemId.POTATO, min: 2, max: 5, weight: 0.75 },
          { itemId: BlockId.OAK_SAPLING, min: 2, max: 4, weight: 0.7 },
          { itemId: ItemId.COAL, min: 4, max: 10, weight: 0.75 },
          { itemId: BlockId.TORCH, min: 4, max: 10, weight: 0.8 },
          { itemId: ItemId.IRON_INGOT, min: 1, max: 3, weight: 0.5 },
          { itemId: ItemId.SHEARS, min: 1, max: 1, weight: 0.4 },
        ];

  for (const entry of pool) {
    if (rand() > entry.weight) continue;
    const count = entry.min + Math.floor(rand() * (entry.max - entry.min + 1));
    let slotIdx = Math.floor(rand() * 27);
    for (let tries = 0; tries < 27 && slots[slotIdx].itemId !== 0; tries++) {
      slotIdx = (slotIdx + 1) % 27;
    }
    if (slots[slotIdx].itemId === 0) {
      slots[slotIdx] = { itemId: entry.itemId, count };
    }
  }
  return slots;
}
