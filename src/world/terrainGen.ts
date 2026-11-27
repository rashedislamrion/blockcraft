import { BiomeType, CHUNK_HEIGHT, CHUNK_SIZE, SEA_LEVEL } from '../types/game';
import { BlockId } from './blocks';
import { coordHash, SeededNoise } from './noise';

export function chunkIndex(lx: number, y: number, lz: number): number {
  return (y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
}

export interface ColumnSample {
  height: number;
  biome: BiomeType;
  temperature: number;
  humidity: number;
  continentalness: number;
  isRiver: boolean;
}

export interface StructureChestSpawn {
  wx: number;
  wy: number;
  wz: number;
  lootType: 'dungeon' | 'cabin';
}

export interface GeneratedChunkData {
  blocks: Uint8Array;
  meta: Uint8Array;
  chestSpawns: StructureChestSpawn[];
}

/** Deterministic smooth biome foliage/grass color tint multiplier [r, g, b]. */
export function getBiomeTintRGB(
  temperature: number,
  humidity: number,
  kind: 'grass' | 'leaves' | 'birch' | 'spruce'
): [number, number, number] {
  if (kind === 'spruce') return [0.76, 0.90, 0.80];
  if (kind === 'birch') return [0.88, 0.98, 0.72];

  // Clamp temp & humid into 0..1
  const t = Math.max(0, Math.min(1, (temperature + 0.55) / 1.1));
  const h = Math.max(0, Math.min(1, (humidity + 0.55) / 1.1));

  // Cool tundra -> cool teal-green; warm dry desert -> golden olive; lush humid -> vivid emerald
  const coolR = 0.74, coolG = 0.94, coolB = 0.86;
  const lushR = 0.78, lushG = 1.06, lushB = 0.68;
  const dryR = 1.08, dryG = 0.96, dryB = 0.62;

  const warmR = dryR + (lushR - dryR) * h;
  const warmG = dryG + (lushG - dryG) * h;
  const warmB = dryB + (lushB - dryB) * h;

  const r = coolR + (warmR - coolR) * t;
  const g = coolG + (warmG - coolG) * t;
  const b = coolB + (warmB - coolB) * t;

  if (kind === 'leaves') {
    return [r * 0.96, g * 1.02, b * 0.94];
  }
  return [r, g, b];
}

export class TerrainGenerator {
  public readonly seed: number;
  private readonly contNoise: SeededNoise;
  private readonly erosionNoise: SeededNoise;
  private readonly detailNoise: SeededNoise;
  private readonly tempNoise: SeededNoise;
  private readonly humidNoise: SeededNoise;
  private readonly caveNoiseA: SeededNoise;
  private readonly caveNoiseB: SeededNoise;
  private readonly oreNoise: SeededNoise;
  private readonly riverNoise: SeededNoise;

  constructor(seed: number) {
    this.seed = seed;
    this.contNoise = new SeededNoise(seed + 101);
    this.erosionNoise = new SeededNoise(seed + 202);
    this.detailNoise = new SeededNoise(seed + 303);
    this.tempNoise = new SeededNoise(seed + 404);
    this.humidNoise = new SeededNoise(seed + 505);
    this.caveNoiseA = new SeededNoise(seed + 606);
    this.caveNoiseB = new SeededNoise(seed + 707);
    this.oreNoise = new SeededNoise(seed + 808);
    this.riverNoise = new SeededNoise(seed + 909);
  }

  public sampleColumn(wx: number, wz: number): ColumnSample {
    const distFromOrigin = Math.hypot(wx, wz);
    const spawnBias = Math.max(0, 1 - distFromOrigin / 48);

    const contRaw = this.contNoise.fbm2D(wx * 0.0028, wz * 0.0028, 4, 0.5, 2.0);
    const erosion = this.erosionNoise.fbm2D(wx * 0.006, wz * 0.006, 3, 0.5, 2.0);
    const detail = this.detailNoise.fbm2D(wx * 0.022, wz * 0.022, 3, 0.45, 2.1);

    const continentalness = contRaw * (1 - spawnBias * 0.75) + spawnBias * 0.28;

    const tempRaw = this.tempNoise.fbm2D(wx * 0.0022 + 50, wz * 0.0022 - 30, 3, 0.5, 2.0);
    const humidRaw = this.humidNoise.fbm2D(wx * 0.0022 - 40, wz * 0.0022 + 70, 3, 0.5, 2.0);

    const temperature = tempRaw * (1 - spawnBias * 0.8) + spawnBias * 0.1;
    const humidity = humidRaw * (1 - spawnBias * 0.8) + spawnBias * 0.15;

    let biome: BiomeType;
    let baseHeight = SEA_LEVEL + 4;

    if (continentalness < -0.22) {
      biome = 'ocean';
      baseHeight = SEA_LEVEL - 14 + (continentalness + 0.22) * 32 + detail * 4;
    } else if (continentalness < -0.14) {
      biome = 'beach';
      baseHeight = SEA_LEVEL + 1 + detail * 2.5;
    } else if (continentalness > 0.34 && erosion < 0.15) {
      biome = 'mountains';
      const ridge = Math.abs(this.detailNoise.fbm2D(wx * 0.012, wz * 0.012, 4, 0.55, 2.0));
      baseHeight = SEA_LEVEL + 18 + (continentalness - 0.34) * 55 + (1 - ridge) * 26 + detail * 8;
    } else if (temperature < -0.26) {
      biome = 'tundra';
      baseHeight = SEA_LEVEL + 6 + continentalness * 16 + detail * 5;
    } else if (temperature > 0.28 && humidity < -0.05) {
      biome = 'desert';
      baseHeight = SEA_LEVEL + 5 + continentalness * 14 + detail * 5;
    } else if (humidity > 0.12) {
      biome = 'forest';
      baseHeight = SEA_LEVEL + 7 + continentalness * 18 + detail * 7;
    } else {
      biome = 'plains';
      baseHeight = SEA_LEVEL + 6 + continentalness * 14 + detail * 4.5;
    }

    // Winding rivers carved gently outside spawn clearing and oceans
    let isRiver = false;
    if (distFromOrigin > 32 && biome !== 'ocean' && biome !== 'beach' && biome !== 'mountains') {
      const rVal = Math.abs(this.riverNoise.fbm2D(wx * 0.0045 + 17, wz * 0.0045 - 23, 3, 0.5, 2.0));
      if (rVal < 0.042) {
        const riverDepth = (1 - rVal / 0.042);
        const carved = SEA_LEVEL - 4 + (1 - riverDepth) * 5;
        if (carved < baseHeight) {
          baseHeight = baseHeight * (1 - riverDepth * 0.88) + carved * (riverDepth * 0.88);
          if (baseHeight <= SEA_LEVEL + 1) isRiver = true;
        }
      }
    }

    const height = Math.max(8, Math.min(CHUNK_HEIGHT - 16, Math.round(baseHeight)));
    return { height, biome, temperature, humidity, continentalness, isRiver };
  }

  /** Computes per-column biome tint table (16x16 * 3 floats) for fast smooth meshing. */
  public sampleChunkTintMap(cx: number, cz: number): Float32Array {
    const out = new Float32Array(CHUNK_SIZE * CHUNK_SIZE * 3);
    const wx0 = cx * CHUNK_SIZE;
    const wz0 = cz * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const s = this.sampleColumn(wx0 + lx, wz0 + lz);
        const rgb = getBiomeTintRGB(s.temperature, s.humidity, 'grass');
        const idx = (lz * CHUNK_SIZE + lx) * 3;
        out[idx] = rgb[0];
        out[idx + 1] = rgb[1];
        out[idx + 2] = rgb[2];
      }
    }
    return out;
  }

  public generateChunk(cx: number, cz: number): Uint8Array {
    return this.generateChunkData(cx, cz).blocks;
  }

  public generateChunkData(cx: number, cz: number): GeneratedChunkData {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
    const meta = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
    const chestSpawns: StructureChestSpawn[] = [];
    const wx0 = cx * CHUNK_SIZE;
    const wz0 = cz * CHUNK_SIZE;

    const heights = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
    const biomes: BiomeType[] = new Array(CHUNK_SIZE * CHUNK_SIZE);
    const rivers = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const sample = this.sampleColumn(wx0 + lx, wz0 + lz);
        const colIdx = lz * CHUNK_SIZE + lx;
        heights[colIdx] = sample.height;
        biomes[colIdx] = sample.biome;
        rivers[colIdx] = sample.isRiver ? 1 : 0;

        const h = sample.height;
        const biome = sample.biome;

        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          let block: number = BlockId.AIR;

          if (y === 0) {
            block = BlockId.BEDROCK;
          } else if (y <= 2 && coordHash(wx0 + lx, y, wz0 + lz, this.seed + 7) < 0.5) {
            block = BlockId.BEDROCK;
          } else if (y <= h) {
            if (y === h) {
              if (sample.isRiver && h <= SEA_LEVEL) {
                const rr = coordHash(wx0 + lx, y, wz0 + lz, this.seed + 313);
                block = rr < 0.25 ? BlockId.CLAY : rr < 0.65 ? BlockId.GRAVEL : BlockId.SAND;
              } else if (h <= SEA_LEVEL + 1 && biome !== 'tundra') {
                block = biome === 'ocean' && h < SEA_LEVEL - 4 ? BlockId.GRAVEL : BlockId.SAND;
              } else if (biome === 'desert' || biome === 'beach') {
                block = BlockId.SAND;
              } else if (biome === 'tundra') {
                block = BlockId.SNOW;
              } else if (biome === 'mountains') {
                if (h > 78) block = BlockId.SNOW;
                else if (h > 64) block = BlockId.STONE;
                else block = BlockId.GRASS;
              } else {
                block = BlockId.GRASS;
              }
            } else if (y >= h - 3) {
              if (biome === 'desert' || biome === 'beach') {
                block = y >= h - 2 ? BlockId.SAND : BlockId.SANDSTONE;
              } else if (biome === 'mountains' && h > 64) {
                block = BlockId.STONE;
              } else if ((biome === 'ocean' || sample.isRiver) && h < SEA_LEVEL - 2) {
                block = y === h - 1 ? BlockId.CLAY : BlockId.STONE;
              } else {
                block = BlockId.DIRT;
              }
            } else {
              block = BlockId.STONE;
            }

            // Carve 3D caves (worm tunnels + deeper caverns)
            if (y > 2 && y < h - 2 && block !== BlockId.BEDROCK) {
              const wx = wx0 + lx;
              const wz = wz0 + lz;
              const cA = this.caveNoiseA.noise3D(wx * 0.045, y * 0.065, wz * 0.045);
              const cB = this.caveNoiseB.noise3D(wx * 0.045 + 100, y * 0.065, wz * 0.045 - 100);
              const worm = cA * cA + cB * cB < 0.014;
              const cavern = y < 32 && this.caveNoiseA.fbm3D(wx * 0.03, y * 0.045, wz * 0.03, 2) > 0.36;
              if (worm || cavern) {
                block = y <= 8 ? BlockId.LAVA : BlockId.AIR;
              }
            }

            // Ore veins in stone
            if (block === BlockId.STONE) {
              const wx = wx0 + lx;
              const wz = wz0 + lz;
              const oreVal = this.oreNoise.noise3D(wx * 0.14, y * 0.14, wz * 0.14);
              const r = coordHash(wx, y, wz, this.seed + 911);
              if (y <= 16 && oreVal > 0.44 && r < 0.22) {
                block = BlockId.DIAMOND_ORE;
              } else if (y <= 28 && oreVal > 0.39 && r < 0.28) {
                block = BlockId.GOLD_ORE;
              } else if (y <= 52 && oreVal > 0.34 && r < 0.36) {
                block = BlockId.IRON_ORE;
              } else if (y <= 78 && oreVal > 0.29 && r < 0.44) {
                block = BlockId.COAL_ORE;
              } else if (y <= 48 && oreVal < -0.44) {
                block = BlockId.GRAVEL;
              }
            }
          } else if (y <= SEA_LEVEL) {
            if (biome === 'tundra' && y === SEA_LEVEL) {
              block = BlockId.ICE;
            } else {
              block = BlockId.WATER;
            }
          }

          if (block !== BlockId.AIR) {
            blocks[chunkIndex(lx, y, lz)] = block;
          }
        }
      }
    }

    // Procedural structures (deterministic per chunk, kept strictly inside chunk bounds)
    const structRoll = coordHash(cx, 73, cz, this.seed + 1337);
    const centerBiome = biomes[8 * CHUNK_SIZE + 8];
    const centerH = heights[8 * CHUNK_SIZE + 8];
    const awayFromOrigin = cx * cx + cz * cz >= 2;

    // 1. Underground Dungeon (mossy cobble chamber + spawner + loot chest)
    if (structRoll < 0.065) {
      const dy = 14 + Math.floor(coordHash(cx, 19, cz, this.seed + 42) * 14);
      if (dy + 6 < centerH) {
        this.placeDungeon(blocks, meta, chestSpawns, wx0, wz0, 5, dy, 5);
      }
    } else if (awayFromOrigin && centerBiome === 'plains' && structRoll > 0.94 && centerH > SEA_LEVEL + 2 && centerH < CHUNK_HEIGHT - 12) {
      // 2. Plains Cabin / House with loot chest & crafting table
      this.placePlainsCabin(blocks, meta, chestSpawns, wx0, wz0, heights);
    } else if (awayFromOrigin && centerBiome === 'mountains' && structRoll > 0.89 && centerH > SEA_LEVEL + 16) {
      // 3. Abandoned mountain mine gallery
      this.placeMineGallery(blocks, meta, 28 + Math.floor(coordHash(cx, 31, cz, this.seed) * 12));
    }

    // Surface decorations: trees, cacti, flowers, tall grass, mushrooms, snow layer, sugar cane
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const colIdx = lz * CHUNK_SIZE + lx;
        const h = heights[colIdx];
        const biome = biomes[colIdx];
        const wx = wx0 + lx;
        const wz = wz0 + lz;
        if (h <= SEA_LEVEL || h >= CHUNK_HEIGHT - 12) continue;

        const topBlock = blocks[chunkIndex(lx, h, lz)];
        const aboveIdx = chunkIndex(lx, h + 1, lz);
        if (blocks[aboveIdx] !== BlockId.AIR) continue;

        const r = coordHash(wx, h, wz, this.seed + 555);
        const nearSpawn = wx * wx + wz * wz < 20;

        // Trees
        if (!nearSpawn && lx >= 2 && lx <= CHUNK_SIZE - 3 && lz >= 2 && lz <= CHUNK_SIZE - 3) {
          let treeChance = 0;
          if (biome === 'forest') treeChance = 0.036;
          else if (biome === 'plains') treeChance = 0.011;
          else if (biome === 'tundra') treeChance = 0.012;
          else if (biome === 'mountains' && topBlock === BlockId.GRASS) treeChance = 0.008;

          if (r < treeChance && (topBlock === BlockId.GRASS || topBlock === BlockId.SNOW)) {
            const variant = coordHash(wx, 17, wz, this.seed + 888);
            if (biome === 'tundra') {
              this.placeSpruceTree(blocks, lx, h + 1, lz, variant);
            } else if (biome === 'forest' && variant > 0.65) {
              this.placeBirchTree(blocks, lx, h + 1, lz, variant);
            } else {
              this.placeOakTree(blocks, lx, h + 1, lz, variant);
            }
            continue;
          }
        }

        // Desert cacti
        if (biome === 'desert' && topBlock === BlockId.SAND && r > 0.985) {
          const ch = 2 + Math.floor(coordHash(wx, 3, wz, this.seed) * 2);
          for (let dy = 1; dy <= ch && h + dy < CHUNK_HEIGHT - 2; dy++) {
            blocks[chunkIndex(lx, h + dy, lz)] = BlockId.CACTUS;
          }
          continue;
        }

        // River reeds (sugar cane) near water at sea level + 1
        if ((h === SEA_LEVEL + 1 || rivers[colIdx]) && (topBlock === BlockId.SAND || topBlock === BlockId.GRASS) && r > 0.93) {
          const reedH = 2 + Math.floor(coordHash(wx, 9, wz, this.seed) * 2);
          for (let dy = 1; dy <= reedH; dy++) {
            blocks[chunkIndex(lx, h + dy, lz)] = BlockId.SUGAR_CANE;
          }
          continue;
        }

        // Snow layer in tundra
        if (biome === 'tundra' && topBlock === BlockId.SNOW && r > 0.45) {
          blocks[aboveIdx] = BlockId.SNOW_LAYER;
          continue;
        }

        // Mushrooms in dense forest
        if (biome === 'forest' && topBlock === BlockId.GRASS && r > 0.988) {
          blocks[aboveIdx] = r > 0.994 ? BlockId.MUSHROOM_RED : BlockId.MUSHROOM_BROWN;
          continue;
        }

        // Grass & flowers on grassy biomes
        if (topBlock === BlockId.GRASS && (biome === 'plains' || biome === 'forest')) {
          if (r > 0.87 && r <= 0.968) {
            blocks[aboveIdx] = BlockId.TALL_GRASS;
          } else if (r > 0.968 && r <= 0.984) {
            blocks[aboveIdx] = BlockId.FLOWER_YELLOW;
          } else if (r > 0.984) {
            blocks[aboveIdx] = BlockId.FLOWER_RED;
          }
        }
      }
    }

    // Guarantee scenic oak trees right outside spawn clearing in chunk (0,0)
    if (cx === 0 && cz === 0) {
      const guaranteedSpots: Array<[number, number]> = [
        [6, 10],
        [11, 5],
      ];
      for (const [tx, tz] of guaranteedSpots) {
        const h = heights[tz * CHUNK_SIZE + tx];
        if (h > SEA_LEVEL && blocks[chunkIndex(tx, h, tz)] === BlockId.GRASS && blocks[chunkIndex(tx, h + 1, tz)] === BlockId.AIR) {
          this.placeOakTree(blocks, tx, h + 1, tz, 0.5);
        }
      }
    }

    return { blocks, meta, chestSpawns };
  }

  private placeDungeon(
    blocks: Uint8Array,
    meta: Uint8Array,
    chestSpawns: StructureChestSpawn[],
    wx0: number,
    wz0: number,
    ox: number,
    oy: number,
    oz: number
  ): void {
    const w = 6;
    const h = 4;
    const d = 6;
    for (let dy = 0; dy <= h; dy++) {
      for (let dz = 0; dz <= d; dz++) {
        for (let dx = 0; dx <= w; dx++) {
          const lx = ox + dx;
          const y = oy + dy;
          const lz = oz + dz;
          if (lx < 1 || lx >= CHUNK_SIZE - 1 || lz < 1 || lz >= CHUNK_SIZE - 1 || y < 3 || y >= CHUNK_HEIGHT - 2) continue;
          const isBorder = dx === 0 || dx === w || dz === 0 || dz === d || dy === 0 || dy === h;
          const idx = chunkIndex(lx, y, lz);
          if (isBorder) {
            const mossy = coordHash(wx0 + lx, y, wz0 + lz, this.seed + 77) < 0.45;
            blocks[idx] = mossy ? BlockId.MOSSY_COBBLESTONE : BlockId.COBBLESTONE;
          } else {
            blocks[idx] = BlockId.AIR;
          }
          meta[idx] = 0;
        }
      }
    }
    // Center spawner + wall chest
    const spX = ox + 3;
    const spZ = oz + 3;
    blocks[chunkIndex(spX, oy + 1, spZ)] = BlockId.MONSTER_SPAWNER;
    const chX = ox + 1;
    const chZ = oz + 3;
    blocks[chunkIndex(chX, oy + 1, chZ)] = BlockId.CHEST;
    chestSpawns.push({ wx: wx0 + chX, wy: oy + 1, wz: wz0 + chZ, lootType: 'dungeon' });
  }

  private placePlainsCabin(
    blocks: Uint8Array,
    meta: Uint8Array,
    chestSpawns: StructureChestSpawn[],
    wx0: number,
    wz0: number,
    heights: Int16Array
  ): void {
    const ox = 5;
    const oz = 5;
    const baseY = heights[7 * CHUNK_SIZE + 7];
    // Verify roughly flat patch
    for (let dz = 0; dz <= 5; dz++) {
      for (let dx = 0; dx <= 5; dx++) {
        if (Math.abs(heights[(oz + dz) * CHUNK_SIZE + (ox + dx)] - baseY) > 2) return;
      }
    }

    // Foundation + 5x4x5 wooden house
    for (let dz = 0; dz <= 5; dz++) {
      for (let dx = 0; dx <= 5; dx++) {
        const lx = ox + dx;
        const lz = oz + dz;
        for (let y = baseY - 2; y <= baseY; y++) {
          blocks[chunkIndex(lx, y, lz)] = BlockId.COBBLESTONE;
        }
        // Clear interior & build walls
        for (let dy = 1; dy <= 5; dy++) {
          const idx = chunkIndex(lx, baseY + dy, lz);
          const isCorner = (dx === 0 || dx === 5) && (dz === 0 || dz === 5);
          const isWall = dx === 0 || dx === 5 || dz === 0 || dz === 5;
          if (dy <= 3) {
            if (isCorner) {
              blocks[idx] = BlockId.OAK_LOG;
            } else if (isWall) {
              // Front door on dz === 5, dx === 2
              if (dz === 5 && dx === 2 && (dy === 1 || dy === 2)) {
                blocks[idx] = BlockId.OAK_DOOR_CLOSED;
                meta[idx] = dy === 2 ? 8 : 0;
              } else if (dy === 2 && ((dx === 2 || dx === 3) && dz === 0 || (dz === 2 || dz === 3) && (dx === 0 || dx === 5))) {
                blocks[idx] = BlockId.GLASS;
              } else {
                blocks[idx] = BlockId.OAK_PLANKS;
              }
            } else {
              blocks[idx] = BlockId.AIR;
            }
          } else if (dy === 4) {
            blocks[idx] = isWall ? BlockId.SPRUCE_STAIRS : BlockId.OAK_PLANKS;
            if (dz === 0) meta[idx] = 2;
            else if (dz === 5) meta[idx] = 3;
            else if (dx === 0) meta[idx] = 0;
            else if (dx === 5) meta[idx] = 1;
          } else if (dy === 5 && dx >= 1 && dx <= 4 && dz >= 1 && dz <= 4) {
            blocks[idx] = BlockId.SPRUCE_SLAB;
            meta[idx] = 0;
          }
        }
      }
    }

    // Interior furnishings: crafting table, torch, loot chest
    blocks[chunkIndex(ox + 1, baseY + 1, oz + 1)] = BlockId.CRAFTING_TABLE;
    blocks[chunkIndex(ox + 4, baseY + 1, oz + 1)] = BlockId.CHEST;
    blocks[chunkIndex(ox + 2, baseY + 3, oz + 1)] = BlockId.TORCH;
    meta[chunkIndex(ox + 2, baseY + 3, oz + 1)] = 3;
    chestSpawns.push({ wx: wx0 + ox + 4, wy: baseY + 1, wz: wz0 + oz + 1, lootType: 'cabin' });
  }

  private placeMineGallery(blocks: Uint8Array, meta: Uint8Array, y0: number): void {
    const zMid = 7;
    for (let lx = 1; lx < CHUNK_SIZE - 1; lx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = 0; dy <= 2; dy++) {
          const idx = chunkIndex(lx, y0 + dy, zMid + dz);
          blocks[idx] = BlockId.AIR;
          meta[idx] = 0;
        }
        // Planks floor bridge if cave underneath
        const floorIdx = chunkIndex(lx, y0 - 1, zMid + dz);
        if (blocks[floorIdx] === BlockId.AIR) {
          blocks[floorIdx] = BlockId.OAK_PLANKS;
        }
      }
      // Timber arches every 4 blocks
      if (lx % 4 === 2) {
        blocks[chunkIndex(lx, y0, zMid - 1)] = BlockId.OAK_FENCE;
        blocks[chunkIndex(lx, y0 + 1, zMid - 1)] = BlockId.OAK_FENCE;
        blocks[chunkIndex(lx, y0, zMid + 1)] = BlockId.OAK_FENCE;
        blocks[chunkIndex(lx, y0 + 1, zMid + 1)] = BlockId.OAK_FENCE;
        blocks[chunkIndex(lx, y0 + 2, zMid - 1)] = BlockId.OAK_PLANKS;
        blocks[chunkIndex(lx, y0 + 2, zMid)] = BlockId.OAK_PLANKS;
        blocks[chunkIndex(lx, y0 + 2, zMid + 1)] = BlockId.OAK_PLANKS;
        if (lx === 6) {
          blocks[chunkIndex(lx, y0 + 1, zMid)] = BlockId.TORCH;
          meta[chunkIndex(lx, y0 + 1, zMid)] = 0;
        }
      }
    }
  }

  private placeOakTree(blocks: Uint8Array, lx: number, baseY: number, lz: number, r: number): void {
    const trunkH = 4 + (r > 0.5 ? 1 : 0);
    for (let dy = 0; dy < trunkH; dy++) {
      blocks[chunkIndex(lx, baseY + dy, lz)] = BlockId.OAK_LOG;
    }
    const leafStart = baseY + trunkH - 2;
    for (let dy = 0; dy <= 3; dy++) {
      const y = leafStart + dy;
      if (y >= CHUNK_HEIGHT - 1) continue;
      const radius = dy >= 2 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dz === 0 && dy < 2) continue;
          if (Math.abs(dx) === radius && Math.abs(dz) === radius && (dy === 3 || (dx + dz) % 2 === 0)) continue;
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE) continue;
          const idx = chunkIndex(nx, y, nz);
          if (blocks[idx] === BlockId.AIR) {
            blocks[idx] = BlockId.OAK_LEAVES;
          }
        }
      }
    }
  }

  private placeBirchTree(blocks: Uint8Array, lx: number, baseY: number, lz: number, r: number): void {
    const trunkH = 5 + (r > 0.8 ? 1 : 0);
    for (let dy = 0; dy < trunkH; dy++) {
      blocks[chunkIndex(lx, baseY + dy, lz)] = BlockId.BIRCH_LOG;
    }
    const leafStart = baseY + trunkH - 2;
    for (let dy = 0; dy <= 3; dy++) {
      const y = leafStart + dy;
      if (y >= CHUNK_HEIGHT - 1) continue;
      const radius = dy >= 2 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dz === 0 && dy < 2) continue;
          if (Math.abs(dx) === radius && Math.abs(dz) === radius && dy !== 1) continue;
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE) continue;
          const idx = chunkIndex(nx, y, nz);
          if (blocks[idx] === BlockId.AIR) {
            blocks[idx] = BlockId.BIRCH_LEAVES;
          }
        }
      }
    }
  }

  private placeSpruceTree(blocks: Uint8Array, lx: number, baseY: number, lz: number, r: number): void {
    const trunkH = 6 + (r > 0.5 ? 1 : 0);
    for (let dy = 0; dy < trunkH; dy++) {
      blocks[chunkIndex(lx, baseY + dy, lz)] = BlockId.SPRUCE_LOG;
    }
    for (let dy = 2; dy <= trunkH + 1; dy++) {
      const y = baseY + dy;
      if (y >= CHUNK_HEIGHT - 1) continue;
      const layer = trunkH + 1 - dy;
      const radius = layer === 0 ? 0 : layer <= 2 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dz === 0 && dy < trunkH) continue;
          if (radius === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE) continue;
          const idx = chunkIndex(nx, y, nz);
          if (blocks[idx] === BlockId.AIR) {
            blocks[idx] = BlockId.SPRUCE_LEAVES;
          }
        }
      }
    }
  }
}

/** Grows a tree in live world coordinates (used when a sapling matures via random ticks or bone meal). */
export function growTreeInWorld(
  getBlock: (x: number, y: number, z: number) => number,
  setBlock: (x: number, y: number, z: number, bid: number, meta?: number) => void,
  wx: number,
  wy: number,
  wz: number,
  saplingId: number,
  rng: () => number = Math.random
): boolean {
  const isSpruce = saplingId === BlockId.SPRUCE_SAPLING;
  const isBirch = saplingId === BlockId.BIRCH_SAPLING;
  const logId = isSpruce ? BlockId.SPRUCE_LOG : isBirch ? BlockId.BIRCH_LOG : BlockId.OAK_LOG;
  const leafId = isSpruce ? BlockId.SPRUCE_LEAVES : isBirch ? BlockId.BIRCH_LEAVES : BlockId.OAK_LEAVES;
  const trunkH = isSpruce ? 6 : isBirch ? 5 : 4 + (rng() > 0.5 ? 1 : 0);

  // Ensure vertical headroom
  for (let dy = 1; dy <= trunkH + 1; dy++) {
    const b = getBlock(wx, wy + dy, wz);
    if (b !== BlockId.AIR && b !== leafId) return false;
  }

  for (let dy = 0; dy < trunkH; dy++) {
    setBlock(wx, wy + dy, wz, logId, 0);
  }

  if (isSpruce) {
    for (let dy = 2; dy <= trunkH + 1; dy++) {
      const layer = trunkH + 1 - dy;
      const radius = layer === 0 ? 0 : layer <= 2 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dz === 0 && dy < trunkH) continue;
          if (radius === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          if (getBlock(wx + dx, wy + dy, wz + dz) === BlockId.AIR) {
            setBlock(wx + dx, wy + dy, wz + dz, leafId, 0);
          }
        }
      }
    }
  } else {
    const leafStart = wy + trunkH - 2;
    for (let dy = 0; dy <= 3; dy++) {
      const radius = dy >= 2 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dz === 0 && dy < 2) continue;
          if (Math.abs(dx) === radius && Math.abs(dz) === radius && dy === 3) continue;
          if (getBlock(wx + dx, leafStart + dy, wz + dz) === BlockId.AIR) {
            setBlock(wx + dx, leafStart + dy, wz + dz, leafId, 0);
          }
        }
      }
    }
  }
  return true;
}

export function findSafeSpawn(seed: number): { x: number; y: number; z: number } {
  const gen = new TerrainGenerator(seed);
  for (let radius = 0; radius <= 32; radius += 2) {
    for (let angle = 0; angle < 8; angle++) {
      const wx = Math.round(2 + Math.cos((angle / 8) * Math.PI * 2) * radius);
      const wz = Math.round(2 + Math.sin((angle / 8) * Math.PI * 2) * radius);
      const col = gen.sampleColumn(wx, wz);
      if (col.height > SEA_LEVEL + 1 && (col.biome === 'plains' || col.biome === 'forest')) {
        return { x: wx + 0.5, y: col.height + 1.2, z: wz + 0.5 };
      }
    }
  }
  const fallback = gen.sampleColumn(2, 2);
  return { x: 2.5, y: Math.max(SEA_LEVEL + 2, fallback.height + 1.5), z: 2.5 };
}
