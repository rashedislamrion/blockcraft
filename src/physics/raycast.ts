import { BlockId, getBlockDef } from '../world/blocks';

export interface RaycastHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  placeX: number;
  placeY: number;
  placeZ: number;
  blockId: number;
  distance: number;
}

export type BlockGetter = (x: number, y: number, z: number) => number;

/**
 * Exact 3D DDA (Amanatides & Woo) voxel traversal algorithm.
 * Returns the first non-air, non-liquid block hit within maxDistance.
 */
export function raycastVoxel(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
  getBlock: BlockGetter,
): RaycastHit | null {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return null;
  const rx = dx / len;
  const ry = dy / len;
  const rz = dz / len;

  let x = Math.floor(ox);
  let y = Math.floor(oy);
  let z = Math.floor(oz);

  const stepX = rx > 0 ? 1 : rx < 0 ? -1 : 0;
  const stepY = ry > 0 ? 1 : ry < 0 ? -1 : 0;
  const stepZ = rz > 0 ? 1 : rz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(1 / rx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / ry) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / rz) : Infinity;

  let tMaxX = stepX > 0 ? (x + 1 - ox) * tDeltaX : stepX < 0 ? (ox - x) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (y + 1 - oy) * tDeltaY : stepY < 0 ? (oy - y) * tDeltaY : Infinity;
  let tMaxZ = stepZ > 0 ? (z + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - z) * tDeltaZ : Infinity;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;

  // Check up to 48 voxel steps (more than enough for reach=5..8)
  for (let i = 0; i < 64 && t <= maxDistance; i++) {
    const bid = getBlock(x, y, z);
    if (bid !== BlockId.AIR) {
      const def = getBlockDef(bid);
      if (!def.liquid) {
        return {
          x,
          y,
          z,
          nx,
          ny,
          nz,
          placeX: x + nx,
          placeY: y + ny,
          placeZ: z + nz,
          blockId: bid,
          distance: t,
        };
      }
    }

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        x += stepX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        z += stepZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    } else {
      if (tMaxY < tMaxZ) {
        t = tMaxY;
        tMaxY += tDeltaY;
        y += stepY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        z += stepZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    }
  }

  return null;
}
