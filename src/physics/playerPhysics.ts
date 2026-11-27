import { BlockId, getBlockDef } from '../world/blocks';
import { BlockGetter } from './raycast';

export const PLAYER_HALF_WIDTH = 0.3;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_SNEAK_EYE_HEIGHT = 1.42;

export interface PlayerBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
  inWater: boolean;
  inLava: boolean;
  eyeInWater: boolean;
  onLadder: boolean;
  flying: boolean;
  sprinting: boolean;
  sneaking: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  highestYInAir: number;
}

export interface MoveInput {
  forward: number; // -1..1
  strafe: number; // -1..1
  jumpHeld: boolean;
  jumpJustPressed: boolean;
  sneakHeld: boolean;
  sprintHeld: boolean;
  autoJump?: boolean;
}

export interface PhysicsStepResult {
  fallDamage: number;
  landed: boolean;
  steppedDistance: number;
  enteredWater: boolean;
  groundBlockId: number;
  inFire: boolean;
  touchingCactus: boolean;
}

export function isSolidAt(x: number, y: number, z: number, getBlock: BlockGetter): boolean {
  const bid = getBlock(x, y, z);
  if (bid === BlockId.AIR) return false;
  return getBlockDef(bid).solid;
}

export function aabbIntersectsSolid(
  cx: number,
  minY: number,
  cz: number,
  halfW: number,
  height: number,
  getBlock: BlockGetter,
): boolean {
  const minX = Math.floor(cx - halfW);
  const maxX = Math.floor(cx + halfW);
  const y0 = Math.floor(minY);
  const y1 = Math.floor(minY + height - 0.001);
  const minZ = Math.floor(cz - halfW);
  const maxZ = Math.floor(cz + halfW);

  for (let y = y0; y <= y1; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const bid = getBlock(x, y, z);
        if (bid === BlockId.AIR) continue;
        const def = getBlockDef(bid);
        if (!def.solid) continue;
        // Half-height slabs only block bottom 0.52m
        if (def.shape === 'slab') {
          if (minY < y + 0.52) return true;
          continue;
        }
        return true;
      }
    }
  }
  return false;
}

function isStepUpObstacle(
  cx: number,
  minY: number,
  cz: number,
  halfW: number,
  getBlock: BlockGetter,
): boolean {
  const minX = Math.floor(cx - halfW);
  const maxX = Math.floor(cx + halfW);
  const y = Math.floor(minY);
  const minZ = Math.floor(cz - halfW);
  const maxZ = Math.floor(cz + halfW);

  let foundStepShape = false;
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const bid = getBlock(x, y, z);
      if (bid === BlockId.AIR) continue;
      const def = getBlockDef(bid);
      if (!def.solid) continue;
      if (def.shape === 'slab' || def.shape === 'stairs') {
        foundStepShape = true;
      } else {
        return false; // full block blocks step-up unless autoJump
      }
    }
  }
  return foundStepShape;
}

export function blockIntersectsPlayer(
  bx: number,
  by: number,
  bz: number,
  body: PlayerBody,
): boolean {
  const pMinX = body.x - PLAYER_HALF_WIDTH;
  const pMaxX = body.x + PLAYER_HALF_WIDTH;
  const pMinY = body.y;
  const pMaxY = body.y + PLAYER_HEIGHT;
  const pMinZ = body.z - PLAYER_HALF_WIDTH;
  const pMaxZ = body.z + PLAYER_HALF_WIDTH;

  return (
    bx + 1 > pMinX &&
    bx < pMaxX &&
    by + 1 > pMinY &&
    by < pMaxY &&
    bz + 1 > pMinZ &&
    bz < pMaxZ
  );
}

/**
 * Steps player AABB physics with authentic 1.25-block jump, gravity, coyote time,
 * slab/stairs step-up (and optional auto-jump), swimming, ladder climbing,
 * edge-safe sneaking, Creative flight, hazard detection, and fall damage.
 */
export function stepPlayerPhysics(
  body: PlayerBody,
  input: MoveInput,
  dt: number,
  getBlock: BlockGetter,
): PhysicsStepResult {
  const prevInWater = body.inWater;
  const prevOnGround = body.onGround;
  const startX = body.x;
  const startZ = body.z;

  const fx = Math.floor(body.x);
  const fz = Math.floor(body.z);
  const feetBlock = getBlock(fx, Math.floor(body.y + 0.15), fz);
  const waistBlock = getBlock(fx, Math.floor(body.y + 0.9), fz);
  const eyeY = body.y + (body.sneaking ? PLAYER_SNEAK_EYE_HEIGHT : PLAYER_EYE_HEIGHT);
  const eyeBlock = getBlock(fx, Math.floor(eyeY), fz);

  body.inWater = feetBlock === BlockId.WATER || waistBlock === BlockId.WATER;
  body.inLava = feetBlock === BlockId.LAVA || waistBlock === BlockId.LAVA;
  body.eyeInWater = eyeBlock === BlockId.WATER;
  body.onLadder =
    getBlockDef(feetBlock).climbable === true ||
    getBlockDef(waistBlock).climbable === true;

  const inFire = feetBlock === BlockId.FIRE || waistBlock === BlockId.FIRE;

  // Coyote time & jump buffer
  if (body.onGround) {
    body.coyoteTimer = 0.08;
  } else {
    body.coyoteTimer = Math.max(0, body.coyoteTimer - dt);
  }
  if (input.jumpJustPressed) {
    body.jumpBufferTimer = 0.12;
  } else {
    body.jumpBufferTimer = Math.max(0, body.jumpBufferTimer - dt);
  }

  // Movement direction from yaw (Three.js: yaw=0 looks along -Z)
  const sinYaw = Math.sin(body.yaw);
  const cosYaw = Math.cos(body.yaw);
  let wishX = -sinYaw * input.forward + cosYaw * input.strafe;
  let wishZ = -cosYaw * input.forward - sinYaw * input.strafe;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  body.sneaking = input.sneakHeld && !body.flying;
  body.sprinting = input.sprintHeld && input.forward > 0.1 && !body.sneaking && !body.inWater;

  let moveSpeed = 4.35;
  if (body.flying) {
    moveSpeed = input.sprintHeld ? 14.5 : 9.8;
  } else if (body.sneaking) {
    moveSpeed = 1.65;
  } else if (body.sprinting) {
    moveSpeed = 5.75;
  } else if (body.inWater || body.inLava) {
    moveSpeed = 2.4;
  }

  const accel = body.flying ? 14 : body.onGround ? 18 : 6.0;
  const blend = 1 - Math.exp(-accel * dt);
  body.vx += (wishX * moveSpeed - body.vx) * blend;
  body.vz += (wishZ * moveSpeed - body.vz) * blend;

  // Vertical motion (1.25-block jump: vy = 8.45 with g = 28.0 -> h = 1.275 blocks)
  if (body.flying) {
    let targetVy = 0;
    if (input.jumpHeld) targetVy += 7.8;
    if (input.sneakHeld) targetVy -= 7.8;
    body.vy += (targetVy - body.vy) * (1 - Math.exp(-14 * dt));
    body.highestYInAir = body.y;
  } else if (body.onLadder) {
    if (input.jumpHeld || input.forward > 0.2) {
      body.vy = 3.8;
    } else if (input.sneakHeld) {
      body.vy = 0;
    } else {
      body.vy = -2.2;
    }
    body.highestYInAir = body.y;
  } else if (body.inWater || body.inLava) {
    const gravity = body.inLava ? -6.0 : -8.5;
    body.vy += gravity * dt;
    if (input.jumpHeld) {
      body.vy = Math.min(4.2, body.vy + 18 * dt);
    }
    body.vy = Math.max(-3.2, Math.min(4.2, body.vy));
    body.highestYInAir = body.y;
  } else {
    body.vy -= 28.0 * dt;
    if (body.vy < -44) body.vy = -44;

    if (body.jumpBufferTimer > 0 && body.coyoteTimer > 0) {
      body.vy = 8.45;
      body.onGround = false;
      body.coyoteTimer = 0;
      body.jumpBufferTimer = 0;
    } else if (input.jumpHeld && body.onGround) {
      body.vy = 8.45;
      body.onGround = false;
      body.coyoteTimer = 0;
    }
  }

  // Track peak height in air for fall damage
  if (!body.onGround && !body.flying && !body.inWater && !body.onLadder) {
    if (body.y > body.highestYInAir) {
      body.highestYInAir = body.y;
    }
  }

  const moveAxisX = (dx: number) => {
    const nextX = body.x + dx;
    if (body.sneaking && body.onGround) {
      const supported = aabbIntersectsSolid(nextX, body.y - 0.25, body.z, PLAYER_HALF_WIDTH, 0.2, getBlock);
      if (!supported) {
        body.vx = 0;
        return;
      }
    }
    if (!aabbIntersectsSolid(nextX, body.y + 0.01, body.z, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)) {
      body.x = nextX;
    } else if (body.onGround && !body.sneaking) {
      if (
        isStepUpObstacle(nextX, body.y + 0.05, body.z, PLAYER_HALF_WIDTH, getBlock) &&
        !aabbIntersectsSolid(nextX, body.y + 0.56, body.z, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)
      ) {
        body.x = nextX;
        body.y += 0.52;
      } else if (
        input.autoJump &&
        !aabbIntersectsSolid(nextX, body.y + 1.05, body.z, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)
      ) {
        body.vy = 8.45;
        body.onGround = false;
      } else {
        body.vx = 0;
      }
    } else {
      body.vx = 0;
    }
  };

  const moveAxisZ = (dz: number) => {
    const nextZ = body.z + dz;
    if (body.sneaking && body.onGround) {
      const supported = aabbIntersectsSolid(body.x, body.y - 0.25, nextZ, PLAYER_HALF_WIDTH, 0.2, getBlock);
      if (!supported) {
        body.vz = 0;
        return;
      }
    }
    if (!aabbIntersectsSolid(body.x, body.y + 0.01, nextZ, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)) {
      body.z = nextZ;
    } else if (body.onGround && !body.sneaking) {
      if (
        isStepUpObstacle(body.x, body.y + 0.05, nextZ, PLAYER_HALF_WIDTH, getBlock) &&
        !aabbIntersectsSolid(body.x, body.y + 0.56, nextZ, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)
      ) {
        body.z = nextZ;
        body.y += 0.52;
      } else if (
        input.autoJump &&
        !aabbIntersectsSolid(body.x, body.y + 1.05, nextZ, PLAYER_HALF_WIDTH, PLAYER_HEIGHT - 0.02, getBlock)
      ) {
        body.vy = 8.45;
        body.onGround = false;
      } else {
        body.vz = 0;
      }
    } else {
      body.vz = 0;
    }
  };

  moveAxisX(body.vx * dt);
  moveAxisZ(body.vz * dt);

  // Move Y
  const nextY = body.y + body.vy * dt;
  let landed = false;
  let fallDamage = 0;

  if (body.vy < 0) {
    if (aabbIntersectsSolid(body.x, nextY, body.z, PLAYER_HALF_WIDTH, PLAYER_HEIGHT, getBlock)) {
      // Snap cleanly to top of slab (y+0.5) or full block (y+1)
      const belowBlock = getBlock(Math.floor(body.x), Math.floor(nextY), Math.floor(body.z));
      const snapTop = getBlockDef(belowBlock).shape === 'slab' ? Math.floor(nextY) + 0.52 : Math.floor(nextY) + 1;
      body.y = snapTop;
      if (!prevOnGround && !body.flying && !body.inWater && !body.onLadder) {
        landed = true;
        const fallDist = body.highestYInAir - body.y;
        // Authentic Minecraft fall damage: above 3 blocks, 1 HP per block fallen (0.5 heart)
        if (fallDist > 3.2) {
          fallDamage = Math.floor(fallDist - 3.0);
        }
      }
      body.vy = 0;
      body.onGround = true;
      body.highestYInAir = body.y;
    } else {
      body.y = nextY;
      body.onGround = false;
    }
  } else if (body.vy > 0) {
    if (aabbIntersectsSolid(body.x, nextY, body.z, PLAYER_HALF_WIDTH, PLAYER_HEIGHT, getBlock)) {
      body.y = Math.floor(nextY + PLAYER_HEIGHT) - PLAYER_HEIGHT - 0.002;
      body.vy = 0;
    } else {
      body.y = nextY;
      body.onGround = false;
    }
  } else {
    body.onGround = aabbIntersectsSolid(body.x, body.y - 0.06, body.z, PLAYER_HALF_WIDTH, 0.1, getBlock);
  }

  // Clamp world bottom
  if (body.y < 1) {
    body.y = 1;
    body.vy = 0;
    body.onGround = true;
  }

  // Check cactus proximity
  let touchingCactus = false;
  const cx0 = Math.floor(body.x - PLAYER_HALF_WIDTH - 0.05);
  const cx1 = Math.floor(body.x + PLAYER_HALF_WIDTH + 0.05);
  const cz0 = Math.floor(body.z - PLAYER_HALF_WIDTH - 0.05);
  const cz1 = Math.floor(body.z + PLAYER_HALF_WIDTH + 0.05);
  const cy = Math.floor(body.y + 0.5);
  for (let cz = cz0; cz <= cz1 && !touchingCactus; cz++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      if (getBlock(cx, cy, cz) === BlockId.CACTUS) {
        touchingCactus = true;
        break;
      }
    }
  }

  const groundBlockId = getBlock(Math.floor(body.x), Math.floor(body.y - 0.15), Math.floor(body.z));
  const steppedDistance = body.onGround ? Math.hypot(body.x - startX, body.z - startZ) : 0;

  return {
    fallDamage,
    landed,
    steppedDistance,
    enteredWater: !prevInWater && body.inWater,
    groundBlockId,
    inFire,
    touchingCactus,
  };
}
