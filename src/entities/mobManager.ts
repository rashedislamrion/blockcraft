import * as THREE from 'three';
import { Difficulty, MobType } from '../types/game';
import { aabbIntersectsSolid, isSolidAt } from '../physics/playerPhysics';
import { BlockGetter } from '../physics/raycast';
import { BlockId, getBlockDef, ItemId } from '../world/blocks';
import { createMobModel, disposeActor, RiggedActor } from './mobModels';

export interface MobEntity {
  id: number;
  type: MobType;
  hostile: boolean;
  baby: boolean;
  hasHelmet: boolean;
  sheared: boolean;
  woolRegrowTimer: number;
  eggTimer: number;
  loveTimer: number;
  breedCooldown: number;
  provoked: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  halfW: number;
  height: number;
  walkPhase: number;
  wanderTimer: number;
  wanderYaw: number;
  attackCooldown: number;
  soundTimer: number;
  hitFlashTimer: number;
  burnTimer: number;
  fuseTimer: number; // Creeper 1.5s swelling windup telegraph
  deadTimer: number; // KO topple animation before removal
  fleeTimer: number;
  actor: RiggedActor;
}

interface ArrowProjectile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fromPlayer: boolean;
  age: number;
}

export interface MobCallbacks {
  getBlock: BlockGetter;
  getEffectiveLight?: (x: number, y: number, z: number) => number;
  findNearbySpawners?: (px: number, py: number, pz: number, radius: number) => Array<{ x: number; y: number; z: number }>;
  onPlayerDamaged: (amount: number, knockX: number, knockZ: number, reason: string) => void;
  onMobDrop: (x: number, y: number, z: number, itemId: number, count: number) => void;
  onExplosion: (x: number, y: number, z: number, radius: number) => void;
  onMobSound: (type: MobType) => void;
  onHitParticles: (x: number, y: number, z: number, colorHex: number) => void;
  onXpGain: (amount: number) => void;
}

const MOB_STATS: Record<
  MobType,
  { hostile: boolean; hp: number; speed: number; halfW: number; height: number; damage: number }
> = {
  pig: { hostile: false, hp: 10, speed: 2.1, halfW: 0.4, height: 0.9, damage: 0 },
  cow: { hostile: false, hp: 12, speed: 2.0, halfW: 0.45, height: 1.3, damage: 0 },
  sheep: { hostile: false, hp: 10, speed: 2.1, halfW: 0.4, height: 1.15, damage: 0 },
  chicken: { hostile: false, hp: 6, speed: 2.3, halfW: 0.25, height: 0.75, damage: 0 },
  zombie: { hostile: true, hp: 20, speed: 2.75, halfW: 0.32, height: 1.85, damage: 3 },
  skeleton: { hostile: true, hp: 18, speed: 2.65, halfW: 0.3, height: 1.85, damage: 3 },
  spider: { hostile: true, hp: 16, speed: 3.45, halfW: 0.55, height: 0.85, damage: 2.5 },
  creeper: { hostile: true, hp: 18, speed: 2.6, halfW: 0.32, height: 1.7, damage: 0 },
};

const PASSIVE_TYPES: MobType[] = ['pig', 'cow', 'sheep', 'chicken'];
const HOSTILE_TYPES: MobType[] = ['zombie', 'skeleton', 'spider', 'creeper'];

const PASSABLE_SPAWN_BLOCKS = new Set<number>([
  BlockId.AIR,
  BlockId.TALL_GRASS,
  BlockId.FLOWER_RED,
  BlockId.FLOWER_YELLOW,
  BlockId.SNOW_LAYER,
  BlockId.MUSHROOM_RED,
  BlockId.MUSHROOM_BROWN,
]);

/**
 * Pure spawn-column validator (exported for unit tests):
 * - Scans past non-solid foliage (tall grass, flowers, snow layer) AND canopy leaves.
 * - Passive mobs require Grass/Dirt/Snow surface with effective light >= 9.
 * - Hostile mobs require any solid non-liquid/non-leaf surface with effective light <= 7 (and difficulty != peaceful).
 */
export function findValidSpawnY(
  getBlock: BlockGetter,
  getEffectiveLight: (x: number, y: number, z: number) => number,
  sx: number,
  centerY: number,
  sz: number,
  wantHostile: boolean,
  difficulty: Difficulty = 'normal',
): number {
  if (wantHostile && difficulty === 'peaceful') return -1;

  const yMax = Math.min(118, Math.floor(centerY + 24));
  const yMin = Math.max(6, Math.floor(centerY - 24));

  for (let y = yMax; y >= yMin; y--) {
    const b = getBlock(sx, y, sz);
    if (
      b === BlockId.AIR ||
      b === BlockId.WATER ||
      b === BlockId.LAVA ||
      b === BlockId.OAK_LEAVES ||
      b === BlockId.BIRCH_LEAVES ||
      b === BlockId.SPRUCE_LEAVES ||
      PASSABLE_SPAWN_BLOCKS.has(b)
    ) {
      continue;
    }

    const def = getBlockDef(b);
    if (!def.solid) continue;

    const above1 = getBlock(sx, y + 1, sz);
    const above2 = getBlock(sx, y + 2, sz);
    if (!PASSABLE_SPAWN_BLOCKS.has(above1) || !PASSABLE_SPAWN_BLOCKS.has(above2)) {
      continue;
    }

    const light = getEffectiveLight(sx, y + 1, sz);
    if (wantHostile) {
      if (light <= 7) return y + 1;
    } else {
      if ((b === BlockId.GRASS || b === BlockId.SNOW) && light >= 9) {
        return y + 1;
      }
      // Hit non-grass surface top; stop descending for passive mobs
      return -1;
    }
  }
  return -1;
}

export function getDifficultyDamageScale(difficulty: Difficulty): number {
  switch (difficulty) {
    case 'peaceful':
      return 0;
    case 'easy':
      return 0.65;
    case 'hard':
      return 1.5;
    default:
      return 1.0;
  }
}

export class MobManager {
  public readonly mobs: MobEntity[] = [];
  private readonly arrows: ArrowProjectile[] = [];
  private readonly scene: THREE.Scene;
  private readonly cb: MobCallbacks;
  private nextId = 1;
  private spawnTimer = 1.0;
  private spawnerTimer = 3.5;
  private maxPassiveMobs = 10;
  private maxHostileMobs = 10;
  private simDistance = 48;
  private tickCounter = 0;

  private readonly arrowGeo = new THREE.BoxGeometry(0.08, 0.08, 0.7);
  private readonly arrowMat = new THREE.MeshStandardMaterial({ color: 0x9c7849, roughness: 0.7 });

  constructor(scene: THREE.Scene, cb: MobCallbacks) {
    this.scene = scene;
    this.cb = cb;
  }

  public setPerformanceBudget(maxPassive: number, maxHostile: number, simDistance: number): void {
    this.maxPassiveMobs = Math.max(4, maxPassive);
    this.maxHostileMobs = Math.max(4, maxHostile);
    this.simDistance = Math.max(28, simDistance);
  }

  public spawnMob(
    type: MobType,
    x: number,
    y: number,
    z: number,
    opts?: { baby?: boolean; helmet?: boolean },
  ): MobEntity {
    const stats = MOB_STATS[type];
    const baby = Boolean(opts?.baby);
    const hasHelmet =
      opts?.helmet ?? ((type === 'zombie' || type === 'skeleton') && Math.random() < 0.14);
    const actor = createMobModel(type, { baby, helmet: hasHelmet });
    actor.root.position.set(x, y, z);
    this.scene.add(actor.root);

    const mob: MobEntity = {
      id: this.nextId++,
      type,
      hostile: stats.hostile,
      baby,
      hasHelmet,
      sheared: false,
      woolRegrowTimer: 0,
      eggTimer: 90 + Math.random() * 120,
      loveTimer: 0,
      breedCooldown: 0,
      provoked: false,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.random() * Math.PI * 2,
      hp: baby ? Math.ceil(stats.hp * 0.6) : stats.hp,
      maxHp: baby ? Math.ceil(stats.hp * 0.6) : stats.hp,
      halfW: baby ? stats.halfW * 0.65 : stats.halfW,
      height: baby ? stats.height * 0.6 : stats.height,
      walkPhase: 0,
      wanderTimer: 1 + Math.random() * 4,
      wanderYaw: Math.random() * Math.PI * 2,
      attackCooldown: 0.5,
      soundTimer: 4 + Math.random() * 10,
      hitFlashTimer: 0,
      burnTimer: 0,
      fuseTimer: 0,
      deadTimer: 0,
      fleeTimer: 0,
      actor,
    };
    this.mobs.push(mob);
    return mob;
  }

  /**
   * Seeds an initial living wildlife population around the player on world start
   * so meadows/forests are immediately alive instead of waiting on timer ticks.
   */
  public seedInitialPassiveMobs(px: number, py: number, pz: number, targetCount = 6): number {
    let spawned = 0;
    const getLight = this.cb.getEffectiveLight ?? (() => 15);
    for (let attempt = 0; attempt < 48 && spawned < targetCount; attempt++) {
      const angle = (attempt / 48) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 8 + Math.random() * 20;
      const sx = Math.floor(px + Math.cos(angle) * dist);
      const sz = Math.floor(pz + Math.sin(angle) * dist);
      const y = findValidSpawnY(this.cb.getBlock, getLight, sx, py, sz, false, 'normal');
      if (y > 0) {
        const type = PASSIVE_TYPES[(spawned + Math.floor(Math.random() * PASSIVE_TYPES.length)) % PASSIVE_TYPES.length];
        this.spawnMob(type, sx + 0.5, y, sz + 0.5);
        spawned++;
      }
    }
    return spawned;
  }

  public shootArrow(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    speed: number,
    fromPlayer: boolean,
  ): void {
    const len = Math.hypot(dx, dy, dz) || 1;
    const mesh = new THREE.Mesh(this.arrowGeo, this.arrowMat);
    mesh.position.set(x, y, z);
    mesh.lookAt(x + dx, y + dy, z + dz);
    this.scene.add(mesh);
    this.arrows.push({
      mesh,
      x,
      y,
      z,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      vz: (dz / len) * speed,
      fromPlayer,
      age: 0,
    });
  }

  private findTargetedMob(
    eyeX: number,
    eyeY: number,
    eyeZ: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    reach: number,
  ): MobEntity | null {
    let bestMob: MobEntity | null = null;
    let bestDist = reach;

    for (const mob of this.mobs) {
      if (mob.deadTimer > 0) continue;
      const cx = mob.x;
      const cy = mob.y + mob.height * 0.55;
      const cz = mob.z;
      const tx = cx - eyeX;
      const ty = cy - eyeY;
      const tz = cz - eyeZ;
      const proj = tx * dirX + ty * dirY + tz * dirZ;
      if (proj < 0.2 || proj > bestDist) continue;
      const px = tx - dirX * proj;
      const py = ty - dirY * proj;
      const pz = tz - dirZ * proj;
      const hitRadius = Math.max(mob.halfW + 0.35, mob.height * 0.45);
      if (px * px + py * py + pz * pz <= hitRadius * hitRadius) {
        bestDist = proj;
        bestMob = mob;
      }
    }
    return bestMob;
  }

  public tryPlayerAttack(
    eyeX: number,
    eyeY: number,
    eyeZ: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    damage: number,
    reach = 3.8,
    knockbackBoost = 1.0,
  ): boolean {
    const bestMob = this.findTargetedMob(eyeX, eyeY, eyeZ, dirX, dirY, dirZ, reach);
    if (!bestMob) return false;
    this.damageMob(bestMob, damage, dirX, dirZ, knockbackBoost);
    return true;
  }

  /**
   * Right-click interaction with mobs:
   * - Shears on unsheared sheep -> drops 1-3 white wool, hides fleece coat.
   * - Empty bucket on cow -> returns 'milk'.
   * - Breeding food (wheat for cow/sheep, carrot for pig, wheat seeds for chicken) -> love state & baby mob!
   */
  public tryPlayerInteract(
    eyeX: number,
    eyeY: number,
    eyeZ: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    heldItemId: number,
  ): { handled: boolean; action?: 'shear' | 'milk' | 'breed' } {
    const mob = this.findTargetedMob(eyeX, eyeY, eyeZ, dirX, dirY, dirZ, 4.0);
    if (!mob || mob.hostile) return { handled: false };

    // Shearing sheep
    if (heldItemId === ItemId.SHEARS && mob.type === 'sheep' && !mob.sheared && !mob.baby) {
      mob.sheared = true;
      mob.woolRegrowTimer = 45 + Math.random() * 35;
      if (mob.actor.woolMeshes) {
        for (const m of mob.actor.woolMeshes) m.visible = false;
      }
      const woolCount = 1 + Math.floor(Math.random() * 3);
      this.cb.onMobDrop(mob.x, mob.y + 0.8, mob.z, BlockId.WOOL_WHITE, woolCount);
      this.cb.onMobSound('sheep');
      this.cb.onHitParticles(mob.x, mob.y + 0.7, mob.z, 0xf2f2ec);
      return { handled: true, action: 'shear' };
    }

    // Milking cow
    if (heldItemId === ItemId.BUCKET && mob.type === 'cow' && !mob.baby) {
      this.cb.onMobSound('cow');
      return { handled: true, action: 'milk' };
    }

    // Breeding passive animals
    const isFoodMatch =
      ((mob.type === 'cow' || mob.type === 'sheep') && heldItemId === ItemId.WHEAT) ||
      (mob.type === 'pig' && heldItemId === ItemId.CARROT) ||
      (mob.type === 'chicken' && heldItemId === ItemId.WHEAT_SEEDS);

    if (isFoodMatch && !mob.baby && mob.breedCooldown <= 0 && mob.loveTimer <= 0) {
      mob.loveTimer = 25;
      this.cb.onHitParticles(mob.x, mob.y + mob.height, mob.z, 0xff4d7a);
      // Look for another mob of the same species in love nearby
      for (const other of this.mobs) {
        if (other !== mob && other.type === mob.type && !other.baby && other.loveTimer > 0 && other.deadTimer <= 0) {
          const d = Math.hypot(other.x - mob.x, other.z - mob.z);
          if (d < 8) {
            mob.loveTimer = 0;
            other.loveTimer = 0;
            mob.breedCooldown = 60;
            other.breedCooldown = 60;
            const bx = (mob.x + other.x) * 0.5;
            const bz = (mob.z + other.z) * 0.5;
            this.spawnMob(mob.type, bx, Math.max(mob.y, other.y), bz, { baby: true });
            this.cb.onXpGain(4);
            this.cb.onHitParticles(bx, mob.y + 0.8, bz, 0xff5f8a);
            break;
          }
        }
      }
      return { handled: true, action: 'breed' };
    }

    return { handled: false };
  }

  public damageMob(
    mob: MobEntity,
    damage: number,
    knockDirX: number,
    knockDirZ: number,
    knockbackBoost = 1.0,
  ): void {
    if (mob.deadTimer > 0) return;
    mob.hp -= damage;
    mob.hitFlashTimer = 0.22;
    mob.provoked = true;
    const kn = Math.hypot(knockDirX, knockDirZ) || 1;
    mob.vx = (knockDirX / kn) * 6.0 * knockbackBoost;
    mob.vz = (knockDirZ / kn) * 6.0 * knockbackBoost;
    mob.vy = 4.5;
    if (!mob.hostile) {
      mob.fleeTimer = 4.0;
      mob.wanderYaw = Math.atan2(knockDirX, knockDirZ);
    }
    this.cb.onMobSound(mob.type);
    this.cb.onHitParticles(mob.x, mob.y + mob.height * 0.6, mob.z, mob.hostile ? 0xc93b3b : 0xf2d1d1);

    if (mob.hp <= 0) {
      mob.deadTimer = 0.42;
      if (!mob.baby) {
        this.dropLootForMob(mob);
      }
      this.cb.onXpGain(mob.hostile ? 6 : 2);
    }
  }

  private dropLootForMob(mob: MobEntity): void {
    const x = mob.x;
    const y = mob.y + 0.6;
    const z = mob.z;
    switch (mob.type) {
      case 'pig':
        this.cb.onMobDrop(x, y, z, ItemId.RAW_PORK, 1 + Math.floor(Math.random() * 2));
        break;
      case 'cow':
        this.cb.onMobDrop(x, y, z, ItemId.RAW_BEEF, 1 + Math.floor(Math.random() * 2));
        this.cb.onMobDrop(x, y, z, ItemId.LEATHER, 1);
        break;
      case 'sheep':
        if (!mob.sheared) {
          this.cb.onMobDrop(x, y, z, BlockId.WOOL_WHITE, 1);
        }
        break;
      case 'chicken':
        this.cb.onMobDrop(x, y, z, ItemId.RAW_CHICKEN, 1);
        this.cb.onMobDrop(x, y, z, ItemId.FEATHER, 1 + Math.floor(Math.random() * 2));
        break;
      case 'zombie':
        this.cb.onMobDrop(x, y, z, ItemId.ROTTEN_FLESH, 1);
        break;
      case 'skeleton':
        this.cb.onMobDrop(x, y, z, ItemId.BONE, 1 + Math.floor(Math.random() * 2));
        this.cb.onMobDrop(x, y, z, ItemId.ARROW, 1 + Math.floor(Math.random() * 2));
        break;
      case 'spider':
        this.cb.onMobDrop(x, y, z, ItemId.STRING, 1 + Math.floor(Math.random() * 2));
        break;
      case 'creeper':
        this.cb.onMobDrop(x, y, z, ItemId.GUNPOWDER, 1 + Math.floor(Math.random() * 2));
        break;
    }
  }

  public clearHostiles(): void {
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      if (this.mobs[i].hostile) {
        this.removeMobAt(i);
      }
    }
  }

  public update(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    isNight: boolean,
    isCreative: boolean,
    difficulty: Difficulty = 'normal',
  ): void {
    const dmgScale = getDifficultyDamageScale(difficulty);
    if (difficulty === 'peaceful') {
      this.clearHostiles();
    }

    // 1. Spawning loop (passive on grass in daylight, hostiles in light <= 7 anywhere)
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 2.4;
      this.tryNaturalSpawn(playerX, playerY, playerZ, isNight, difficulty);
    }

    // Dungeon spawner activation within 16 blocks of player
    if (difficulty !== 'peaceful' && this.cb.findNearbySpawners) {
      this.spawnerTimer -= dt;
      if (this.spawnerTimer <= 0) {
        this.spawnerTimer = 8.0;
        const spawners = this.cb.findNearbySpawners(playerX, playerY, playerZ, 16);
        let hostileCount = 0;
        for (const m of this.mobs) if (m.hostile) hostileCount++;
        for (const sp of spawners) {
          if (hostileCount >= 12) break;
          const sx = sp.x + Math.floor((Math.random() - 0.5) * 5);
          const sz = sp.z + Math.floor((Math.random() - 0.5) * 5);
          const getLight = this.cb.getEffectiveLight ?? (() => 0);
          if (getLight(sx, sp.y, sz) <= 7 && this.cb.getBlock(sx, sp.y, sz) === BlockId.AIR) {
            const kind: MobType = Math.random() < 0.5 ? 'zombie' : 'skeleton';
            this.spawnMob(kind, sx + 0.5, sp.y, sz + 0.5);
            hostileCount++;
          }
        }
      }
    }

    // 2. Update arrows
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.age += dt;
      a.vy -= 14 * dt;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.z += a.vz * dt;
      a.mesh.position.set(a.x, a.y, a.z);
      a.mesh.lookAt(a.x + a.vx, a.y + a.vy, a.z + a.vz);

      let remove = a.age > 5.0 || isSolidAt(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z), this.cb.getBlock);

      if (!remove && !a.fromPlayer && !isCreative && dmgScale > 0) {
        const dx = a.x - playerX;
        const dy = a.y - (playerY + 1.0);
        const dz = a.z - playerZ;
        if (dx * dx + dz * dz < 0.45 && Math.abs(dy) < 0.95) {
          this.cb.onPlayerDamaged(Math.max(1, Math.round(3 * dmgScale)), a.vx, a.vz, 'Shot by Skeleton');
          remove = true;
        }
      } else if (!remove && a.fromPlayer) {
        for (const m of this.mobs) {
          if (m.deadTimer > 0) continue;
          const dx = a.x - m.x;
          const dy = a.y - (m.y + m.height * 0.5);
          const dz = a.z - m.z;
          if (dx * dx + dz * dz < (m.halfW + 0.35) ** 2 && Math.abs(dy) < m.height * 0.6) {
            this.damageMob(m, 6, a.vx, a.vz);
            remove = true;
            break;
          }
        }
      }

      if (remove) {
        this.scene.remove(a.mesh);
        this.arrows.splice(i, 1);
      }
    }

    // 3. Update mobs (respecting simulation distance & throttling distant AI ticks)
    this.tickCounter = (this.tickCounter + 1) | 0;
    const despawnDist = Math.max(64, this.simDistance + 18);
    const farThrottleDist = this.simDistance * 0.6;

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const mob = this.mobs[i];
      const distToPlayer = Math.hypot(mob.x - playerX, mob.z - playerZ);

      // Despawn far mobs
      if (distToPlayer > despawnDist || mob.y < 1) {
        this.removeMobAt(i);
        continue;
      }

      // Skip simulation beyond active simulation distance (keeps mob loaded without CPU cost)
      if (distToPlayer > this.simDistance && mob.deadTimer <= 0) {
        continue;
      }

      // Throttle distant mobs (> 60% of sim distance) to every 3rd tick with scaled dt
      let stepDt = dt;
      if (distToPlayer > farThrottleDist && mob.deadTimer <= 0) {
        if ((this.tickCounter + mob.id) % 3 !== 0) continue;
        stepDt = Math.min(0.1, dt * 3);
      }

      // KO topple animation
      if (mob.deadTimer > 0) {
        mob.deadTimer -= dt;
        const progress = 1 - Math.max(0, mob.deadTimer / 0.42);
        mob.actor.root.rotation.z = progress * (Math.PI / 2);
        mob.actor.root.position.y = mob.y - progress * 0.25;
        if (mob.deadTimer <= 0) {
          this.removeMobAt(i);
        }
        continue;
      }

      // Breeding & passive production timers
      if (mob.loveTimer > 0) mob.loveTimer = Math.max(0, mob.loveTimer - stepDt);
      if (mob.breedCooldown > 0) mob.breedCooldown = Math.max(0, mob.breedCooldown - stepDt);

      // Sheep regrow wool by grazing grass
      if (mob.type === 'sheep' && mob.sheared) {
        mob.woolRegrowTimer -= stepDt;
        if (mob.woolRegrowTimer <= 0) {
          const under = this.cb.getBlock(Math.floor(mob.x), Math.floor(mob.y - 0.2), Math.floor(mob.z));
          if (under === BlockId.GRASS) {
            mob.sheared = false;
            if (mob.actor.woolMeshes) {
              for (const m of mob.actor.woolMeshes) m.visible = true;
            }
          } else {
            mob.woolRegrowTimer = 8;
          }
        }
      }

      // Chicken periodically lays eggs
      if (mob.type === 'chicken' && !mob.baby) {
        mob.eggTimer -= stepDt;
        if (mob.eggTimer <= 0) {
          mob.eggTimer = 140 + Math.random() * 120;
          this.cb.onMobDrop(mob.x, mob.y + 0.3, mob.z, ItemId.EGG, 1);
        }
      }

      const stats = MOB_STATS[mob.type];
      const dxP = playerX - mob.x;
      const dyP = playerY - mob.y;
      const dzP = playerZ - mob.z;

      // Sunlight burning for zombies & skeletons unless wearing helmet or in water
      const feetBlock = this.cb.getBlock(Math.floor(mob.x), Math.floor(mob.y + 0.2), Math.floor(mob.z));
      if (!isNight && !mob.hasHelmet && feetBlock !== BlockId.WATER && (mob.type === 'zombie' || mob.type === 'skeleton')) {
        const exposed = this.hasOpenSkyAbove(Math.floor(mob.x), Math.floor(mob.y + mob.height), Math.floor(mob.z));
        if (exposed) {
          mob.burnTimer += dt;
          if (mob.burnTimer >= 1.1) {
            mob.burnTimer = 0;
            this.damageMob(mob, 2.5, 0, 0);
            this.cb.onHitParticles(mob.x, mob.y + mob.height, mob.z, 0xff8c24);
          }
        }
      }

      // Ambient mob sound
      mob.soundTimer -= dt;
      if (mob.soundTimer <= 0 && distToPlayer < 22) {
        mob.soundTimer = 7 + Math.random() * 11;
        this.cb.onMobSound(mob.type);
      }

      let wishX = 0;
      let wishZ = 0;
      let moveSpeed = stats.speed;

      // Spiders are neutral in bright daylight unless provoked!
      const spiderHostileNow = mob.type !== 'spider' || isNight || mob.provoked || (this.cb.getEffectiveLight?.(Math.floor(mob.x), Math.floor(mob.y + 0.5), Math.floor(mob.z)) ?? 0) <= 10;
      const seesPlayer =
        mob.hostile &&
        spiderHostileNow &&
        !isCreative &&
        difficulty !== 'peaceful' &&
        distToPlayer < 20 &&
        Math.abs(dyP) < 12;

      if (seesPlayer) {
        const targetYaw = Math.atan2(dxP, dzP);
        mob.yaw = targetYaw;
        const nx = dxP / (distToPlayer || 1);
        const nz = dzP / (distToPlayer || 1);

        if (mob.type === 'skeleton') {
          if (distToPlayer > 11) {
            wishX = nx;
            wishZ = nz;
          } else if (distToPlayer < 5.5) {
            wishX = -nx;
            wishZ = -nz;
          } else {
            wishX = -nz * 0.55;
            wishZ = nx * 0.55;
          }
          mob.attackCooldown -= dt;
          if (mob.attackCooldown <= 0 && distToPlayer < 16) {
            mob.attackCooldown = 2.1;
            this.shootArrow(
              mob.x,
              mob.y + 1.4,
              mob.z,
              dxP,
              dyP + 0.8 + distToPlayer * 0.09,
              dzP,
              18,
              false,
            );
          }
        } else if (mob.type === 'creeper') {
          // Authentic Creeper 1.5s fuse that cancels cleanly if player retreats beyond 5.5m
          if (distToPlayer < 3.2 || (mob.fuseTimer > 0 && distToPlayer < 5.5)) {
            if (mob.fuseTimer === 0) {
              this.cb.onMobSound('creeper');
            }
            mob.fuseTimer += dt;
            if (mob.fuseTimer >= 1.5) {
              const ex = mob.x;
              const ey = mob.y + 0.8;
              const ez = mob.z;
              this.removeMobAt(i);
              this.cb.onExplosion(ex, ey, ez, 3.6);
              continue;
            }
          } else {
            mob.fuseTimer = 0;
            wishX = nx;
            wishZ = nz;
          }
        } else if (mob.type === 'spider') {
          wishX = nx;
          wishZ = nz;
          mob.attackCooldown -= dt;
          if (distToPlayer < 5.0 && distToPlayer > 2.0 && mob.attackCooldown <= 0 && Math.abs(mob.vy) < 0.2) {
            mob.vy = 6.6;
            mob.vx = nx * 7.2;
            mob.vz = nz * 7.2;
            mob.attackCooldown = 1.6;
          } else if (distToPlayer < 1.8 && mob.attackCooldown <= 0) {
            mob.attackCooldown = 1.1;
            this.cb.onPlayerDamaged(Math.max(1, Math.round(stats.damage * dmgScale)), nx, nz, 'Bitten by Spider');
          }
        } else {
          wishX = nx;
          wishZ = nz;
          mob.attackCooldown -= dt;
          if (distToPlayer < 1.85 && Math.abs(dyP) < 1.6 && mob.attackCooldown <= 0) {
            mob.attackCooldown = 1.15;
            this.cb.onPlayerDamaged(Math.max(1, Math.round(stats.damage * dmgScale)), nx, nz, 'Slain by Zombie');
          }
        }
      } else {
        mob.fuseTimer = 0;
        if (mob.fleeTimer > 0) {
          mob.fleeTimer -= dt;
          moveSpeed = stats.speed * 1.6;
          wishX = Math.sin(mob.wanderYaw);
          wishZ = Math.cos(mob.wanderYaw);
          mob.yaw = mob.wanderYaw;
        } else {
          mob.wanderTimer -= dt;
          if (mob.wanderTimer <= 0) {
            mob.wanderTimer = 2.2 + Math.random() * 4.2;
            if (Math.random() < 0.42) {
              mob.wanderYaw = -999;
            } else {
              mob.wanderYaw = Math.random() * Math.PI * 2;
            }
          }
          if (mob.wanderYaw > -100) {
            wishX = Math.sin(mob.wanderYaw);
            wishZ = Math.cos(mob.wanderYaw);
            // Water avoidance during passive wandering
            const aheadBlock = this.cb.getBlock(
              Math.floor(mob.x + wishX * 1.1),
              Math.floor(mob.y - 0.2),
              Math.floor(mob.z + wishZ * 1.1),
            );
            if (aheadBlock === BlockId.WATER || aheadBlock === BlockId.LAVA) {
              mob.wanderYaw += Math.PI * 0.75;
              wishX = 0;
              wishZ = 0;
            } else {
              mob.yaw = mob.wanderYaw;
            }
          }
        }
      }

      const blend = 1 - Math.exp(-8 * stepDt);
      mob.vx += (wishX * moveSpeed - mob.vx) * blend;
      mob.vz += (wishZ * moveSpeed - mob.vz) * blend;

      if (feetBlock === BlockId.WATER) {
        mob.vy = Math.min(3.5, mob.vy + 14 * stepDt);
      } else {
        mob.vy = Math.max(-28, mob.vy - 24 * stepDt);
      }

      let hitWall = false;
      const nextX = mob.x + mob.vx * stepDt;
      if (!aabbIntersectsSolid(nextX, mob.y + 0.05, mob.z, mob.halfW, mob.height - 0.1, this.cb.getBlock)) {
        mob.x = nextX;
      } else {
        hitWall = true;
        if (mob.type === 'spider' && seesPlayer) {
          mob.vy = 4.2; // Spider wall-climbing!
        } else if (Math.abs(mob.vy) < 0.25) {
          if (!aabbIntersectsSolid(nextX, mob.y + 1.05, mob.z, mob.halfW, mob.height - 0.1, this.cb.getBlock)) {
            mob.vy = 7.4;
          } else {
            mob.wanderYaw += Math.PI * 0.6;
          }
        }
        mob.vx = 0;
      }

      const nextZ = mob.z + mob.vz * stepDt;
      if (!aabbIntersectsSolid(mob.x, mob.y + 0.05, nextZ, mob.halfW, mob.height - 0.1, this.cb.getBlock)) {
        mob.z = nextZ;
      } else {
        hitWall = true;
        if (mob.type === 'spider' && seesPlayer) {
          mob.vy = 4.2;
        } else if (Math.abs(mob.vy) < 0.25) {
          if (!aabbIntersectsSolid(mob.x, mob.y + 1.05, nextZ, mob.halfW, mob.height - 0.1, this.cb.getBlock)) {
            mob.vy = 7.4;
          } else {
            mob.wanderYaw += Math.PI * 0.6;
          }
        }
        mob.vz = 0;
      }

      const nextY = mob.y + mob.vy * stepDt;
      if (mob.vy < 0 && aabbIntersectsSolid(mob.x, nextY, mob.z, mob.halfW, mob.height, this.cb.getBlock)) {
        mob.y = Math.floor(nextY) + 1;
        mob.vy = 0;
      } else if (mob.vy > 0 && aabbIntersectsSolid(mob.x, nextY, mob.z, mob.halfW, mob.height, this.cb.getBlock)) {
        if (!hitWall || mob.type !== 'spider') mob.vy = 0;
      } else {
        mob.y = nextY;
      }

      // Visual transform, head tracking toward nearby player, limb walk animation
      mob.actor.root.position.set(mob.x, mob.y, mob.z);
      mob.actor.root.rotation.y = mob.yaw;

      if (distToPlayer < 8.0) {
        const desiredYaw = Math.atan2(dxP, dzP) - mob.yaw;
        const wrapped = Math.atan2(Math.sin(desiredYaw), Math.cos(desiredYaw));
        mob.actor.head.rotation.y = THREE.MathUtils.clamp(wrapped, -0.85, 0.85);
        mob.actor.head.rotation.x = THREE.MathUtils.clamp(-Math.atan2(dyP + 0.5, distToPlayer), -0.45, 0.45);
      } else {
        mob.actor.head.rotation.y *= 0.9;
        mob.actor.head.rotation.x *= 0.9;
      }

      const horizSpeed = Math.hypot(mob.vx, mob.vz);
      if (horizSpeed > 0.25) {
        mob.walkPhase += horizSpeed * dt * 2.4;
      }
      const swing = Math.sin(mob.walkPhase) * Math.min(0.7, horizSpeed * 0.28);
      for (let l = 0; l < mob.actor.limbs.length; l++) {
        if ((mob.type === 'zombie' || mob.type === 'skeleton') && l >= 2) {
          mob.actor.limbs[l].rotation.x = -Math.PI * 0.44 + swing * 0.2;
        } else {
          mob.actor.limbs[l].rotation.x = l % 2 === 0 ? swing : -swing;
        }
      }

      const baseScale = mob.baby ? 0.55 : 1.0;
      if (mob.hitFlashTimer > 0) {
        mob.hitFlashTimer = Math.max(0, mob.hitFlashTimer - dt);
        for (const m of mob.actor.bodyMaterials) {
          m.emissive.setHex(0xb82222);
          m.emissiveIntensity = 0.7;
        }
      } else if (mob.fuseTimer > 0) {
        const pulse = Math.sin(mob.fuseTimer * 26) > 0;
        const swell = baseScale * (1 + (mob.fuseTimer / 1.5) * 0.28);
        mob.actor.root.scale.set(swell, baseScale + (swell - baseScale) * 0.4, swell);
        for (const m of mob.actor.bodyMaterials) {
          m.emissive.setHex(0xffffff);
          m.emissiveIntensity = pulse ? 0.9 : 0.15;
        }
      } else {
        mob.actor.root.scale.setScalar(baseScale);
        for (const m of mob.actor.bodyMaterials) {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }
      }
    }
  }

  private hasOpenSkyAbove(wx: number, startY: number, wz: number): boolean {
    for (let y = startY; y < 126; y++) {
      const b = this.cb.getBlock(wx, y, wz);
      if (b !== BlockId.AIR && b !== BlockId.GLASS && b !== BlockId.GLASS_PANE) return false;
    }
    return true;
  }

  private tryNaturalSpawn(
    px: number,
    py: number,
    pz: number,
    isNight: boolean,
    difficulty: Difficulty,
  ): void {
    let passiveCount = 0;
    let hostileCount = 0;
    for (const m of this.mobs) {
      if (m.hostile) hostileCount++;
      else passiveCount++;
    }

    const getLight = this.cb.getEffectiveLight ?? ((_x, _y, _z) => (isNight ? 4 : 15));

    // Attempt passive spawn in daytime up to tier cap
    if (!isNight && passiveCount < this.maxPassiveMobs) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 14 + Math.random() * 24;
        const sx = Math.floor(px + Math.cos(angle) * dist);
        const sz = Math.floor(pz + Math.sin(angle) * dist);
        const groundY = findValidSpawnY(this.cb.getBlock, getLight, sx, py, sz, false, difficulty);
        if (groundY > 0) {
          const type = PASSIVE_TYPES[Math.floor(Math.random() * PASSIVE_TYPES.length)];
          this.spawnMob(type, sx + 0.5, groundY, sz + 0.5);
          break;
        }
      }
    }

    // Attempt hostile spawn in darkness (light <= 7, caves or night) up to tier cap
    if (difficulty !== 'peaceful' && hostileCount < this.maxHostileMobs) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 16 + Math.random() * 26;
        const sx = Math.floor(px + Math.cos(angle) * dist);
        const sz = Math.floor(pz + Math.sin(angle) * dist);
        const groundY = findValidSpawnY(this.cb.getBlock, getLight, sx, py, sz, true, difficulty);
        if (groundY > 0) {
          const type = HOSTILE_TYPES[Math.floor(Math.random() * HOSTILE_TYPES.length)];
          this.spawnMob(type, sx + 0.5, groundY, sz + 0.5);
          break;
        }
      }
    }
  }

  private removeMobAt(idx: number): void {
    const mob = this.mobs[idx];
    this.scene.remove(mob.actor.root);
    disposeActor(mob.actor);
    this.mobs.splice(idx, 1);
  }

  public clearAll(): void {
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      this.removeMobAt(i);
    }
    for (const a of this.arrows) {
      this.scene.remove(a.mesh);
    }
    this.arrows.length = 0;
  }

  public dispose(): void {
    this.clearAll();
    this.arrowGeo.dispose();
    this.arrowMat.dispose();
  }
}
