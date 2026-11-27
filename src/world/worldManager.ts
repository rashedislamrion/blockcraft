import * as THREE from 'three';
import {
  BiomeType,
  BlockEntityRecord,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  ChestState,
  FurnaceState,
} from '../types/game';
import { BlockId, getBlockDef } from './blocks';
import {
  checkBlockSupport,
  generateStructureLoot,
  performRandomTick,
  stepFluidCell,
  stepGravityBlock,
  WorldSimulationAdapter,
} from './fluids';
import {
  computeChunkLight,
  extractEdgeBlockStrip,
  extractEdgeLightStrip,
  getEffectiveLight,
} from './lighting';
import { buildChunkMesh, ChunkMeshBuffers, MeshLayerData, MeshOptions, NeighborChunks } from './mesher';
import { chunkIndex, StructureChestSpawn, TerrainGenerator } from './terrainGen';
import { createEmptyFurnace, tickFurnace } from '../systems/crafting';
import { createEmptySlots } from '../systems/inventory';
import {
  createLavaMaterial,
  createSharedVoxelUniforms,
  createTerrainMaterial,
  createWaterMaterial,
  VoxelShaderUniforms,
} from '../rendering/voxelShaders';
import type { ChunkWorkerRequest, ChunkWorkerResponse } from '../workers/chunkWorker';

export interface ChunkRecord {
  cx: number;
  cz: number;
  key: string;
  blocks: Uint8Array;
  meta: Uint8Array;
  light: Uint8Array;
  group: THREE.Group;
  opaqueMesh: THREE.Mesh | null;
  cutoutMesh: THREE.Mesh | null;
  transparentMesh: THREE.Mesh | null;
  waterMesh: THREE.Mesh | null;
  lavaMesh: THREE.Mesh | null;
  dirtyMesh: boolean;
  urgentMesh: boolean;
  remeshInFlight: boolean;
}

interface PendingMeshUpload {
  cx: number;
  cz: number;
  key: string;
  blocks?: Uint8Array;
  meta?: Uint8Array;
  chestSpawns?: StructureChestSpawn[];
  light: Uint8Array;
  mesh: ChunkMeshBuffers;
}

interface PrimedTnt {
  x: number;
  y: number;
  z: number;
  fuse: number;
  mesh: THREE.Mesh;
}

interface ScheduledFluidCell {
  x: number;
  y: number;
  z: number;
  delay: number;
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function blockEntityKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function floorDiv(n: number, d: number): number {
  return Math.floor(n / d);
}

export function mod(n: number, d: number): number {
  return ((n % d) + d) % d;
}

export class WorldManager implements WorldSimulationAdapter {
  public seed = 1337;
  private terrainGen: TerrainGenerator;
  private readonly scene: THREE.Scene;
  private readonly chunks = new Map<string, ChunkRecord>();
  private readonly inFlightGen = new Set<string>();
  private readonly pendingUploads: PendingMeshUpload[] = [];
  private readonly chunkDiffs = new Map<string, Map<number, number>>();
  private readonly chunkMetaDiffs = new Map<string, Map<number, number>>();
  private readonly blockEntities = new Map<string, BlockEntityRecord>();
  private readonly primedTnt: PrimedTnt[] = [];
  private readonly fluidQueue: ScheduledFluidCell[] = [];
  private readonly fluidQueueKeys = new Set<string>();
  private readonly workers: Worker[] = [];
  private workerCursor = 0;
  private requestSeq = 1;
  private generationEpoch = 1;

  // Cached spiral offsets per render distance (zero per-frame allocations!)
  private cachedSpiralRd = -1;
  private cachedSpiralOffsets: Array<[number, number]> = [];
  private lastRingPcx = Number.NaN;
  private lastRingPcz = Number.NaN;
  private lastRingRd = -1;
  private lastRingComplete = false;
  private lastSortPcx = Number.NaN;
  private lastSortPcz = Number.NaN;

  private randomTickAccum = 0;
  public currentDaylight = 1.0;

  public readonly shaderUniforms: VoxelShaderUniforms;
  private readonly opaqueMat: THREE.MeshLambertMaterial;
  private readonly cutoutMat: THREE.MeshLambertMaterial;
  private readonly transparentMat: THREE.MeshLambertMaterial;
  private readonly waterMat: THREE.ShaderMaterial;
  private readonly lavaMat: THREE.ShaderMaterial;
  private readonly tntGeo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
  private readonly tntMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  public meshOptions: MeshOptions = {
    ambientOcclusion: true,
    fancyLeaves: true,
  };

  public onExplosion?: (x: number, y: number, z: number, radius: number) => void;
  public onBlockEntityUpdated?: () => void;
  public onBlockPopped?: (x: number, y: number, z: number, blockId: number, meta: number) => void;

  private shadowsEnabled = true;

  constructor(scene: THREE.Scene, atlasTexture: THREE.Texture, isSoftwareGl: boolean) {
    this.scene = scene;
    this.terrainGen = new TerrainGenerator(this.seed);
    this.shadowsEnabled = !isSoftwareGl;

    this.shaderUniforms = createSharedVoxelUniforms();
    this.opaqueMat = createTerrainMaterial(atlasTexture, this.shaderUniforms, 'opaque');
    this.cutoutMat = createTerrainMaterial(atlasTexture, this.shaderUniforms, 'cutout');
    this.transparentMat = createTerrainMaterial(atlasTexture, this.shaderUniforms, 'transparent');
    this.waterMat = createWaterMaterial(this.shaderUniforms);
    this.lavaMat = createLavaMaterial(this.shaderUniforms);

    this.initWorkers();
  }

  private initWorkers(): void {
    if (typeof Worker === 'undefined') return;
    try {
      const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
      // 1 worker on <= 2-core devices; min(max(1, cores - 1), 4) otherwise
      const count = hw <= 2 ? 1 : Math.min(4, Math.max(1, hw - 1));
      for (let i = 0; i < count; i++) {
        const w = new Worker(new URL('../workers/chunkWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (ev: MessageEvent<ChunkWorkerResponse>) => {
          this.handleWorkerResponse(ev.data);
        };
        w.onerror = () => {
          // Graceful fallback handled
        };
        this.workers.push(w);
      }
    } catch {
      // Fallback to synchronous generation if Web Workers aren't available
    }
  }

  public setSimpleWater(enabled: boolean): void {
    this.shaderUniforms.uSimpleWater.value = enabled ? 1.0 : 0.0;
  }

  public updateAtlasTexture(atlasTexture: THREE.Texture): void {
    this.opaqueMat.map = atlasTexture;
    this.opaqueMat.needsUpdate = true;
    this.cutoutMat.map = atlasTexture;
    this.cutoutMat.needsUpdate = true;
    this.transparentMat.map = atlasTexture;
    this.transparentMat.needsUpdate = true;
  }

  public rebuildGpuResources(atlasTexture: THREE.Texture): void {
    this.updateAtlasTexture(atlasTexture);
    for (const chunk of this.chunks.values()) {
      chunk.dirtyMesh = true;
      chunk.urgentMesh = true;
      chunk.remeshInFlight = false;
    }
    this.lastRingComplete = false;
  }

  public setShadowsEnabled(enabled: boolean, isSoftwareGl: boolean): void {
    this.shadowsEnabled = enabled && !isSoftwareGl;
    for (const chunk of this.chunks.values()) {
      if (chunk.opaqueMesh) {
        chunk.opaqueMesh.castShadow = this.shadowsEnabled;
        chunk.opaqueMesh.receiveShadow = this.shadowsEnabled;
      }
      if (chunk.cutoutMesh) {
        chunk.cutoutMesh.receiveShadow = this.shadowsEnabled;
      }
    }
  }

  public setMeshOptions(options: MeshOptions): void {
    const changed =
      this.meshOptions.ambientOcclusion !== options.ambientOcclusion ||
      this.meshOptions.fancyLeaves !== options.fancyLeaves;
    this.meshOptions = { ...options };
    if (changed) {
      for (const chunk of this.chunks.values()) {
        chunk.dirtyMesh = true;
      }
    }
  }

  public resetWorld(
    seed: number,
    savedDiffs?: Record<string, number[]>,
    savedBlockEntities?: BlockEntityRecord[],
    savedMetaDiffs?: Record<string, number[]>
  ): void {
    this.generationEpoch++;
    this.clearAllChunks();
    this.seed = seed;
    this.terrainGen = new TerrainGenerator(seed);
    this.chunkDiffs.clear();
    this.chunkMetaDiffs.clear();
    this.blockEntities.clear();
    this.fluidQueue.length = 0;
    this.fluidQueueKeys.clear();
    this.lastRingComplete = false;

    if (savedDiffs) {
      for (const [key, arr] of Object.entries(savedDiffs)) {
        const m = new Map<number, number>();
        for (let i = 0; i < arr.length; i += 2) {
          m.set(arr[i], arr[i + 1]);
        }
        this.chunkDiffs.set(key, m);
      }
    }
    if (savedMetaDiffs) {
      for (const [key, arr] of Object.entries(savedMetaDiffs)) {
        const m = new Map<number, number>();
        for (let i = 0; i < arr.length; i += 2) {
          m.set(arr[i], arr[i + 1]);
        }
        this.chunkMetaDiffs.set(key, m);
      }
    }
    if (savedBlockEntities) {
      for (const be of savedBlockEntities) {
        this.blockEntities.set(blockEntityKey(be.x, be.y, be.z), JSON.parse(JSON.stringify(be)) as BlockEntityRecord);
      }
    }
  }

  public clearAllChunks(): void {
    this.inFlightGen.clear();
    this.pendingUploads.length = 0;
    this.lastRingComplete = false;
    for (const chunk of this.chunks.values()) {
      this.disposeChunkMeshes(chunk);
      this.scene.remove(chunk.group);
    }
    this.chunks.clear();
    for (const t of this.primedTnt) {
      this.scene.remove(t.mesh);
      (t.mesh.material as THREE.Material).dispose();
    }
    this.primedTnt.length = 0;
  }

  public getLoadedChunkCount(): number {
    return this.chunks.size;
  }

  public getBiomeAt(wx: number, wz: number): BiomeType {
    return this.terrainGen.sampleColumn(Math.floor(wx), Math.floor(wz)).biome;
  }

  public isChunkLoaded(cx: number, cz: number): boolean {
    return this.chunks.has(chunkKey(cx, cz));
  }

  public getBlock(wx: number, wy: number, wz: number): number {
    if (wy < 0) return BlockId.BEDROCK;
    if (wy >= CHUNK_HEIGHT) return BlockId.AIR;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return BlockId.AIR;
    const lx = mod(wx, CHUNK_SIZE);
    const lz = mod(wz, CHUNK_SIZE);
    return chunk.blocks[chunkIndex(lx, wy, lz)];
  }

  public getMeta(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return 0;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return 0;
    const lx = mod(wx, CHUNK_SIZE);
    const lz = mod(wz, CHUNK_SIZE);
    return chunk.meta[chunkIndex(lx, wy, lz)];
  }

  public getPackedLightAt(wx: number, wy: number, wz: number): number {
    if (wy >= CHUNK_HEIGHT) return 0xf0;
    if (wy < 0) return 0;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return 0xf0;
    const lx = mod(wx, CHUNK_SIZE);
    const lz = mod(wz, CHUNK_SIZE);
    return chunk.light[chunkIndex(lx, wy, lz)];
  }

  public getEffectiveLight(wx: number, wy: number, wz: number): number {
    return getEffectiveLight(this.getPackedLightAt(wx, wy, wz), this.currentDaylight);
  }

  public setBlock(wx: number, wy: number, wz: number, blockId: number, recordDiff = true): boolean {
    return this.setBlockWithMeta(wx, wy, wz, blockId, 0, recordDiff, true);
  }

  public setBlockWithMeta(
    wx: number,
    wy: number,
    wz: number,
    blockId: number,
    metaVal: number,
    recordDiff = true,
    urgent = true
  ): boolean {
    if (wy <= 0 || wy >= CHUNK_HEIGHT) return false;
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return false;

    const lx = mod(wx, CHUNK_SIZE);
    const lz = mod(wz, CHUNK_SIZE);
    const idx = chunkIndex(lx, wy, lz);
    const prev = chunk.blocks[idx];
    const prevMeta = chunk.meta[idx];
    if (prev === blockId && prevMeta === metaVal) return false;

    chunk.blocks[idx] = blockId;
    chunk.meta[idx] = metaVal;
    chunk.dirtyMesh = true;
    if (urgent) chunk.urgentMesh = true;

    // Clean up or initialize block entities
    const beKey = blockEntityKey(wx, wy, wz);
    const prevIsFurnace = prev === BlockId.FURNACE || prev === BlockId.FURNACE_LIT;
    const nextIsFurnace = blockId === BlockId.FURNACE || blockId === BlockId.FURNACE_LIT;
    if (prevIsFurnace && !nextIsFurnace) {
      this.blockEntities.delete(beKey);
    } else if (prev === BlockId.CHEST && blockId !== BlockId.CHEST) {
      this.blockEntities.delete(beKey);
    }
    if (nextIsFurnace && !this.blockEntities.has(beKey)) {
      this.blockEntities.set(beKey, {
        type: 'furnace',
        x: wx,
        y: wy,
        z: wz,
        furnace: createEmptyFurnace(),
      });
    } else if (blockId === BlockId.CHEST && !this.blockEntities.has(beKey)) {
      this.blockEntities.set(beKey, {
        type: 'chest',
        x: wx,
        y: wy,
        z: wz,
        chest: { slots: createEmptySlots(27) },
      });
    }

    if (recordDiff) {
      let diffMap = this.chunkDiffs.get(key);
      if (!diffMap) {
        diffMap = new Map<number, number>();
        this.chunkDiffs.set(key, diffMap);
      }
      diffMap.set(idx, blockId);

      let metaMap = this.chunkMetaDiffs.get(key);
      if (!metaMap) {
        metaMap = new Map<number, number>();
        this.chunkMetaDiffs.set(key, metaMap);
      }
      metaMap.set(idx, metaVal);
    }

    // Mark adjacent chunks dirty if edit occurred on a chunk edge
    if (lx === 0) this.markDirty(cx - 1, cz, urgent);
    else if (lx === CHUNK_SIZE - 1) this.markDirty(cx + 1, cz, urgent);
    if (lz === 0) this.markDirty(cx, cz - 1, urgent);
    else if (lz === CHUNK_SIZE - 1) this.markDirty(cx, cz + 1, urgent);

    // Fluid scheduling
    if (blockId === BlockId.WATER || blockId === BlockId.LAVA) {
      this.scheduleFluid(wx, wy, wz, blockId === BlockId.LAVA ? 0.45 : 0.18);
    } else {
      // Wake up neighboring fluids, gravity blocks, and support-dependent blocks
      this.scheduleFluidNeighbors(wx, wy, wz);
    }

    // Gravity check on placed sand/gravel or block above broken block
    if (getBlockDef(blockId).gravity) {
      stepGravityBlock(this, wx, wy, wz);
    }
    if (blockId === BlockId.AIR) {
      // Cascade falling sand/gravel stack above
      for (let gy = wy + 1; gy < CHUNK_HEIGHT - 1; gy++) {
        const aboveId = this.getBlock(wx, gy, wz);
        if (getBlockDef(aboveId).gravity) {
          stepGravityBlock(this, wx, gy, wz);
        } else {
          break;
        }
      }
      // Support-pop check on immediate neighbors
      checkBlockSupport(this, wx, wy + 1, wz);
      checkBlockSupport(this, wx + 1, wy, wz);
      checkBlockSupport(this, wx - 1, wy, wz);
      checkBlockSupport(this, wx, wy, wz + 1);
      checkBlockSupport(this, wx, wy, wz - 1);
    }

    return true;
  }

  private scheduleFluid(x: number, y: number, z: number, delay: number): void {
    if (this.fluidQueue.length > 320) return;
    const k = `${x},${y},${z}`;
    if (this.fluidQueueKeys.has(k)) return;
    this.fluidQueueKeys.add(k);
    this.fluidQueue.push({ x, y, z, delay });
  }

  private scheduleFluidNeighbors(wx: number, wy: number, wz: number): void {
    const checks: Array<[number, number, number]> = [
      [wx, wy + 1, wz],
      [wx, wy - 1, wz],
      [wx + 1, wy, wz],
      [wx - 1, wy, wz],
      [wx, wy, wz + 1],
      [wx, wy, wz - 1],
    ];
    for (const [nx, ny, nz] of checks) {
      const nb = this.getBlock(nx, ny, nz);
      if (nb === BlockId.WATER || nb === BlockId.LAVA) {
        this.scheduleFluid(nx, ny, nz, nb === BlockId.LAVA ? 0.45 : 0.18);
      }
    }
  }

  public igniteTnt(x: number, y: number, z: number): void {
    if (this.getBlock(x, y, z) !== BlockId.TNT) return;
    this.setBlock(x, y, z, BlockId.AIR, true);
    const mesh = new THREE.Mesh(this.tntGeo, this.tntMat.clone());
    mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.scene.add(mesh);
    this.primedTnt.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, fuse: 2.2, mesh });
  }

  public explode(cx: number, cy: number, cz: number, radius: number): Array<{ x: number; y: number; z: number; blockId: number }> {
    const destroyed: Array<{ x: number; y: number; z: number; blockId: number }> = [];
    const r = Math.ceil(radius);
    const rSq = radius * radius;
    const ix = Math.floor(cx);
    const iy = Math.floor(cy);
    const iz = Math.floor(cz);

    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq > rSq) continue;
          const bx = ix + dx;
          const by = iy + dy;
          const bz = iz + dz;
          if (by <= 1 || by >= CHUNK_HEIGHT - 1) continue;
          const bid = this.getBlock(bx, by, bz);
          if (
            bid === BlockId.AIR ||
            bid === BlockId.BEDROCK ||
            bid === BlockId.OBSIDIAN ||
            bid === BlockId.WATER ||
            bid === BlockId.LAVA
          ) {
            continue;
          }
          if (bid === BlockId.TNT) {
            this.igniteTnt(bx, by, bz);
            continue;
          }
          if (dSq > rSq * 0.65 && Math.random() < 0.45) continue;
          this.setBlock(bx, by, bz, BlockId.AIR, true);
          destroyed.push({ x: bx, y: by, z: bz, blockId: bid });
        }
      }
    }
    return destroyed;
  }

  public getOrCreateFurnace(x: number, y: number, z: number): FurnaceState {
    const key = blockEntityKey(x, y, z);
    let rec = this.blockEntities.get(key);
    if (!rec || !rec.furnace) {
      rec = { type: 'furnace', x, y, z, furnace: createEmptyFurnace() };
      this.blockEntities.set(key, rec);
    }
    return rec.furnace!;
  }

  public getOrCreateChest(x: number, y: number, z: number): ChestState {
    const key = blockEntityKey(x, y, z);
    let rec = this.blockEntities.get(key);
    if (!rec || !rec.chest) {
      rec = { type: 'chest', x, y, z, chest: { slots: createEmptySlots(27) } };
      this.blockEntities.set(key, rec);
    }
    return rec.chest!;
  }

  public serializeDiffs(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [key, map] of this.chunkDiffs.entries()) {
      if (map.size === 0) continue;
      const arr: number[] = [];
      for (const [idx, bid] of map.entries()) arr.push(idx, bid);
      out[key] = arr;
    }
    return out;
  }

  public serializeMetaDiffs(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [key, map] of this.chunkMetaDiffs.entries()) {
      if (map.size === 0) continue;
      const arr: number[] = [];
      for (const [idx, mv] of map.entries()) arr.push(idx, mv);
      out[key] = arr;
    }
    return out;
  }

  public serializeBlockEntities(): BlockEntityRecord[] {
    return Array.from(this.blockEntities.values()).map((be) => JSON.parse(JSON.stringify(be)) as BlockEntityRecord);
  }

  private getSpiralOffsets(rd: number): Array<[number, number]> {
    if (this.cachedSpiralRd === rd) return this.cachedSpiralOffsets;
    const list: Array<{ dx: number; dz: number; dSq: number }> = [];
    for (let dz = -rd; dz <= rd; dz++) {
      for (let dx = -rd; dx <= rd; dx++) {
        const dSq = dx * dx + dz * dz;
        if (dSq > rd * rd + 1) continue;
        list.push({ dx, dz, dSq });
      }
    }
    list.sort((a, b) => a.dSq - b.dSq);
    this.cachedSpiralOffsets = list.map((p) => [p.dx, p.dz]);
    this.cachedSpiralRd = rd;
    return this.cachedSpiralOffsets;
  }

  public ensureChunksAround(
    playerX: number,
    playerZ: number,
    renderDistance: number,
    maxNewRequestsPerFrame = 4,
    lookX = 0,
    lookZ = -1
  ): { loadedInRing: number; totalInRing: number } {
    const pcx = floorDiv(Math.floor(playerX), CHUNK_SIZE);
    const pcz = floorDiv(Math.floor(playerZ), CHUNK_SIZE);
    const offsets = this.getSpiralOffsets(renderDistance);

    // Sort transparent/water renderOrder ONLY when crossing a chunk boundary (zero per-frame sorting!)
    if (pcx !== this.lastSortPcx || pcz !== this.lastSortPcz) {
      this.lastSortPcx = pcx;
      this.lastSortPcz = pcz;
      for (const chunk of this.chunks.values()) {
        const distSq = (chunk.cx - pcx) ** 2 + (chunk.cz - pcz) ** 2;
        const farBucket = Math.max(0, 60 - Math.min(60, Math.floor(Math.sqrt(distSq) * 3)));
        if (chunk.transparentMesh) chunk.transparentMesh.renderOrder = 2 + farBucket;
        if (chunk.waterMesh) chunk.waterMesh.renderOrder = 65 + farBucket;
      }
    }

    // Fast path: if player hasn't crossed a chunk boundary and the ring is already full, zero work!
    if (
      this.lastRingComplete &&
      pcx === this.lastRingPcx &&
      pcz === this.lastRingPcz &&
      renderDistance === this.lastRingRd
    ) {
      return { loadedInRing: offsets.length, totalInRing: offsets.length };
    }

    // Aggressively unload far chunks (> renderDistance + 1) to protect mobile RAM
    const unloadDist = renderDistance + 1;
    for (const [key, chunk] of this.chunks.entries()) {
      if (Math.abs(chunk.cx - pcx) > unloadDist || Math.abs(chunk.cz - pcz) > unloadDist) {
        this.disposeChunkMeshes(chunk);
        this.scene.remove(chunk.group);
        this.chunks.delete(key);
      }
    }

    // Enforce hard cache cap so memory never balloons on low-RAM phones
    const maxCache = Math.max(49, (renderDistance * 2 + 3) * (renderDistance * 2 + 3));
    if (this.chunks.size > maxCache) {
      const candidates: Array<{ key: string; chunk: ChunkRecord; dSq: number }> = [];
      for (const [key, chunk] of this.chunks.entries()) {
        candidates.push({ key, chunk, dSq: (chunk.cx - pcx) ** 2 + (chunk.cz - pcz) ** 2 });
      }
      candidates.sort((a, b) => b.dSq - a.dSq);
      const toDrop = this.chunks.size - maxCache;
      for (let i = 0; i < toDrop; i++) {
        const victim = candidates[i];
        this.disposeChunkMeshes(victim.chunk);
        this.scene.remove(victim.chunk.group);
        this.chunks.delete(victim.key);
      }
    }

    let loadedInRing = 0;
    let queued = 0;
    // Pass 1: closest chunks + chunks in front of camera
    for (let i = 0; i < offsets.length; i++) {
      const ox = offsets[i][0];
      const oz = offsets[i][1];
      const cx = pcx + ox;
      const cz = pcz + oz;
      const key = chunkKey(cx, cz);
      if (this.chunks.has(key)) {
        loadedInRing++;
      } else if (!this.inFlightGen.has(key) && queued < maxNewRequestsPerFrame) {
        const distSq = ox * ox + oz * oz;
        const inFront = distSq <= 4 || ox * lookX + oz * lookZ >= -0.25 * Math.sqrt(distSq);
        if (inFront) {
          this.requestChunkGeneration(cx, cz);
          queued++;
        }
      }
    }

    // Pass 2: fill remaining request slots with behind-camera chunks
    if (queued < maxNewRequestsPerFrame) {
      for (let i = 0; i < offsets.length && queued < maxNewRequestsPerFrame; i++) {
        const cx = pcx + offsets[i][0];
        const cz = pcz + offsets[i][1];
        const key = chunkKey(cx, cz);
        if (!this.chunks.has(key) && !this.inFlightGen.has(key)) {
          this.requestChunkGeneration(cx, cz);
          queued++;
        }
      }
    }

    this.lastRingPcx = pcx;
    this.lastRingPcz = pcz;
    this.lastRingRd = renderDistance;
    this.lastRingComplete = loadedInRing === offsets.length;
    return { loadedInRing, totalInRing: offsets.length };
  }

  public generateChunkSync(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    if (this.chunks.has(key)) return;
    const generated = this.terrainGen.generateChunkData(cx, cz);
    const blocks = generated.blocks;
    const meta = generated.meta;
    const diffs = this.chunkDiffs.get(key);
    if (diffs) {
      for (const [idx, bid] of diffs.entries()) blocks[idx] = bid;
    }
    const metaDiffs = this.chunkMetaDiffs.get(key);
    if (metaDiffs) {
      for (const [idx, mv] of metaDiffs.entries()) meta[idx] = mv;
    }
    const biomeTints = this.terrainGen.sampleChunkTintMap(cx, cz);
    const neighbors = this.getNeighborEdgeStrips(cx, cz);
    const light = computeChunkLight(blocks, {
      px: neighbors.pxLight,
      nx: neighbors.nxLight,
      pz: neighbors.pzLight,
      nz: neighbors.nzLight,
    });
    const mesh = buildChunkMesh(blocks, light, neighbors, { ...this.meshOptions, biomeTints }, meta);
    this.applyChunkUpload({ cx, cz, key, blocks, meta, chestSpawns: generated.chestSpawns, light, mesh });
  }

  private requestChunkGeneration(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    this.inFlightGen.add(key);

    if (this.workers.length === 0) {
      this.generateChunkSync(cx, cz);
      this.inFlightGen.delete(key);
      return;
    }

    const diffMap = this.chunkDiffs.get(key);
    let diffs: number[] | undefined;
    if (diffMap && diffMap.size > 0) {
      diffs = [];
      for (const [idx, bid] of diffMap.entries()) diffs.push(idx, bid);
    }

    const metaMap = this.chunkMetaDiffs.get(key);
    let metaDiffs: number[] | undefined;
    if (metaMap && metaMap.size > 0) {
      metaDiffs = [];
      for (const [idx, mv] of metaMap.entries()) metaDiffs.push(idx, mv);
    }

    const req: ChunkWorkerRequest = {
      type: 'generate',
      requestId: this.generationEpoch * 1_000_000 + (this.requestSeq++ % 999_999),
      seed: this.seed,
      cx,
      cz,
      diffs,
      metaDiffs,
      options: {
        ambientOcclusion: this.meshOptions.ambientOcclusion,
        fancyLeaves: this.meshOptions.fancyLeaves,
      },
    };

    const worker = this.workers[this.workerCursor % this.workers.length];
    this.workerCursor++;
    worker.postMessage(req);
  }

  private requestChunkRemesh(chunk: ChunkRecord): void {
    if (this.workers.length === 0) {
      const biomeTints = this.terrainGen.sampleChunkTintMap(chunk.cx, chunk.cz);
      const neighbors = this.getNeighborEdgeStrips(chunk.cx, chunk.cz);
      chunk.light = computeChunkLight(chunk.blocks, {
        px: neighbors.pxLight,
        nx: neighbors.nxLight,
        pz: neighbors.pzLight,
        nz: neighbors.nzLight,
      });
      const mesh = buildChunkMesh(chunk.blocks, chunk.light, neighbors, { ...this.meshOptions, biomeTints }, chunk.meta);
      this.rebuildChunkThreeMeshes(chunk, mesh);
      return;
    }

    chunk.remeshInFlight = true;
    const neighbors = this.getNeighborEdgeStrips(chunk.cx, chunk.cz);
    // Copy blocks & meta for worker transfer so main thread stays readable
    const blocksCopy = new Uint8Array(chunk.blocks);
    const metaCopy = new Uint8Array(chunk.meta);
    const transfers: Transferable[] = [blocksCopy.buffer, metaCopy.buffer];
    if (neighbors.px) transfers.push(neighbors.px.buffer);
    if (neighbors.nx) transfers.push(neighbors.nx.buffer);
    if (neighbors.pz) transfers.push(neighbors.pz.buffer);
    if (neighbors.nz) transfers.push(neighbors.nz.buffer);
    if (neighbors.pxLight) transfers.push(neighbors.pxLight.buffer);
    if (neighbors.nxLight) transfers.push(neighbors.nxLight.buffer);
    if (neighbors.pzLight) transfers.push(neighbors.pzLight.buffer);
    if (neighbors.nzLight) transfers.push(neighbors.nzLight.buffer);

    const req: ChunkWorkerRequest = {
      type: 'remesh',
      requestId: this.generationEpoch * 1_000_000 + (this.requestSeq++ % 999_999),
      seed: this.seed,
      cx: chunk.cx,
      cz: chunk.cz,
      blocks: blocksCopy,
      meta: metaCopy,
      neighbors,
      options: {
        ambientOcclusion: this.meshOptions.ambientOcclusion,
        fancyLeaves: this.meshOptions.fancyLeaves,
      },
    };
    const worker = this.workers[this.workerCursor % this.workers.length];
    this.workerCursor++;
    worker.postMessage(req, transfers);
  }

  private handleWorkerResponse(res: ChunkWorkerResponse): void {
    const epoch = Math.floor(res.requestId / 1_000_000);
    if (epoch !== this.generationEpoch) return;
    const key = chunkKey(res.cx, res.cz);
    this.inFlightGen.delete(key);
    const existing = this.chunks.get(key);
    if (existing) existing.remeshInFlight = false;

    this.pendingUploads.push({
      cx: res.cx,
      cz: res.cz,
      key,
      blocks: res.blocks,
      meta: res.meta,
      chestSpawns: res.chestSpawns,
      light: res.light,
      mesh: res.mesh,
    });
  }

  /**
   * Frame-budgeted update:
   * 1) Uploads worker-built chunk meshes
   * 2) Synchronous instant remesh ONLY for urgent player edits; all background seam remeshes go to workers!
   * 3) Fluid simulation, primed TNT, furnaces (with lit-state sync), and random block ticks
   */
  public update(dt: number, budgetMs = 3.5, playerX = 0, playerZ = 0): void {
    const start = performance.now();

    // 1. Upload worker-built meshes within budget
    while (this.pendingUploads.length > 0 && performance.now() - start < budgetMs) {
      const upload = this.pendingUploads.shift()!;
      this.applyChunkUpload(upload);
    }

    // 2. Process dirty chunks: urgent player edits synchronously (instant response), background remeshes via workers!
    let workerDispatched = 0;
    for (const chunk of this.chunks.values()) {
      if (!chunk.dirtyMesh) continue;
      if (chunk.urgentMesh) {
        if (performance.now() - start >= budgetMs + 2.0) continue;
        chunk.dirtyMesh = false;
        chunk.urgentMesh = false;
        const biomeTints = this.terrainGen.sampleChunkTintMap(chunk.cx, chunk.cz);
        const neighbors = this.getNeighborEdgeStrips(chunk.cx, chunk.cz);
        chunk.light = computeChunkLight(chunk.blocks, {
          px: neighbors.pxLight,
          nx: neighbors.nxLight,
          pz: neighbors.pzLight,
          nz: neighbors.nzLight,
        });
        const mesh = buildChunkMesh(
          chunk.blocks,
          chunk.light,
          neighbors,
          { ...this.meshOptions, biomeTints },
          chunk.meta
        );
        this.rebuildChunkThreeMeshes(chunk, mesh);
      } else if (!chunk.remeshInFlight && workerDispatched < 3) {
        chunk.dirtyMesh = false;
        this.requestChunkRemesh(chunk);
        workerDispatched++;
      }
    }

    // 3. Realistic fluid updates
    this.tickFluids(dt);

    // 4. Primed TNT
    for (let i = this.primedTnt.length - 1; i >= 0; i--) {
      const t = this.primedTnt[i];
      t.fuse -= dt;
      const flash = Math.sin(t.fuse * 24) > 0;
      (t.mesh.material as THREE.MeshBasicMaterial).color.setHex(flash ? 0xffffff : 0xd93829);
      const scale = 1 + (1 - Math.max(0, t.fuse / 2.2)) * 0.16;
      t.mesh.scale.setScalar(scale);
      if (t.fuse <= 0) {
        this.scene.remove(t.mesh);
        (t.mesh.material as THREE.Material).dispose();
        this.primedTnt.splice(i, 1);
        this.onExplosion?.(t.x, t.y, t.z, 4.4);
      }
    }

    // 5. Furnaces (keep ticking even when player is away + toggle FURNACE_LIT block)
    let furnaceChanged = false;
    for (const be of this.blockEntities.values()) {
      if (be.type === 'furnace' && be.furnace) {
        const wasBurning = be.furnace.burnTime > 0;
        if (tickFurnace(be.furnace, dt)) {
          furnaceChanged = true;
        }
        const nowBurning = be.furnace.burnTime > 0;
        if (wasBurning !== nowBurning) {
          const curBlock = this.getBlock(be.x, be.y, be.z);
          if (curBlock === BlockId.FURNACE || curBlock === BlockId.FURNACE_LIT) {
            const m = this.getMeta(be.x, be.y, be.z);
            this.setBlockWithMeta(
              be.x,
              be.y,
              be.z,
              nowBurning ? BlockId.FURNACE_LIT : BlockId.FURNACE,
              m,
              true,
              false
            );
          }
        }
      }
    }
    if (furnaceChanged) {
      this.onBlockEntityUpdated?.();
    }

    // 6. Random block ticks (crops, saplings, grass spread, farmland hydration, fire)
    this.randomTickAccum += dt;
    if (this.randomTickAccum >= 0.35) {
      this.randomTickAccum = 0;
      this.runRandomTicksNear(playerX, playerZ);
    }
  }

  private runRandomTicksNear(playerX: number, playerZ: number): void {
    const pcx = floorDiv(Math.floor(playerX), CHUNK_SIZE);
    const pcz = floorDiv(Math.floor(playerZ), CHUNK_SIZE);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const chunk = this.chunks.get(chunkKey(pcx + dx, pcz + dz));
        if (!chunk) continue;
        const wx0 = chunk.cx * CHUNK_SIZE;
        const wz0 = chunk.cz * CHUNK_SIZE;
        // 3 random surface/active column ticks per nearby chunk
        for (let t = 0; t < 3; t++) {
          const lx = Math.floor(Math.random() * CHUNK_SIZE);
          const lz = Math.floor(Math.random() * CHUNK_SIZE);
          // Scan top ~16 blocks near surface for active blocks (grass, crops, farmland, saplings, fire)
          for (let y = CHUNK_HEIGHT - 2; y >= 2; y--) {
            const bid = chunk.blocks[chunkIndex(lx, y, lz)];
            if (bid === BlockId.AIR) continue;
            if (
              bid === BlockId.GRASS ||
              bid === BlockId.FARMLAND ||
              bid === BlockId.FARMLAND_WET ||
              bid === BlockId.WHEAT_CROP ||
              bid === BlockId.CARROT_CROP ||
              bid === BlockId.POTATO_CROP ||
              bid === BlockId.OAK_SAPLING ||
              bid === BlockId.BIRCH_SAPLING ||
              bid === BlockId.SPRUCE_SAPLING ||
              bid === BlockId.FIRE
            ) {
              const effLight = this.getEffectiveLight(wx0 + lx, y + 1, wz0 + lz);
              performRandomTick(this, wx0 + lx, y, wz0 + lz, effLight);
            }
            break;
          }
        }
      }
    }
  }

  private tickFluids(dt: number): void {
    if (this.fluidQueue.length === 0) return;
    let processed = 0;
    for (let i = this.fluidQueue.length - 1; i >= 0 && processed < 14; i--) {
      const item = this.fluidQueue[i];
      item.delay -= dt;
      if (item.delay > 0) continue;
      this.fluidQueue.splice(i, 1);
      this.fluidQueueKeys.delete(`${item.x},${item.y},${item.z}`);
      processed++;

      const res = stepFluidCell(this, item.x, item.y, item.z);
      for (const [nx, ny, nz] of res.scheduleCoords) {
        const nb = this.getBlock(nx, ny, nz);
        this.scheduleFluid(nx, ny, nz, nb === BlockId.LAVA ? 0.45 : 0.18);
      }
    }
  }

  private markDirty(cx: number, cz: number, urgent = false): void {
    const c = this.chunks.get(chunkKey(cx, cz));
    if (c) {
      c.dirtyMesh = true;
      if (urgent) c.urgentMesh = true;
    }
  }

  /** Extracts lightweight 2 KB 1-voxel edge strips for all 4 loaded neighbors. */
  private getNeighborEdgeStrips(cx: number, cz: number): NeighborChunks {
    const px = this.chunks.get(chunkKey(cx + 1, cz));
    const nx = this.chunks.get(chunkKey(cx - 1, cz));
    const pz = this.chunks.get(chunkKey(cx, cz + 1));
    const nz = this.chunks.get(chunkKey(cx, cz - 1));
    return {
      px: px ? extractEdgeBlockStrip(px.blocks, 'px') : undefined,
      nx: nx ? extractEdgeBlockStrip(nx.blocks, 'nx') : undefined,
      pz: pz ? extractEdgeBlockStrip(pz.blocks, 'pz') : undefined,
      nz: nz ? extractEdgeBlockStrip(nz.blocks, 'nz') : undefined,
      pxLight: px ? extractEdgeLightStrip(px.light, 'px') : undefined,
      nxLight: nx ? extractEdgeLightStrip(nx.light, 'nx') : undefined,
      pzLight: pz ? extractEdgeLightStrip(pz.light, 'pz') : undefined,
      nzLight: nz ? extractEdgeLightStrip(nz.light, 'nz') : undefined,
    };
  }

  private applyChunkUpload(upload: PendingMeshUpload): void {
    let chunk = this.chunks.get(upload.key);
    if (!chunk) {
      if (!upload.blocks || !upload.meta) return;
      const group = new THREE.Group();
      group.position.set(upload.cx * CHUNK_SIZE, 0, upload.cz * CHUNK_SIZE);
      this.scene.add(group);
      chunk = {
        cx: upload.cx,
        cz: upload.cz,
        key: upload.key,
        blocks: upload.blocks,
        meta: upload.meta,
        light: upload.light,
        group,
        opaqueMesh: null,
        cutoutMesh: null,
        transparentMesh: null,
        waterMesh: null,
        lavaMesh: null,
        dirtyMesh: false,
        urgentMesh: false,
        remeshInFlight: false,
      };
      this.chunks.set(upload.key, chunk);

      // Populate procedural structure loot chests once (if not already saved/modified)
      if (upload.chestSpawns && upload.chestSpawns.length > 0) {
        for (const sp of upload.chestSpawns) {
          const beKey = blockEntityKey(sp.wx, sp.wy, sp.wz);
          if (!this.blockEntities.has(beKey) && this.getBlock(sp.wx, sp.wy, sp.wz) === BlockId.CHEST) {
            const loot = generateStructureLoot(sp.lootType, this.seed ^ (sp.wx * 73856093) ^ (sp.wz * 19349663));
            this.blockEntities.set(beKey, {
              type: 'chest',
              x: sp.wx,
              y: sp.wy,
              z: sp.wz,
              chest: { slots: loot },
            });
          }
        }
      }

      // Queue non-urgent background worker remesh for adjacent chunks to stitch chunk seams cleanly
      this.markDirty(upload.cx + 1, upload.cz, false);
      this.markDirty(upload.cx - 1, upload.cz, false);
      this.markDirty(upload.cx, upload.cz + 1, false);
      this.markDirty(upload.cx, upload.cz - 1, false);
    } else {
      chunk.light = upload.light;
    }

    this.rebuildChunkThreeMeshes(chunk, upload.mesh);
  }

  private buildLayerMesh(
    data: MeshLayerData,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    renderOrder: number
  ): THREE.Mesh | null {
    if (data.indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    geo.setAttribute('aTileOrigin', new THREE.BufferAttribute(data.tileOrigins, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geo.setAttribute('aWind', new THREE.BufferAttribute(data.wind, 1));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.renderOrder = renderOrder;
    return mesh;
  }

  private rebuildChunkThreeMeshes(chunk: ChunkRecord, buffers: ChunkMeshBuffers): void {
    this.disposeChunkMeshes(chunk);

    chunk.opaqueMesh = this.buildLayerMesh(buffers.opaque, this.opaqueMat, this.shadowsEnabled, this.shadowsEnabled, 0);
    if (chunk.opaqueMesh) chunk.group.add(chunk.opaqueMesh);

    chunk.cutoutMesh = this.buildLayerMesh(buffers.cutout, this.cutoutMat, false, this.shadowsEnabled, 1);
    if (chunk.cutoutMesh) chunk.group.add(chunk.cutoutMesh);

    chunk.lavaMesh = this.buildLayerMesh(buffers.lava, this.lavaMat, false, false, 1);
    if (chunk.lavaMesh) chunk.group.add(chunk.lavaMesh);

    chunk.transparentMesh = this.buildLayerMesh(buffers.transparent, this.transparentMat, false, false, 2);
    if (chunk.transparentMesh) chunk.group.add(chunk.transparentMesh);

    chunk.waterMesh = this.buildLayerMesh(buffers.water, this.waterMat, false, false, 3);
    if (chunk.waterMesh) chunk.group.add(chunk.waterMesh);
  }

  private disposeChunkMeshes(chunk: ChunkRecord): void {
    const meshes: Array<keyof Pick<ChunkRecord, 'opaqueMesh' | 'cutoutMesh' | 'transparentMesh' | 'waterMesh' | 'lavaMesh'>> = [
      'opaqueMesh',
      'cutoutMesh',
      'transparentMesh',
      'waterMesh',
      'lavaMesh',
    ];
    for (const field of meshes) {
      const m = chunk[field];
      if (m) {
        chunk.group.remove(m);
        m.geometry.dispose();
        chunk[field] = null;
      }
    }
  }

  /** Finds nearby Monster Spawner blocks within radius for mob spawning. */
  public findNearbySpawners(px: number, py: number, pz: number, radius = 16): Array<[number, number, number]> {
    const out: Array<[number, number, number]> = [];
    const pcx = floorDiv(Math.floor(px), CHUNK_SIZE);
    const pcz = floorDiv(Math.floor(pz), CHUNK_SIZE);
    const rSq = radius * radius;
    const minY = Math.max(2, Math.floor(py - radius));
    const maxY = Math.min(CHUNK_HEIGHT - 2, Math.floor(py + radius));

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.chunks.get(chunkKey(pcx + dx, pcz + dz));
        if (!chunk) continue;
        const wx0 = chunk.cx * CHUNK_SIZE;
        const wz0 = chunk.cz * CHUNK_SIZE;
        for (let y = minY; y <= maxY; y++) {
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            for (let lx = 0; lx < CHUNK_SIZE; lx++) {
              if (chunk.blocks[chunkIndex(lx, y, lz)] === BlockId.MONSTER_SPAWNER) {
                const wx = wx0 + lx;
                const wz = wz0 + lz;
                const dSq = (wx - px) ** 2 + (y - py) ** 2 + (wz - pz) ** 2;
                if (dSq <= rSq) out.push([wx, y, wz]);
              }
            }
          }
        }
      }
    }
    return out;
  }

  public getMinimapColor(wx: number, wz: number): string {
    const cx = floorDiv(wx, CHUNK_SIZE);
    const cz = floorDiv(wz, CHUNK_SIZE);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return '#1d222b';
    const lx = mod(wx, CHUNK_SIZE);
    const lz = mod(wz, CHUNK_SIZE);
    for (let y = CHUNK_HEIGHT - 1; y >= 1; y--) {
      const bid = chunk.blocks[chunkIndex(lx, y, lz)];
      if (bid !== BlockId.AIR) return getBlockDef(bid).mapColor;
    }
    return '#1d222b';
  }

  public dispose(): void {
    this.clearAllChunks();
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers.length = 0;
    this.opaqueMat.dispose();
    this.cutoutMat.dispose();
    this.transparentMat.dispose();
    this.waterMat.dispose();
    this.lavaMat.dispose();
    this.tntGeo.dispose();
    this.tntMat.dispose();
  }
}
