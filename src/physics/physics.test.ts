import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId } from '../world/blocks';
import { raycastVoxel } from './raycast';
import { PlayerBody, stepPlayerPhysics } from './playerPhysics';

test('DDA raycaster hits target voxel and computes exact placement face normal', () => {
  const getBlock = (x: number, y: number, z: number) => {
    if (x === 0 && y === 10 && z === -3) return BlockId.STONE;
    return BlockId.AIR;
  };

  const hit = raycastVoxel(0.5, 10.5, 0.5, 0, 0, -1, 5.0, getBlock);
  assert.ok(hit !== null);
  assert.equal(hit.x, 0);
  assert.equal(hit.y, 10);
  assert.equal(hit.z, -3);
  assert.equal(hit.placeX, 0);
  assert.equal(hit.placeY, 10);
  assert.equal(hit.placeZ, -2);
  assert.equal(hit.nz, 1);

  // Out of reach returns null
  const miss = raycastVoxel(0.5, 10.5, 5.5, 0, 0, -1, 5.0, getBlock);
  assert.equal(miss, null);
});

test('player physics enforces ground collision, jumping, sneak ledge safety, and fall damage', () => {
  // Flat platform at y=10 from x=-2..2, z=-2..2
  const getBlock = (x: number, y: number, z: number) => {
    if (y === 10 && x >= -2 && x <= 2 && z >= -2 && z <= 2) return BlockId.GRASS;
    return BlockId.AIR;
  };

  const body: PlayerBody = {
    x: 0.5,
    y: 11.0,
    z: 0.5,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    onGround: true,
    inWater: false,
    inLava: false,
    eyeInWater: false,
    onLadder: false,
    flying: false,
    sprinting: false,
    sneaking: false,
    coyoteTimer: 0.1,
    jumpBufferTimer: 0,
    highestYInAir: 11.0,
  };

  // Jump takes off cleanly
  stepPlayerPhysics(
    body,
    { forward: 0, strafe: 0, jumpHeld: true, jumpJustPressed: true, sneakHeld: false, sprintHeld: false },
    0.04,
    getBlock,
  );
  assert.ok(body.y > 11.1, 'player should rise when jumping');
  assert.equal(body.onGround, false);

  // High fall incurs fall damage on landing
  body.y = 20.0;
  body.highestYInAir = 20.0;
  body.vy = -12;
  body.onGround = false;
  let totalFallDamage = 0;
  for (let i = 0; i < 40; i++) {
    const res = stepPlayerPhysics(
      body,
      { forward: 0, strafe: 0, jumpHeld: false, jumpJustPressed: false, sneakHeld: false, sprintHeld: false },
      0.04,
      getBlock,
    );
    totalFallDamage += res.fallDamage;
    if (res.landed) break;
  }
  assert.equal(body.onGround, true);
  assert.ok(totalFallDamage >= 5, `expected fall damage >= 5, got ${totalFallDamage}`);

  // Sneaking stops player from walking off the edge at z = -2
  body.x = 0.5;
  body.y = 11.0;
  body.z = -1.5;
  body.vx = 0;
  body.vz = 0;
  body.onGround = true;
  for (let i = 0; i < 50; i++) {
    stepPlayerPhysics(
      body,
      { forward: 1, strafe: 0, jumpHeld: false, jumpJustPressed: false, sneakHeld: true, sprintHeld: false },
      0.04,
      getBlock,
    );
  }
  assert.ok(body.z >= -2.35 && body.y >= 10.9, `sneak should prevent falling off ledge, z=${body.z}, y=${body.y}`);
});
