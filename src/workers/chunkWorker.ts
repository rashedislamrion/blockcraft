import { computeChunkLight, NeighborLightStrips } from '../world/lighting';
import { buildChunkMesh, ChunkMeshBuffers, MeshOptions, NeighborChunks } from '../world/mesher';
import { StructureChestSpawn, TerrainGenerator } from '../world/terrainGen';

export interface GenerateChunkRequest {
  type: 'generate';
  requestId: number;
  seed: number;
  cx: number;
  cz: number;
  diffs?: number[];
  metaDiffs?: number[];
  options: MeshOptions;
}

export interface RemeshChunkRequest {
  type: 'remesh';
  requestId: number;
  seed: number;
  cx: number;
  cz: number;
  blocks: Uint8Array;
  meta: Uint8Array;
  neighbors: NeighborChunks;
  options: MeshOptions;
}

export type ChunkWorkerRequest = GenerateChunkRequest | RemeshChunkRequest;

export interface ChunkWorkerResponse {
  type: 'chunk_ready' | 'mesh_ready';
  requestId: number;
  cx: number;
  cz: number;
  blocks?: Uint8Array;
  meta?: Uint8Array;
  chestSpawns?: StructureChestSpawn[];
  light: Uint8Array;
  mesh: ChunkMeshBuffers;
}

let cachedSeed: number | null = null;
let generator: TerrainGenerator | null = null;

function getGenerator(seed: number): TerrainGenerator {
  if (generator && cachedSeed === seed) return generator;
  cachedSeed = seed;
  generator = new TerrainGenerator(seed);
  return generator;
}

function pushLayerTransfers(list: Transferable[], layer: ChunkMeshBuffers['opaque']): void {
  list.push(
    layer.positions.buffer,
    layer.normals.buffer,
    layer.uvs.buffer,
    layer.tileOrigins.buffer,
    layer.colors.buffer,
    layer.wind.buffer,
    layer.indices.buffer
  );
}

function collectTransferables(
  mesh: ChunkMeshBuffers,
  light: Uint8Array,
  blocks?: Uint8Array,
  meta?: Uint8Array
): Transferable[] {
  const list: Transferable[] = [light.buffer];
  pushLayerTransfers(list, mesh.opaque);
  pushLayerTransfers(list, mesh.cutout);
  pushLayerTransfers(list, mesh.transparent);
  pushLayerTransfers(list, mesh.water);
  pushLayerTransfers(list, mesh.lava);
  if (blocks) list.push(blocks.buffer);
  if (meta) list.push(meta.buffer);
  return list;
}

self.onmessage = (event: MessageEvent<ChunkWorkerRequest>) => {
  const req = event.data;
  const gen = getGenerator(req.seed);

  if (req.type === 'generate') {
    const generated = gen.generateChunkData(req.cx, req.cz);
    const blocks = generated.blocks;
    const meta = generated.meta;

    if (req.diffs && req.diffs.length >= 2) {
      for (let i = 0; i < req.diffs.length; i += 2) {
        const idx = req.diffs[i];
        const bid = req.diffs[i + 1];
        if (idx >= 0 && idx < blocks.length) {
          blocks[idx] = bid;
        }
      }
    }
    if (req.metaDiffs && req.metaDiffs.length >= 2) {
      for (let i = 0; i < req.metaDiffs.length; i += 2) {
        const idx = req.metaDiffs[i];
        const mv = req.metaDiffs[i + 1];
        if (idx >= 0 && idx < meta.length) {
          meta[idx] = mv;
        }
      }
    }

    const biomeTints = gen.sampleChunkTintMap(req.cx, req.cz);
    const light = computeChunkLight(blocks);
    const mesh = buildChunkMesh(blocks, light, {}, { ...req.options, biomeTints }, meta);
    const res: ChunkWorkerResponse = {
      type: 'chunk_ready',
      requestId: req.requestId,
      cx: req.cx,
      cz: req.cz,
      blocks,
      meta,
      chestSpawns: generated.chestSpawns,
      light,
      mesh,
    };
    const transfers = collectTransferables(mesh, light, blocks, meta);
    (self as unknown as Worker).postMessage(res, transfers);
  } else if (req.type === 'remesh') {
    const neighborLight: NeighborLightStrips = {
      px: req.neighbors.pxLight,
      nx: req.neighbors.nxLight,
      pz: req.neighbors.pzLight,
      nz: req.neighbors.nzLight,
    };
    const biomeTints = gen.sampleChunkTintMap(req.cx, req.cz);
    const light = computeChunkLight(req.blocks, neighborLight);
    const mesh = buildChunkMesh(req.blocks, light, req.neighbors, { ...req.options, biomeTints }, req.meta);
    const res: ChunkWorkerResponse = {
      type: 'mesh_ready',
      requestId: req.requestId,
      cx: req.cx,
      cz: req.cz,
      light,
      mesh,
    };
    const transfers = collectTransferables(mesh, light);
    (self as unknown as Worker).postMessage(res, transfers);
  }
};
