import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from '../audio/soundEngine';
import { MobManager } from '../entities/mobManager';
import { createPlayerModel, disposeActor, RiggedActor } from '../entities/mobModels';
import {
  blockIntersectsPlayer,
  PLAYER_EYE_HEIGHT,
  PLAYER_SNEAK_EYE_HEIGHT,
  PlayerBody,
  stepPlayerPhysics,
} from '../physics/playerPhysics';
import { RaycastHit, raycastVoxel } from '../physics/raycast';
import { executeSlashCommand } from '../systems/commands';
import {
  addItemToInventory,
  applyArmorDamageReduction,
  calculateArmorPoints,
  createEmptySlots,
  createSlot,
  damageSlotDurability,
  emptySlot,
  INVENTORY_SIZE,
  isSlotEmpty,
} from '../systems/inventory';
import {
  ActiveModal,
  ChatMessage,
  CHUNK_SIZE,
  DAY_LENGTH_SECONDS,
  DeviceProfile,
  DiagnosticsSnapshot,
  Difficulty,
  GameMode,
  GameSettings,
  HudSnapshot,
  InventorySlot,
  MobileInputState,
  QualityTier,
  SavedWorldData,
  ScreenMode,
  WeatherType,
  WorldMeta,
} from '../types/game';
import {
  BlockId,
  getBlockDef,
  getBlockDrops,
  getBreakTime,
  getItemDef,
  getItemName,
  getMaxStackSize,
  isBlockId,
  ItemId,
} from '../world/blocks';
import { findSafeSpawn, growTreeInWorld } from '../world/terrainGen';
import { floorDiv, WorldManager } from '../world/worldManager';
import {
  AdaptiveQualityController,
  detectDeviceProfile,
  EffectiveQualityState,
  subscribeBatteryPressure,
} from '../systems/deviceQuality';
import { createGamepadPrevButtons, GamepadPrevButtons, pollGamepadInput } from '../systems/inputMapping';
import { getStorageBackend } from '../systems/storage';
import { PostProcessPipeline } from './postProcessing';
import { SkySystem } from './skySystem';
import { TextureAtlas } from './textureAtlas';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

interface DroppedItem {
  id: number;
  itemId: number;
  count: number;
  durability?: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  pickupDelay: number;
  mesh: THREE.Mesh;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onInventorySync: (inventory: InventorySlot[], armor: InventorySlot[]) => void;
  onLoadingProgress: (progress: number, label: string) => void;
  onScreenChange: (screen: ScreenMode) => void;
  onChatMessage: (msg: ChatMessage) => void;
  onDeath: (reason: string) => void;
  onAutoSave: (data: SavedWorldData) => void;
  onToggleDebug: () => void;
  onOpenChat: (prefillSlash: boolean) => void;
  onBlockEntityUpdated: () => void;
  onToast?: (message: string, tone?: 'info' | 'warn') => void;
}

const MAX_PARTICLES = 240;
const ATTACK_COOLDOWN_SEC = 0.55;
const _dummy = new THREE.Object3D();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _tmpColor = new THREE.Color();

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function yawToCardinalFacing(yaw: number): number {
  // 0=+Z (south), 1=-X (west), 2=-Z (north), 3=+X (east)
  const deg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
  if (deg >= 315 || deg < 45) return 2; // looking north (-Z)
  if (deg >= 45 && deg < 135) return 3; // looking east (+X)
  if (deg >= 135 && deg < 225) return 0; // looking south (+Z)
  return 1; // looking west (-X)
}

function facingOffset(facing: number): [number, number] {
  switch (facing & 3) {
    case 0:
      return [0, 1];
    case 1:
      return [-1, 0];
    case 2:
      return [0, -1];
    default:
      return [1, 0];
  }
}

export class VoxelEngine {
  public readonly deviceProfile: DeviceProfile;
  public readonly isSoftwareGl: boolean;
  public readonly pointerLockSupported: boolean;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly atlas: TextureAtlas;
  public readonly world: WorldManager;
  public readonly sky: SkySystem;
  public readonly mobs: MobManager;
  public readonly sound: SoundEngine;
  private readonly postProcess: PostProcessPipeline;
  private readonly adaptiveQuality: AdaptiveQualityController;
  private effectiveQuality: EffectiveQualityState;
  private readonly unsubBattery: () => void;

  private readonly container: HTMLElement;
  private readonly cb: EngineCallbacks;
  private settings: GameSettings;

  // Game & World state
  private screenMode: ScreenMode = 'menu';
  private activeModal: ActiveModal = 'none';
  private openBlockEntityPos: { x: number; y: number; z: number } | null = null;
  private worldMeta: WorldMeta | null = null;
  private timeOfDay = 0.16;
  private dayCount = 1;
  private elapsedSeconds = 0;

  // Player state
  public player: PlayerBody = {
    x: 2.5,
    y: 52,
    z: 2.5,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: -0.1,
    onGround: false,
    inWater: false,
    inLava: false,
    eyeInWater: false,
    onLadder: false,
    flying: false,
    sprinting: false,
    sneaking: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    highestYInAir: 52,
  };

  public health = 20;
  public maxHealth = 20;
  public hunger = 20;
  public saturation = 10;
  public air = 20;
  public readonly maxAir = 20;
  public xp = 0;
  public level = 0;
  public selectedSlot = 0;
  public inventory: InventorySlot[] = createEmptySlots(INVENTORY_SIZE);
  public armor: InventorySlot[] = createEmptySlots(4);

  private hungerExhaustion = 0;
  private regenTimer = 0;
  private starveTimer = 0;
  private drownTimer = 0;
  private lavaTimer = 0;
  private onFireTimer = 0;
  private fireTickTimer = 0;
  private cactusTickTimer = 0;
  private damageInvulnTimer = 0;
  private damageFlash = 0;
  private cameraShakeTrauma = 0;
  private hitstopTimer = 0;
  private walkBobPhase = 0;
  private footstepAccum = 0;
  private ambientParticleTimer = 0;
  private rainSoundTimer = 0;
  private currentFov = 75;
  private thirdPerson = false;
  private selectedItemPopupTimer = 0;
  private autoSaveTimer = 0;

  // Input state
  private readonly keysHeld = new Set<string>();
  private jumpJustPressed = false;
  private mouseLeftHeld = false;
  private mouseRightHeld = false;
  private placeCooldown = 0;
  private attackCooldown = 0;
  private lastSpaceTap = 0;
  private lastWTap = 0;
  private doubleTapSprinting = false;
  private pointerLocked = false;
  private dragLooking = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private chatOpen = false;
  private mobileInput: MobileInputState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    jump: false,
    sneak: false,
    breaking: false,
    placing: false,
  };
  private readonly gamepadPrev: GamepadPrevButtons = createGamepadPrevButtons();
  private gamepadJumpWasHeld = false;

  // Mining state
  private currentHit: RaycastHit | null = null;
  private miningKey = '';
  private miningTime = 0;
  private miningProgress = 0;

  // Scene helpers
  private readonly outlineMesh: THREE.LineSegments;
  private readonly crackMesh: THREE.Mesh;
  private readonly crackMat: THREE.MeshBasicMaterial;
  private readonly playerActor: RiggedActor;
  private readonly handGroup: THREE.Group;
  private readonly handMesh: THREE.Mesh;
  private readonly toolHeadMesh: THREE.Mesh;
  private readonly sleeveMesh: THREE.Mesh;
  private handSwing = 0;

  // Pooled particles (InstancedMesh ring buffer)
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;

  // Dropped items
  private readonly droppedItems: DroppedItem[] = [];
  private readonly dropGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
  private nextDropId = 1;

  // Loop, Fixed-Timestep Physics, Frame Cap & Resilience
  private frameId = 0;
  private lastFrameTime = performance.now();
  private lastRenderTime = 0;
  private physicsAccum = 0;
  private fpsSamples = 0;
  private fpsTimer = 0;
  private currentFps = 60;
  private frameTimeMs = 16.6;
  private hudEmitTimer = 0;
  private panoramaAngle = 0;
  private tabHidden = false;
  private contextLost = false;
  private disposed = false;
  private chatIdSeq = 1;

  // Loading state
  private loadingTargetChunks = 0;
  private loadingSpawn = { x: 2.5, y: 50, z: 2.5 };

  // Bound event listeners
  private readonly onResizeBound: () => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityChangeBound: () => void;
  private readonly onPageHideBound: () => void;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;
  private readonly onFirstGestureBound: () => void;

  constructor(container: HTMLElement, settings: GameSettings, cb: EngineCallbacks) {
    this.container = container;
    this.settings = { ...settings };
    this.currentFov = settings.fov;
    this.cb = cb;

    this.deviceProfile = detectDeviceProfile();
    this.isSoftwareGl = this.deviceProfile.isSoftwareGl;
    this.pointerLockSupported =
      this.deviceProfile.supportsPointerLock &&
      typeof HTMLElement.prototype.requestPointerLock === 'function';

    this.adaptiveQuality = new AdaptiveQualityController(this.isSoftwareGl, this.deviceProfile.detectedTier);
    this.effectiveQuality = this.adaptiveQuality.resolve(this.settings);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.effectiveQuality.tier === 'medium' && !this.effectiveQuality.fxaa,
      powerPreference: this.effectiveQuality.tier === 'low' ? 'low-power' : 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = this.effectiveQuality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const initW = Math.max(1, container.clientWidth || window.innerWidth);
    const initH = Math.max(1, container.clientHeight || window.innerHeight);
    this.renderer.setPixelRatio(this.computeEffectivePixelRatio());
    this.renderer.setSize(initW, initH);
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    if (!this.isSoftwareGl && this.effectiveQuality.tier !== 'low') {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    }

    this.camera = new THREE.PerspectiveCamera(settings.fov, initW / initH, 0.08, 280);
    this.scene.add(this.camera);

    this.postProcess = new PostProcessPipeline(this.renderer, this.scene, this.camera, this.isSoftwareGl);
    this.postProcess.configure(
      this.effectiveQuality.postProcessPreset,
      this.effectiveQuality.bloom,
      initW,
      initH,
      this.computeEffectivePixelRatio(),
      this.effectiveQuality.fxaa,
    );

    const lowAtlas = this.effectiveQuality.atlasTilePx === 16 || this.deviceProfile.maxTextureSize < 1024;
    this.atlas = new TextureAtlas(this.renderer.capabilities.getMaxAnisotropy(), lowAtlas);
    this.sound = new SoundEngine();
    this.sound.applySettings(settings);

    this.sky = new SkySystem(this.scene, this.isSoftwareGl);
    this.sky.setShadowsEnabled(
      this.effectiveQuality.shadows,
      this.effectiveQuality.shadowMapSize,
      this.effectiveQuality.shadowRange,
    );
    this.sky.setGodRaysEnabled(this.effectiveQuality.godRays);
    this.sky.setWeatherParticlesEnabled(this.effectiveQuality.weatherParticles);
    this.sky.onThunderFlash = () => this.sound.playThunder();

    this.world = new WorldManager(this.scene, this.atlas.texture, this.isSoftwareGl);
    this.world.setMeshOptions({
      ambientOcclusion: settings.ambientOcclusion,
      fancyLeaves: this.effectiveQuality.fancyLeaves,
    });
    this.world.setSimpleWater(this.effectiveQuality.simpleWater);
    this.world.setShadowsEnabled(this.effectiveQuality.shadows, this.isSoftwareGl);
    this.world.onExplosion = (x, y, z, r) => this.handleExplosion(x, y, z, r);
    this.world.onBlockEntityUpdated = () => this.cb.onBlockEntityUpdated();
    this.world.onBlockPopped = (x, y, z, bid, meta) => {
      const drops = getBlockDrops(bid, meta, 0);
      for (const d of drops) {
        this.spawnDroppedItem(x + 0.5, y + 0.4, z + 0.5, d.itemId, d.count);
      }
    };

    this.mobs = new MobManager(this.scene, {
      getBlock: (x, y, z) => this.world.getBlock(x, y, z),
      getEffectiveLight: (x, y, z) => this.world.getEffectiveLight(x, y, z),
      findNearbySpawners: (px, py, pz, r) =>
        this.world.findNearbySpawners(px, py, pz, r).map(([x, y, z]) => ({ x, y, z })),
      onPlayerDamaged: (amt, kx, kz, reason) => this.damagePlayer(amt, kx, kz, reason),
      onMobDrop: (x, y, z, id, count) => this.spawnDroppedItem(x, y, z, id, count),
      onExplosion: (x, y, z, r) => this.handleExplosion(x, y, z, r),
      onMobSound: (t) => this.sound.playMobSound(t),
      onHitParticles: (x, y, z, col) => this.spawnParticleBurst(x, y, z, col, 10),
      onXpGain: (amt) => this.addXp(amt),
    });
    this.mobs.setPerformanceBudget(
      this.effectiveQuality.maxPassiveMobs,
      this.effectiveQuality.maxHostileMobs,
      this.effectiveQuality.mobSimDistance,
    );

    this.unsubBattery = subscribeBatteryPressure((lowBattery, levelPct) => {
      if (this.adaptiveQuality.setBatterySaver(lowBattery)) {
        this.applyEffectiveQuality();
        this.emitHud();
        this.cb.onToast?.(
          lowBattery
            ? `Battery saver active (${levelPct}%): capped at 30 FPS & lowered graphics.`
            : 'Battery level restored: full quality resumed.',
          lowBattery ? 'warn' : 'info',
        );
      }
    });

    // Block selection wireframe outline
    const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006));
    const outlineMat = new THREE.LineBasicMaterial({ color: 0x111418, transparent: true, opacity: 0.82 });
    this.outlineMesh = new THREE.LineSegments(outlineGeo, outlineMat);
    this.outlineMesh.visible = false;
    this.scene.add(this.outlineMesh);

    // Block break crack overlay
    const crackGeo = new THREE.BoxGeometry(1.012, 1.012, 1.012);
    this.crackMat = new THREE.MeshBasicMaterial({
      map: this.atlas.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.crackMesh = new THREE.Mesh(crackGeo, this.crackMat);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    // Third-person player actor (F5)
    this.playerActor = createPlayerModel();
    this.playerActor.root.visible = false;
    this.scene.add(this.playerActor.root);

    // First-person arm / tool / held-block viewmodel attached to camera
    this.handGroup = new THREE.Group();
    this.handGroup.position.set(0.42, -0.34, -0.62);
    const handGeo = new THREE.BoxGeometry(0.16, 0.16, 0.44);
    const handMat = new THREE.MeshStandardMaterial({ color: 0xd9a882, roughness: 0.72 });
    this.handMesh = new THREE.Mesh(handGeo, handMat);
    this.handMesh.rotation.set(0.24, -0.35, 0.14);

    const sleeveGeo = new THREE.BoxGeometry(0.18, 0.18, 0.22);
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x3582a8, roughness: 0.84 });
    this.sleeveMesh = new THREE.Mesh(sleeveGeo, sleeveMat);
    this.sleeveMesh.position.set(0.05, -0.05, 0.18);
    this.sleeveMesh.rotation.copy(this.handMesh.rotation);

    // Child of handGroup aligned precisely to the handle tip (fixes axe/pickaxe offset!)
    const toolHeadGeo = new THREE.BoxGeometry(0.16, 0.2, 0.1);
    const toolHeadMat = new THREE.MeshStandardMaterial({ color: 0xb48a55, roughness: 0.48, metalness: 0.22 });
    this.toolHeadMesh = new THREE.Mesh(toolHeadGeo, toolHeadMat);
    this.toolHeadMesh.rotation.copy(this.handMesh.rotation);
    this.toolHeadMesh.visible = false;

    this.handGroup.add(this.handMesh, this.sleeveMesh, this.toolHeadMesh);
    this.camera.add(this.handGroup);
    this.handGroup.visible = false;

    // Pooled InstancedMesh particle ring buffer
    const pGeo = new THREE.BoxGeometry(0.13, 0.13, 0.13);
    const pMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 16,
        life: 0,
        maxLife: 1,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.setScalar(0.0001);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.scene.add(this.particleMesh);

    // Bind events
    this.onResizeBound = () => this.handleResize();
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onMouseMoveBound = (e) => this.handleMouseMove(e);
    this.onMouseDownBound = (e) => this.handleMouseDown(e);
    this.onMouseUpBound = (e) => this.handleMouseUp(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => {
      if (this.screenMode === 'playing') e.preventDefault();
    };
    this.onPointerLockChangeBound = () => this.handlePointerLockChange();
    this.onBlurBound = () => {
      this.clearInputs();
    };
    this.onVisibilityChangeBound = () => {
      const hidden = document.hidden;
      this.tabHidden = hidden;
      this.sound.setTabHidden(hidden, this.settings.muteWhenHidden);
      if (hidden) {
        this.clearInputs();
        this.flushAutoSaveNow();
        if (this.screenMode === 'playing') {
          this.pauseGame();
        }
      } else {
        this.lastFrameTime = performance.now();
        this.physicsAccum = 0;
        if (!this.contextLost && !this.disposed) {
          this.scheduleNextFrame();
        }
      }
    };
    this.onPageHideBound = () => {
      this.flushAutoSaveNow();
    };
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.clearInputs();
      this.emitHud();
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      const lowAtlas = this.effectiveQuality.atlasTilePx === 16 || this.deviceProfile.maxTextureSize < 1024;
      this.atlas.rebuildTexture(lowAtlas, this.renderer.capabilities.getMaxAnisotropy(), true);
      this.atlas.markCrackTexturesDirty();
      this.world.rebuildGpuResources(this.atlas.texture);
      this.postProcess.rebuild();
      this.applyEffectiveQuality();
      this.lastFrameTime = performance.now();
      this.physicsAccum = 0;
      this.emitHud();
      if (!this.tabHidden && !this.disposed) {
        this.scheduleNextFrame();
      }
    };
    this.onFirstGestureBound = () => {
      this.sound.unlockFromGesture();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('orientationchange', this.onResizeBound);
    window.visualViewport?.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('wheel', this.onWheelBound, { passive: true });
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenuBound);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.addEventListener('pagehide', this.onPageHideBound);
    window.addEventListener('pointerdown', this.onFirstGestureBound, { passive: true });

    this.startMenuPanorama();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastFrameTime = performance.now();
    this.scheduleNextFrame();
  }

  private isTouchModeActive(): boolean {
    if (this.settings.touchMode === 'on') return true;
    if (this.settings.touchMode === 'off') return false;
    return this.deviceProfile.hasTouch;
  }

  private flushAutoSaveNow(): void {
    if (this.worldMeta && (this.screenMode === 'playing' || this.screenMode === 'paused')) {
      const save = this.buildSaveData();
      if (save) {
        this.cb.onAutoSave(save);
      }
    }
  }

  private computeEffectivePixelRatio(): number {
    const cap = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, this.effectiveQuality.maxDpr);
    return Math.max(0.5, cap * this.effectiveQuality.renderScale);
  }

  private applyEffectiveQuality(): void {
    const q = this.adaptiveQuality.resolve(this.settings);
    this.effectiveQuality = q;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const pr = this.computeEffectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = q.shadows;
    this.sky.setShadowsEnabled(q.shadows, q.shadowMapSize, q.shadowRange);
    this.sky.setGodRaysEnabled(q.godRays);
    this.sky.setWeatherParticlesEnabled(q.weatherParticles);

    const lowAtlas = q.atlasTilePx === 16 || this.deviceProfile.maxTextureSize < 1024;
    const tex = this.atlas.rebuildTexture(lowAtlas, this.renderer.capabilities.getMaxAnisotropy());
    this.world.updateAtlasTexture(tex);
    this.world.setSimpleWater(q.simpleWater);
    this.world.setShadowsEnabled(q.shadows, this.isSoftwareGl);
    this.world.setMeshOptions({
      ambientOcclusion: this.settings.ambientOcclusion,
      fancyLeaves: q.fancyLeaves,
    });
    this.mobs.setPerformanceBudget(q.maxPassiveMobs, q.maxHostileMobs, q.mobSimDistance);
    this.postProcess.configure(q.postProcessPreset, q.bloom, w, h, pr, q.fxaa);
  }

  public getDifficulty(): Difficulty {
    return this.worldMeta?.difficulty ?? this.settings.difficulty ?? 'normal';
  }

  public getKeepInventory(): boolean {
    return this.worldMeta?.keepInventory ?? this.settings.keepInventory ?? false;
  }

  public setWeather(w: WeatherType): void {
    this.sky.setWeather(w);
    if (this.worldMeta) this.worldMeta.weather = w;
    this.emitHud();
  }

  public setDifficulty(diff: Difficulty): void {
    if (this.worldMeta) this.worldMeta.difficulty = diff;
    this.settings.difficulty = diff;
    if (diff === 'peaceful') {
      this.mobs.clearHostiles();
    }
    this.emitHud();
  }

  public setKeepInventory(keep: boolean): void {
    if (this.worldMeta) this.worldMeta.keepInventory = keep;
    this.settings.keepInventory = keep;
    this.emitHud();
  }

  public startMenuPanorama(): void {
    this.screenMode = 'menu';
    this.activeModal = 'none';
    this.handGroup.visible = false;
    this.playerActor.root.visible = false;
    this.outlineMesh.visible = false;
    this.crackMesh.visible = false;
    this.mobs.clearAll();
    this.clearDroppedItems();
    this.exitPointerLock();

    const panoramaSeed = 42077;
    this.world.resetWorld(panoramaSeed);
    this.sky.setWeather('clear');
    const spawn = findSafeSpawn(panoramaSeed);
    this.loadingSpawn = spawn;
    const pcx = floorDiv(Math.floor(spawn.x), CHUNK_SIZE);
    const pcz = floorDiv(Math.floor(spawn.z), CHUNK_SIZE);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        this.world.generateChunkSync(pcx + dx, pcz + dz);
      }
    }
    this.timeOfDay = 0.2;
  }

  public startNewWorld(meta: WorldMeta): void {
    this.sound.startAmbientMusic();
    this.worldMeta = {
      ...meta,
      difficulty: meta.difficulty ?? this.settings.difficulty,
      keepInventory: meta.keepInventory ?? this.settings.keepInventory,
      weather: meta.weather ?? 'clear',
    };
    this.timeOfDay = meta.timeOfDay;
    this.dayCount = 1;
    this.activeModal = 'none';
    this.openBlockEntityPos = null;
    this.mobs.clearAll();
    this.clearDroppedItems();
    this.sky.setWeather(this.worldMeta.weather ?? 'clear');

    this.world.resetWorld(meta.seed);

    const sp = meta.spawn;
    this.loadingSpawn = { ...sp };
    this.resetPlayerToSpawn(sp);

    this.inventory = createEmptySlots(INVENTORY_SIZE);
    this.armor = createEmptySlots(4);
    if (meta.mode === 'creative') {
      const creativeBar = [
        BlockId.GRASS,
        BlockId.COBBLESTONE,
        BlockId.OAK_PLANKS,
        BlockId.OAK_STAIRS,
        BlockId.OAK_SLAB,
        BlockId.GLASS,
        BlockId.TORCH,
        BlockId.TNT,
        BlockId.BED,
      ];
      creativeBar.forEach((id, i) => {
        this.inventory[i] = createSlot(id, 64);
      });
      this.player.flying = false;
    } else {
      // Friendly survival starter items
      this.inventory[0] = createSlot(ItemId.WOOD_AXE, 1);
      this.inventory[1] = createSlot(BlockId.TORCH, 4);
      this.inventory[2] = createSlot(ItemId.APPLE, 2);
    }

    this.selectedSlot = 0;
    this.syncInventoryToUi();
    this.beginLoadingChunks(sp);
  }

  public loadExistingWorld(saved: SavedWorldData): void {
    this.sound.startAmbientMusic();
    this.worldMeta = {
      ...saved.meta,
      difficulty: saved.meta.difficulty ?? this.settings.difficulty,
      keepInventory: saved.meta.keepInventory ?? this.settings.keepInventory,
      weather: saved.meta.weather ?? 'clear',
    };
    this.timeOfDay = saved.meta.timeOfDay;
    this.activeModal = 'none';
    this.openBlockEntityPos = null;
    this.mobs.clearAll();
    this.clearDroppedItems();
    this.sky.setWeather(this.worldMeta.weather ?? 'clear');

    this.world.resetWorld(saved.meta.seed, saved.chunkDiffs, saved.blockEntities, saved.chunkMetaDiffs);

    const p = saved.player;
    this.player.x = p.x;
    this.player.y = p.y;
    this.player.z = p.z;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.vz = 0;
    this.player.yaw = p.yaw;
    this.player.pitch = p.pitch;
    this.player.flying = p.flying && saved.meta.mode === 'creative';
    this.player.highestYInAir = p.y;

    this.health = p.health;
    this.maxHealth = p.maxHealth || 20;
    this.hunger = p.hunger;
    this.saturation = p.saturation;
    this.air = p.air;
    this.xp = p.xp;
    this.level = p.level;
    this.selectedSlot = p.selectedSlot;
    this.inventory =
      p.inventory.length === INVENTORY_SIZE ? p.inventory.map((s) => ({ ...s })) : createEmptySlots(INVENTORY_SIZE);
    this.armor = p.armor.length === 4 ? p.armor.map((s) => ({ ...s })) : createEmptySlots(4);
    this.onFireTimer = 0;

    this.loadingSpawn = { x: p.x, y: p.y, z: p.z };
    this.syncInventoryToUi();
    this.beginLoadingChunks(this.loadingSpawn);
  }

  private beginLoadingChunks(center: { x: number; y: number; z: number }): void {
    this.screenMode = 'loading';
    this.cb.onScreenChange('loading');
    this.cb.onLoadingProgress(0.15, 'Sculpting terrain...');

    const pcx = floorDiv(Math.floor(center.x), CHUNK_SIZE);
    const pcz = floorDiv(Math.floor(center.z), CHUNK_SIZE);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        this.world.generateChunkSync(pcx + dx, pcz + dz);
      }
    }

    this.ensureSafeVerticalPosition();

    const initRadius = Math.min(3, this.effectiveQuality.renderDistance);
    const status = this.world.ensureChunksAround(center.x, center.z, initRadius, 48);
    this.loadingTargetChunks = Math.max(9, status.totalInRing);
    this.cb.onLoadingProgress(Math.min(0.95, status.loadedInRing / this.loadingTargetChunks), 'Building voxel lighting...');
  }

  private ensureSafeVerticalPosition(): void {
    const bx = Math.floor(this.player.x);
    const bz = Math.floor(this.player.z);
    for (let y = 115; y >= 4; y--) {
      const bid = this.world.getBlock(bx, y, bz);
      if (bid !== BlockId.AIR && getBlockDef(bid).solid) {
        if (this.player.y <= y + 0.5 || this.player.y > y + 8) {
          this.player.y = y + 1.05;
          this.player.highestYInAir = this.player.y;
        }
        return;
      }
    }
  }

  private resetPlayerToSpawn(sp: { x: number; y: number; z: number }): void {
    this.player.x = sp.x;
    this.player.y = sp.y;
    this.player.z = sp.z;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.vz = 0;
    this.player.yaw = -0.6;
    this.player.pitch = -0.08;
    this.player.highestYInAir = sp.y;
    this.health = 20;
    this.hunger = 20;
    this.saturation = 10;
    this.air = 20;
    this.onFireTimer = 0;
    this.damageFlash = 0;
    this.damageInvulnTimer = 1.0;
  }

  public respawnPlayer(): void {
    if (!this.worldMeta) return;
    const target = this.worldMeta.respawnPoint ?? this.worldMeta.spawn;
    this.resetPlayerToSpawn(target);
    this.ensureSafeVerticalPosition();
    this.screenMode = 'playing';
    this.activeModal = 'none';
    this.cb.onScreenChange('playing');
    this.pushChat(this.worldMeta.respawnPoint ? 'Respawned at your bed.' : 'Respawned at world spawn.', 'system');
    this.emitHud();
  }

  public setScreenMode(mode: ScreenMode): void {
    this.screenMode = mode;
    if (mode !== 'playing') {
      this.clearInputs();
      this.exitPointerLock();
    }
    if (mode === 'menu') {
      this.startMenuPanorama();
    }
  }

  public pauseGame(): void {
    if (this.screenMode !== 'playing') return;
    this.screenMode = 'paused';
    this.activeModal = 'none';
    this.openBlockEntityPos = null;
    this.clearInputs();
    this.exitPointerLock();
    this.cb.onScreenChange('paused');
    this.emitHud();
  }

  public resumeGame(requestLock = true): void {
    if (this.screenMode !== 'paused' && this.activeModal === 'none') return;
    this.screenMode = 'playing';
    this.activeModal = 'none';
    this.openBlockEntityPos = null;
    this.clearInputs();
    this.cb.onScreenChange('playing');
    if (requestLock) {
      this.requestPointerLock();
    }
    this.emitHud();
  }

  public setActiveModal(modal: ActiveModal, pos: { x: number; y: number; z: number } | null = null): void {
    this.activeModal = modal;
    this.openBlockEntityPos = pos;
    if (modal !== 'none') {
      this.clearInputs();
      this.exitPointerLock();
    }
    this.emitHud();
  }

  public setChatOpen(open: boolean): void {
    this.chatOpen = open;
    if (open) {
      this.clearInputs();
      this.exitPointerLock();
    }
  }

  public setMobileInput(partial: Partial<MobileInputState>): void {
    if (partial.jump && !this.mobileInput.jump) {
      this.jumpJustPressed = true;
    }
    this.mobileInput = { ...this.mobileInput, ...partial };
  }

  public applyMobileLookDelta(dx: number, dy: number): void {
    if (this.screenMode !== 'playing' || this.activeModal !== 'none') return;
    const sens = 0.0046 * (this.settings.touchSensitivity ?? this.settings.mouseSensitivity);
    this.player.yaw -= dx * sens;
    const inv = this.settings.invertY ? 1 : -1;
    this.player.pitch = THREE.MathUtils.clamp(this.player.pitch + dy * sens * inv, -Math.PI * 0.49, Math.PI * 0.49);
  }

  public toggleSneak(): void {
    this.mobileInput = { ...this.mobileInput, sneak: !this.mobileInput.sneak };
    this.emitHud();
  }

  public toggleFly(): void {
    if (this.worldMeta?.mode !== 'creative') return;
    this.player.flying = !this.player.flying;
    this.player.vy = 0;
    this.emitHud();
  }

  public toggleThirdPerson(): void {
    this.thirdPerson = !this.thirdPerson;
    this.emitHud();
  }

  public triggerTapPlace(): void {
    if (this.screenMode !== 'playing' || this.activeModal !== 'none' || this.chatOpen) return;
    this.sound.unlockFromGesture();
    this.triggerSecondaryAction();
  }

  public setTouchBreaking(active: boolean): void {
    if (active && !this.mobileInput.breaking && this.screenMode === 'playing' && this.activeModal === 'none') {
      this.sound.unlockFromGesture();
      this.triggerPrimaryAction();
    }
    this.mobileInput = { ...this.mobileInput, breaking: active };
    if (!active) {
      this.miningTime = 0;
      this.miningProgress = 0;
    }
  }

  public unlockAudioFromGesture(): void {
    this.sound.unlockFromGesture();
  }

  public getDiagnostics(): DiagnosticsSnapshot {
    const info = this.renderer.info;
    const chunks = this.world.getLoadedChunkCount();
    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    const estimatedMemoryMb = perfMem?.usedJSHeapSize
      ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024))
      : Math.round(42 + chunks * 0.65 + this.mobs.mobs.length * 0.3);

    return {
      deviceClass: this.deviceProfile.deviceClass,
      rendererString: this.deviceProfile.rendererString,
      webglVersion: this.deviceProfile.webglVersion,
      hardwareConcurrency: this.deviceProfile.hardwareConcurrency,
      deviceMemoryGb: this.deviceProfile.deviceMemoryGb,
      maxTextureSize: this.deviceProfile.maxTextureSize,
      detectedTier: this.deviceProfile.detectedTier,
      activeTierLabel: this.effectiveQuality.tierName,
      fps: this.currentFps,
      frameTimeMs: Math.round(this.frameTimeMs * 10) / 10,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      loadedChunks: chunks,
      entityCount: this.mobs.mobs.length + this.droppedItems.length,
      effectiveDpr: Math.round(this.renderer.getPixelRatio() * 100) / 100,
      estimatedMemoryMb,
      storageBackend: getStorageBackend(),
    };
  }

  /**
   * Runs a lightweight 1.8s live render benchmark and returns the recommended quality tier.
   */
  public runQuickBenchmark(): Promise<QualityTier> {
    return new Promise((resolve) => {
      if (this.isSoftwareGl) {
        resolve('low');
        return;
      }
      const start = performance.now();
      let frames = 0;
      const sample = () => {
        if (this.disposed) {
          resolve(this.deviceProfile.detectedTier);
          return;
        }
        frames++;
        const elapsed = performance.now() - start;
        if (elapsed >= 1800) {
          const avgFps = (frames * 1000) / Math.max(1, elapsed);
          if (avgFps >= 54 && this.deviceProfile.hardwareConcurrency >= 6) {
            resolve('high');
          } else if (avgFps >= 34) {
            resolve('medium');
          } else {
            resolve('low');
          }
          return;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  }

  public selectHotbarSlot(index: number): void {
    const clamped = ((index % 9) + 9) % 9;
    if (this.selectedSlot !== clamped) {
      this.selectedSlot = clamped;
      this.selectedItemPopupTimer = 2.0;
      this.updateHeldHandAppearance();
      this.emitHud();
    }
  }

  public updateInventoryFromUi(nextInventory: InventorySlot[], nextArmor: InventorySlot[]): void {
    this.inventory = nextInventory.map((s) => ({ ...s }));
    this.armor = nextArmor.map((s) => ({ ...s }));
    this.updateHeldHandAppearance();
    this.emitHud();
  }

  public updateSettings(next: GameSettings): void {
    const prev = this.settings;
    this.settings = { ...next };
    this.sound.applySettings(next);
    if (this.worldMeta) {
      this.worldMeta.difficulty = next.difficulty;
      this.worldMeta.keepInventory = next.keepInventory;
    }
    if (next.difficulty === 'peaceful') {
      this.mobs.clearHostiles();
    }
    // Reset adaptive offset when user manually changes quality settings
    if (
      prev.qualityPreset !== next.qualityPreset ||
      prev.graphicsPreset !== next.graphicsPreset ||
      prev.renderScale !== next.renderScale ||
      prev.renderDistance !== next.renderDistance ||
      prev.shadows !== next.shadows ||
      prev.bloom !== next.bloom ||
      prev.godRays !== next.godRays ||
      prev.fxaa !== next.fxaa ||
      prev.dofOnInventory !== next.dofOnInventory ||
      prev.frameCap !== next.frameCap ||
      prev.fancyLeaves !== next.fancyLeaves ||
      prev.ambientOcclusion !== next.ambientOcclusion
    ) {
      this.adaptiveQuality.reset();
      this.applyEffectiveQuality();
    }
    this.emitHud();
  }

  public buildSaveData(): SavedWorldData | null {
    if (!this.worldMeta) return null;
    this.worldMeta.lastPlayed = Date.now();
    this.worldMeta.timeOfDay = this.timeOfDay;
    this.worldMeta.weather = this.sky.getWeather();
    return {
      meta: { ...this.worldMeta },
      player: {
        x: this.player.x,
        y: this.player.y,
        z: this.player.z,
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        health: this.health,
        maxHealth: this.maxHealth,
        hunger: this.hunger,
        saturation: this.saturation,
        air: this.air,
        xp: this.xp,
        level: this.level,
        selectedSlot: this.selectedSlot,
        flying: this.player.flying,
        inventory: this.inventory.map((s) => ({ ...s })),
        armor: this.armor.map((s) => ({ ...s })),
      },
      chunkDiffs: this.world.serializeDiffs(),
      chunkMetaDiffs: this.world.serializeMetaDiffs(),
      blockEntities: this.world.serializeBlockEntities(),
    };
  }

  public runCommand(text: string): void {
    if (!this.worldMeta) return;
    if (!text.trim().startsWith('/')) {
      this.pushChat(`<Player> ${text.trim()}`, 'chat');
      return;
    }
    const res = executeSlashCommand(text, {
      setGamemode: (mode: GameMode) => {
        if (!this.worldMeta) return;
        this.worldMeta.mode = mode;
        if (mode === 'survival') this.player.flying = false;
        this.emitHud();
      },
      setTimeOfDay: (t: number) => {
        this.timeOfDay = t;
      },
      setWeather: (w: WeatherType) => {
        this.setWeather(w);
      },
      setDifficulty: (d: Difficulty) => {
        this.setDifficulty(d);
      },
      setKeepInventory: (k: boolean) => {
        this.setKeepInventory(k);
      },
      killPlayer: () => {
        this.damageInvulnTimer = 0;
        this.health = 0;
        this.triggerDeath('Eliminated by command');
      },
      setBlock: (x, y, z, bid) => this.world.setBlock(x, y, z, bid, true),
      getPlayerPos: () => ({ x: this.player.x, y: this.player.y, z: this.player.z }),
      teleport: (x, y, z) => {
        this.player.x = x;
        this.player.y = y;
        this.player.z = z;
        this.player.vx = 0;
        this.player.vy = 0;
        this.player.vz = 0;
        this.player.highestYInAir = y;
      },
      giveItem: (itemId, amount) => {
        addItemToInventory(this.inventory, itemId, amount);
        this.syncInventoryToUi();
        this.updateHeldHandAppearance();
        return true;
      },
      getSeed: () => this.worldMeta?.seed ?? 0,
      getSpawn: () => this.worldMeta?.spawn ?? { x: 2.5, y: 50, z: 2.5 },
    });
    this.pushChat(res.message, res.ok ? 'system' : 'error');
  }

  public getItemIconUrl(itemId: number): string {
    return this.atlas.getItemIconUrl(itemId);
  }

  public requestPointerLock(): void {
    if (!this.pointerLockSupported) return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Headless browsers or sandboxed iframes may reject pointer lock silently
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }

  private pushChat(text: string, type: ChatMessage['type']): void {
    this.cb.onChatMessage({
      id: this.chatIdSeq++,
      text,
      type,
      timestamp: Date.now(),
    });
  }

  private syncInventoryToUi(): void {
    this.cb.onInventorySync(
      this.inventory.map((s) => ({ ...s })),
      this.armor.map((s) => ({ ...s })),
    );
  }

  private clearInputs(): void {
    this.keysHeld.clear();
    this.mouseLeftHeld = false;
    this.mouseRightHeld = false;
    this.dragLooking = false;
    this.jumpJustPressed = false;
    this.doubleTapSprinting = false;
  }

  private updateHeldHandAppearance(): void {
    const slot = this.inventory[this.selectedSlot];
    const mat = this.handMesh.material as THREE.MeshStandardMaterial;
    const headMat = this.toolHeadMesh.material as THREE.MeshStandardMaterial;
    if (isSlotEmpty(slot)) {
      this.handMesh.scale.set(1, 1, 1);
      this.handMesh.position.set(0, 0, 0);
      mat.color.setHex(0xd9a882);
      this.sleeveMesh.visible = true;
      this.toolHeadMesh.visible = false;
    } else if (isBlockId(slot.itemId)) {
      const def = getBlockDef(slot.itemId);
      this.handMesh.scale.set(1.45, 1.45, 0.56);
      this.handMesh.position.set(0, 0, 0);
      mat.color.set(def.mapColor);
      this.sleeveMesh.visible = false;
      this.toolHeadMesh.visible = false;
    } else {
      const def = getItemDef(slot.itemId);
      this.sleeveMesh.visible = false;
      if (def?.toolCategory && def.toolCategory !== 'none') {
        // Composite wooden handle + tightly aligned head along handle axis (fixes axe head offset!)
        this.handMesh.scale.set(0.32, 0.32, 1.12);
        this.handMesh.position.set(0, 0, 0);
        mat.color.setHex(0x7c532c);
        this.toolHeadMesh.visible = true;
        headMat.color.set(def.color);

        // Compute tip along handle's local -Z axis using handMesh rotation
        _v1.set(0, 0, -0.22).applyEuler(this.handMesh.rotation);
        if (def.toolCategory === 'sword') {
          this.toolHeadMesh.scale.set(0.42, 1.85, 0.52);
          this.toolHeadMesh.position.set(_v1.x, _v1.y + 0.08, _v1.z);
        } else if (def.toolCategory === 'pickaxe') {
          this.toolHeadMesh.scale.set(1.65, 0.46, 0.52);
          this.toolHeadMesh.position.set(_v1.x, _v1.y + 0.03, _v1.z);
        } else if (def.toolCategory === 'axe') {
          this.toolHeadMesh.scale.set(0.85, 1.05, 0.65);
          this.toolHeadMesh.position.set(_v1.x - 0.04, _v1.y + 0.03, _v1.z);
        } else if (def.toolCategory === 'hoe') {
          this.toolHeadMesh.scale.set(1.05, 0.42, 0.45);
          this.toolHeadMesh.position.set(_v1.x - 0.04, _v1.y + 0.04, _v1.z);
        } else {
          this.toolHeadMesh.scale.set(0.85, 0.85, 0.5);
          this.toolHeadMesh.position.set(_v1.x, _v1.y + 0.03, _v1.z);
        }
      } else {
        this.handMesh.scale.set(0.7, 0.7, 0.45);
        this.handMesh.position.set(0, 0, 0);
        mat.color.set(def?.color ?? '#d9a882');
        this.toolHeadMesh.visible = false;
      }
    }
  }

  // ─── Event Handlers ────────────────────────────────────────────────────────

  private handleResize(): void {
    const vv = window.visualViewport;
    const w = Math.max(1, this.container.clientWidth || Math.round(vv?.width || window.innerWidth));
    const h = Math.max(1, this.container.clientHeight || Math.round(vv?.height || window.innerHeight));
    const pr = this.computeEffectivePixelRatio();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.postProcess.resize(w, h, pr);
  }

  private handlePointerLockChange(): void {
    const locked = document.pointerLockElement === this.renderer.domElement;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (
      wasLocked &&
      !locked &&
      !this.isTouchModeActive() &&
      this.screenMode === 'playing' &&
      this.activeModal === 'none' &&
      !this.chatOpen
    ) {
      this.pauseGame();
    }
    this.emitHud();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.sound.unlockFromGesture();
    if (this.chatOpen) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (this.screenMode !== 'playing' && this.screenMode !== 'paused') return;

    const code = e.code;
    const kb = this.settings.keyBindings;

    if (code === 'Escape') {
      e.preventDefault();
      if (this.screenMode === 'playing') {
        if (this.activeModal !== 'none') {
          this.setActiveModal('none');
          if (!this.isTouchModeActive()) this.requestPointerLock();
        } else {
          this.pauseGame();
        }
      } else if (this.screenMode === 'paused') {
        this.resumeGame(!this.isTouchModeActive());
      }
      return;
    }

    if (this.screenMode !== 'playing') return;

    if (code === kb.inventory) {
      e.preventDefault();
      if (this.activeModal !== 'none') {
        this.setActiveModal('none');
        if (!this.isTouchModeActive()) this.requestPointerLock();
      } else {
        const modal: ActiveModal = this.worldMeta?.mode === 'creative' ? 'creative' : 'inventory';
        this.setActiveModal(modal);
      }
      return;
    }

    if (this.activeModal !== 'none') return;

    if (code === 'KeyP') {
      e.preventDefault();
      this.pauseGame();
      return;
    }

    if (code === kb.debug) {
      e.preventDefault();
      this.cb.onToggleDebug();
      return;
    }

    if (code === kb.camera) {
      e.preventDefault();
      this.thirdPerson = !this.thirdPerson;
      this.emitHud();
      return;
    }

    if (code === kb.chat || e.key === '/') {
      e.preventDefault();
      this.cb.onOpenChat(e.key === '/');
      return;
    }

    if (code === kb.drop) {
      e.preventDefault();
      this.dropSelectedItem(e.ctrlKey || e.metaKey);
      return;
    }

    if (code.startsWith('Digit')) {
      const n = Number(code.slice(5));
      if (n >= 1 && n <= 9) {
        this.selectHotbarSlot(n - 1);
      }
    }

    if (code === kb.jump && !this.keysHeld.has(kb.jump)) {
      this.jumpJustPressed = true;
      const now = performance.now();
      if (this.worldMeta?.mode === 'creative' && now - this.lastSpaceTap < 300) {
        this.player.flying = !this.player.flying;
        this.player.vy = 0;
        this.lastSpaceTap = 0;
        this.emitHud();
      } else {
        this.lastSpaceTap = now;
      }
    }

    if (code === kb.forward && !this.keysHeld.has(kb.forward)) {
      const now = performance.now();
      if (now - this.lastWTap < 280) {
        this.doubleTapSprinting = true;
      }
      this.lastWTap = now;
    }

    if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
      e.preventDefault();
    }

    this.keysHeld.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysHeld.delete(e.code);
    if (e.code === this.settings.keyBindings.forward) {
      this.doubleTapSprinting = false;
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.screenMode !== 'playing' || this.activeModal !== 'none' || this.chatOpen) return;
    const sens = 0.0022 * this.settings.mouseSensitivity;
    const inv = this.settings.invertY ? 1 : -1;

    if (this.pointerLocked) {
      this.player.yaw -= e.movementX * sens;
      this.player.pitch = THREE.MathUtils.clamp(
        this.player.pitch + e.movementY * sens * inv,
        -Math.PI * 0.49,
        Math.PI * 0.49,
      );
    } else if (this.dragLooking) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.player.yaw -= dx * sens * 1.4;
      this.player.pitch = THREE.MathUtils.clamp(
        this.player.pitch + dy * sens * 1.4 * inv,
        -Math.PI * 0.49,
        Math.PI * 0.49,
      );
    }
  }

  private handleMouseDown(e: MouseEvent): void {
    if (this.screenMode !== 'playing' || this.activeModal !== 'none' || this.chatOpen) return;
    this.sound.unlock();

    if (!this.pointerLocked) {
      this.requestPointerLock();
      this.dragLooking = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }

    if (e.button === 0) {
      this.mouseLeftHeld = true;
      this.triggerPrimaryAction();
    } else if (e.button === 1) {
      // Middle-click pick-block (Creative or pull matching slot in Survival)
      e.preventDefault();
      this.triggerPickBlock();
    } else if (e.button === 2) {
      this.mouseRightHeld = true;
      this.triggerSecondaryAction();
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.mouseLeftHeld = false;
      this.miningTime = 0;
      this.miningProgress = 0;
    } else if (e.button === 2) {
      this.mouseRightHeld = false;
    }
    this.dragLooking = false;
  }

  private handleWheel(e: WheelEvent): void {
    if (this.screenMode !== 'playing' || this.activeModal !== 'none' || this.chatOpen) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    this.selectHotbarSlot(this.selectedSlot + dir);
  }

  // ─── Core Player Actions ───────────────────────────────────────────────────

  private getLookDirection(): { x: number; y: number; z: number } {
    const cosPitch = Math.cos(this.player.pitch);
    return {
      x: -Math.sin(this.player.yaw) * cosPitch,
      y: Math.sin(this.player.pitch),
      z: -Math.cos(this.player.yaw) * cosPitch,
    };
  }

  private getEyePosition(): { x: number; y: number; z: number } {
    const eyeH = this.player.sneaking ? PLAYER_SNEAK_EYE_HEIGHT : PLAYER_EYE_HEIGHT;
    return { x: this.player.x, y: this.player.y + eyeH, z: this.player.z };
  }

  private triggerPickBlock(): void {
    if (!this.currentHit) return;
    const bid = this.currentHit.blockId;
    if (bid <= 0) return;
    const pickId = bid === BlockId.FURNACE_LIT ? BlockId.FURNACE : bid === BlockId.OAK_DOOR_OPEN ? BlockId.OAK_DOOR_CLOSED : bid;

    // Check hotbar first
    const hotbarIdx = this.inventory.slice(0, 9).findIndex((s) => s.itemId === pickId);
    if (hotbarIdx >= 0) {
      this.selectHotbarSlot(hotbarIdx);
      return;
    }
    if (this.worldMeta?.mode === 'creative') {
      this.inventory[this.selectedSlot] = createSlot(pickId, 64);
      this.syncInventoryToUi();
      this.updateHeldHandAppearance();
      this.selectedItemPopupTimer = 1.8;
      this.emitHud();
    }
  }

  private triggerPrimaryAction(): void {
    this.handSwing = 1.0;

    // 1. Mob melee with authentic cooldown scaling, critical hits (falling), and sprint knockback
    const charge = THREE.MathUtils.clamp(1 - this.attackCooldown / ATTACK_COOLDOWN_SEC, 0.25, 1.0);
    const eye = this.getEyePosition();
    const dir = this.getLookDirection();
    const held = this.inventory[this.selectedSlot];
    const itemDef = getItemDef(held.itemId);
    const baseDmg = itemDef?.attackDamage ?? 2;
    const isCrit =
      charge > 0.85 &&
      !this.player.onGround &&
      this.player.vy < -0.2 &&
      !this.player.inWater &&
      !this.player.onLadder &&
      !this.player.sprinting;
    const finalDmg = Math.max(1, baseDmg * (0.2 + 0.8 * charge * charge) * (isCrit ? 1.5 : 1.0));
    const knockBoost = this.player.sprinting ? 1.65 : 1.0;

    const hitMob = this.mobs.tryPlayerAttack(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, finalDmg, 4.0, knockBoost);
    if (hitMob) {
      this.attackCooldown = ATTACK_COOLDOWN_SEC;
      this.hitstopTimer = isCrit ? 0.045 : 0.025;
      this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + (isCrit ? 0.26 : 0.14));
      if (isCrit) {
        this.sound.playCritHit();
        this.spawnParticleBurst(eye.x + dir.x * 2.2, eye.y + dir.y * 2.2, eye.z + dir.z * 2.2, 0xffe478, 12);
      }
      if (this.worldMeta?.mode === 'survival') {
        if (damageSlotDurability(held, 1)) {
          this.sound.playToolBreak();
          this.updateHeldHandAppearance();
        }
        this.syncInventoryToUi();
      }
      return;
    }

    // 2. Creative instant block break
    if (this.worldMeta?.mode === 'creative' && this.currentHit) {
      this.breakBlockAt(this.currentHit.x, this.currentHit.y, this.currentHit.z, false);
    }
  }

  private consumeOneHeldItem(): void {
    if (this.worldMeta?.mode !== 'survival') return;
    const held = this.inventory[this.selectedSlot];
    held.count -= 1;
    if (held.count <= 0) this.inventory[this.selectedSlot] = emptySlot();
    this.syncInventoryToUi();
    this.updateHeldHandAppearance();
  }

  private wearHeldTool(amount = 1): void {
    if (this.worldMeta?.mode !== 'survival') return;
    const held = this.inventory[this.selectedSlot];
    if (damageSlotDurability(held, amount)) {
      this.sound.playToolBreak();
      this.updateHeldHandAppearance();
    }
    this.syncInventoryToUi();
  }

  private triggerSecondaryAction(): void {
    if (this.placeCooldown > 0) return;
    this.placeCooldown = 0.22;
    this.handSwing = 0.8;

    const held = this.inventory[this.selectedSlot];
    const itemDef = getItemDef(held.itemId);
    const eye = this.getEyePosition();
    const dir = this.getLookDirection();

    // 0. Interact with passive mobs (shearing sheep, milking cows, breeding animals)
    if (!isSlotEmpty(held)) {
      const mobAct = this.mobs.tryPlayerInteract(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, held.itemId);
      if (mobAct.handled) {
        if (mobAct.action === 'shear') {
          this.sound.playShears();
          this.wearHeldTool(1);
        } else if (mobAct.action === 'milk') {
          this.sound.playBucket(false);
          if (this.worldMeta?.mode === 'survival') {
            this.inventory[this.selectedSlot] = createSlot(ItemId.MILK_BUCKET, 1);
            this.syncInventoryToUi();
            this.updateHeldHandAppearance();
          }
        } else if (mobAct.action === 'breed') {
          this.consumeOneHeldItem();
        }
        return;
      }
    }

    // 1. Interact with targeted functional block
    if (this.currentHit && !this.player.sneaking) {
      const hitBlock = this.currentHit.blockId;
      const { x, y, z } = this.currentHit;
      if (hitBlock === BlockId.CRAFTING_TABLE) {
        this.sound.playClick();
        this.setActiveModal('crafting_table');
        return;
      }
      if (hitBlock === BlockId.FURNACE || hitBlock === BlockId.FURNACE_LIT) {
        this.sound.playClick();
        this.world.getOrCreateFurnace(x, y, z);
        this.setActiveModal('furnace', { x, y, z });
        return;
      }
      if (hitBlock === BlockId.CHEST) {
        this.sound.playClick();
        this.world.getOrCreateChest(x, y, z);
        this.setActiveModal('chest', { x, y, z });
        return;
      }
      if (hitBlock === BlockId.OAK_DOOR_CLOSED || hitBlock === BlockId.OAK_DOOR_OPEN) {
        const next = hitBlock === BlockId.OAK_DOOR_CLOSED ? BlockId.OAK_DOOR_OPEN : BlockId.OAK_DOOR_CLOSED;
        const m = this.world.getMeta(x, y, z);
        this.world.setBlockWithMeta(x, y, z, next, m, true, true);
        // Toggle coupled top/bottom half of 2-block door
        const above = this.world.getBlock(x, y + 1, z);
        const below = this.world.getBlock(x, y - 1, z);
        if (above === BlockId.OAK_DOOR_CLOSED || above === BlockId.OAK_DOOR_OPEN) {
          this.world.setBlockWithMeta(x, y + 1, z, next, this.world.getMeta(x, y + 1, z), true, true);
        } else if (below === BlockId.OAK_DOOR_CLOSED || below === BlockId.OAK_DOOR_OPEN) {
          this.world.setBlockWithMeta(x, y - 1, z, next, this.world.getMeta(x, y - 1, z), true, true);
        }
        this.sound.playBlockPlace('wood');
        return;
      }
      if (hitBlock === BlockId.OAK_FENCE_GATE) {
        const curMeta = this.world.getMeta(x, y, z);
        this.world.setBlockWithMeta(x, y, z, BlockId.OAK_FENCE_GATE, curMeta ^ 4, true, true);
        this.sound.playBlockPlace('wood');
        return;
      }
      if (hitBlock === BlockId.TNT) {
        this.world.igniteTnt(x, y, z);
        this.sound.playCreeperHiss();
        return;
      }
      if (hitBlock === BlockId.BED) {
        if (this.worldMeta) {
          this.worldMeta.respawnPoint = { x: x + 0.5, y: y + 1.05, z: z + 0.5 };
        }
        const angle = this.timeOfDay * Math.PI * 2;
        const isNightOrStorm = Math.sin(angle) < 0.02 || this.sky.getWeather() === 'thunder';
        if (isNightOrStorm) {
          this.timeOfDay = 0.08;
          this.dayCount += 1;
          this.sky.setWeather('clear');
          this.pushChat('Respawn point set. Slept through the night!', 'system');
        } else {
          this.pushChat('Respawn point set! You can sleep at night or during storms.', 'system');
        }
        this.emitHud();
        return;
      }
    }

    // 2. Tool & item block-target actions (Hoe, Flint & Steel, Bone Meal, Crop Planting, Buckets)
    if (this.currentHit && !isSlotEmpty(held)) {
      const { x, y, z, placeX, placeY, placeZ, blockId } = this.currentHit;

      // Hoe tills Grass / Dirt into Farmland
      if (itemDef?.toolCategory === 'hoe' && (blockId === BlockId.GRASS || blockId === BlockId.DIRT)) {
        if (this.world.getBlock(x, y + 1, z) === BlockId.AIR) {
          this.world.setBlockWithMeta(x, y, z, BlockId.FARMLAND, 0, true, true);
          this.sound.playBlockPlace('grass');
          this.wearHeldTool(1);
          return;
        }
      }

      // Flint & Steel ignites TNT or places Fire
      if (held.itemId === ItemId.FLINT_AND_STEEL) {
        if (blockId === BlockId.TNT) {
          this.world.igniteTnt(x, y, z);
          this.sound.playFlintAndSteel();
          this.wearHeldTool(1);
          return;
        }
        if (this.world.getBlock(placeX, placeY, placeZ) === BlockId.AIR) {
          this.world.setBlockWithMeta(placeX, placeY, placeZ, BlockId.FIRE, 0, true, true);
          this.sound.playFlintAndSteel();
          this.wearHeldTool(1);
          return;
        }
      }

      // Bone Meal accelerates crops & saplings
      if (held.itemId === ItemId.BONE_MEAL) {
        if (blockId === BlockId.WHEAT_CROP || blockId === BlockId.CARROT_CROP || blockId === BlockId.POTATO_CROP) {
          const stage = this.world.getMeta(x, y, z) & 7;
          if (stage < 7) {
            const nextStage = Math.min(7, stage + 2 + Math.floor(Math.random() * 3));
            this.world.setBlockWithMeta(x, y, z, blockId, nextStage, true, true);
            this.spawnParticleBurst(x + 0.5, y + 0.4, z + 0.5, 0x76e060, 10);
            this.sound.playBlockPlace('grass');
            this.consumeOneHeldItem();
            return;
          }
        }
        if (blockId === BlockId.OAK_SAPLING || blockId === BlockId.BIRCH_SAPLING || blockId === BlockId.SPRUCE_SAPLING) {
          growTreeInWorld(
            (wx, wy, wz) => this.world.getBlock(wx, wy, wz),
            (wx, wy, wz, b) => {
              this.world.setBlockWithMeta(wx, wy, wz, b, 0, true, true);
            },
            x,
            y,
            z,
            blockId,
          );
          this.spawnParticleBurst(x + 0.5, y + 1.5, z + 0.5, 0x76e060, 14);
          this.sound.playBlockPlace('grass');
          this.consumeOneHeldItem();
          return;
        }
      }

      // Planting crops on Farmland
      if (
        (held.itemId === ItemId.WHEAT_SEEDS || held.itemId === ItemId.CARROT || held.itemId === ItemId.POTATO) &&
        (blockId === BlockId.FARMLAND || blockId === BlockId.FARMLAND_WET) &&
        this.world.getBlock(x, y + 1, z) === BlockId.AIR
      ) {
        const cropId =
          held.itemId === ItemId.WHEAT_SEEDS
            ? BlockId.WHEAT_CROP
            : held.itemId === ItemId.CARROT
            ? BlockId.CARROT_CROP
            : BlockId.POTATO_CROP;
        this.world.setBlockWithMeta(x, y + 1, z, cropId, 0, true, true);
        this.sound.playBlockPlace('grass');
        this.consumeOneHeldItem();
        return;
      }

      // Empty Bucket scoops Water or Lava source block along ray
      if (held.itemId === ItemId.BUCKET) {
        const fluidHit = this.findFluidAlongLook(5.0);
        if (fluidHit) {
          const { fx, fy, fz, fbid } = fluidHit;
          this.world.setBlockWithMeta(fx, fy, fz, BlockId.AIR, 0, true, true);
          this.sound.playBucket(false);
          if (this.worldMeta?.mode === 'survival') {
            this.inventory[this.selectedSlot] = createSlot(
              fbid === BlockId.WATER ? ItemId.WATER_BUCKET : ItemId.LAVA_BUCKET,
              1,
            );
            this.syncInventoryToUi();
            this.updateHeldHandAppearance();
          }
          return;
        }
      }

      // Water / Lava Bucket empties source fluid
      if (held.itemId === ItemId.WATER_BUCKET || held.itemId === ItemId.LAVA_BUCKET) {
        const targetFluid = held.itemId === ItemId.WATER_BUCKET ? BlockId.WATER : BlockId.LAVA;
        const existing = this.world.getBlock(placeX, placeY, placeZ);
        if (existing === BlockId.AIR || existing === BlockId.WATER || existing === BlockId.LAVA || existing === BlockId.TALL_GRASS) {
          this.world.setBlockWithMeta(placeX, placeY, placeZ, targetFluid, 0, true, true);
          this.sound.playBucket(true);
          if (this.worldMeta?.mode === 'survival') {
            this.inventory[this.selectedSlot] = createSlot(ItemId.BUCKET, 1);
            this.syncInventoryToUi();
            this.updateHeldHandAppearance();
          }
          return;
        }
      }
    }

    // 3. Drink Milk Bucket (extinguishes fire)
    if (held.itemId === ItemId.MILK_BUCKET) {
      this.onFireTimer = 0;
      this.sound.playEat();
      if (this.worldMeta?.mode === 'survival') {
        this.inventory[this.selectedSlot] = createSlot(ItemId.BUCKET, 1);
        this.syncInventoryToUi();
        this.updateHeldHandAppearance();
      }
      this.emitHud();
      return;
    }

    // 4. Eat food if holding edible item
    if (itemDef?.foodRestore && (this.hunger < 20 || this.health < this.maxHealth || held.itemId === ItemId.GOLDEN_APPLE)) {
      this.hunger = Math.min(20, this.hunger + itemDef.foodRestore);
      this.saturation = Math.min(20, this.saturation + (itemDef.saturationRestore ?? 2));
      if (held.itemId === ItemId.GOLDEN_APPLE) {
        this.health = Math.min(this.maxHealth, this.health + 6);
      }
      this.sound.playEat();
      if (this.worldMeta?.mode === 'survival') {
        if (held.itemId === ItemId.MUSHROOM_STEW) {
          this.inventory[this.selectedSlot] = createSlot(ItemId.BOWL, 1);
          this.syncInventoryToUi();
          this.updateHeldHandAppearance();
        } else {
          this.consumeOneHeldItem();
        }
      }
      this.emitHud();
      return;
    }

    // 5. Shoot bow
    if (held.itemId === ItemId.BOW) {
      const arrowIdx = this.inventory.findIndex((s) => s.itemId === ItemId.ARROW && s.count > 0);
      if (this.worldMeta?.mode === 'creative' || arrowIdx >= 0) {
        this.mobs.shootArrow(
          eye.x + dir.x * 0.6,
          eye.y + dir.y * 0.6,
          eye.z + dir.z * 0.6,
          dir.x,
          dir.y + 0.06,
          dir.z,
          26,
          true,
        );
        this.sound.playBowShoot();
        if (this.worldMeta?.mode === 'survival' && arrowIdx >= 0) {
          this.inventory[arrowIdx].count -= 1;
          if (this.inventory[arrowIdx].count <= 0) this.inventory[arrowIdx] = emptySlot();
          this.wearHeldTool(1);
        }
        return;
      }
    }

    // 6. Place held block with authentic directional metadata & multi-block logic
    if (this.currentHit && !isSlotEmpty(held) && isBlockId(held.itemId)) {
      const { x, y, z, placeX, placeY, placeZ, nx: normalX, ny: normalY, nz: normalZ, blockId: hitBlockId } = this.currentHit;
      const placeId = held.itemId;
      const placeDef = getBlockDef(placeId);

      // Double-slab merging when clicking on an existing single matching slab!
      if (placeDef.shape === 'slab' && hitBlockId === placeId && (this.world.getMeta(x, y, z) & 3) < 2) {
        this.world.setBlockWithMeta(x, y, z, placeId, 2, true, true);
        this.sound.playBlockPlace(placeDef.sound);
        this.consumeOneHeldItem();
        return;
      }

      if (placeDef.solid && blockIntersectsPlayer(placeX, placeY, placeZ, this.player)) {
        return;
      }
      const existing = this.world.getBlock(placeX, placeY, placeZ);
      const replaceable =
        existing === BlockId.AIR ||
        existing === BlockId.WATER ||
        existing === BlockId.LAVA ||
        existing === BlockId.TALL_GRASS ||
        existing === BlockId.SNOW_LAYER ||
        existing === BlockId.FIRE;
      if (!replaceable) return;

      const facing = yawToCardinalFacing(this.player.yaw);

      // 2-block Door placement
      if (placeId === BlockId.OAK_DOOR_CLOSED) {
        if (this.world.getBlock(placeX, placeY + 1, placeZ) !== BlockId.AIR) return;
        this.world.setBlockWithMeta(placeX, placeY, placeZ, BlockId.OAK_DOOR_CLOSED, facing, true, true);
        this.world.setBlockWithMeta(placeX, placeY + 1, placeZ, BlockId.OAK_DOOR_CLOSED, facing | 8, true, true);
        this.sound.playBlockPlace(placeDef.sound);
        this.consumeOneHeldItem();
        return;
      }

      // 2-block Bed placement (foot at placeX/Z, head 1 block ahead)
      if (placeId === BlockId.BED) {
        const [ox, oz] = facingOffset(facing);
        if (this.world.getBlock(placeX + ox, placeY, placeZ + oz) !== BlockId.AIR) return;
        this.world.setBlockWithMeta(placeX, placeY, placeZ, BlockId.BED, facing, true, true);
        this.world.setBlockWithMeta(placeX + ox, placeY, placeZ + oz, BlockId.BED, facing | 4, true, true);
        this.sound.playBlockPlace(placeDef.sound);
        this.consumeOneHeldItem();
        return;
      }

      // Compute block state metadata
      let meta = 0;
      if (placeId === BlockId.OAK_LOG || placeId === BlockId.BIRCH_LOG || placeId === BlockId.SPRUCE_LOG) {
        if (Math.abs(normalX) > 0.5) meta = 1;
        else if (Math.abs(normalZ) > 0.5) meta = 2;
        else meta = 0;
      } else if (placeId === BlockId.TORCH) {
        if (normalY > 0.5) meta = 0; // floor torch
        else if (normalX > 0.5) meta = 1;
        else if (normalX < -0.5) meta = 2;
        else if (normalZ > 0.5) meta = 3;
        else if (normalZ < -0.5) meta = 4;
        else return; // cannot place torch on ceiling
      } else if (
        placeDef.shape === 'stairs' ||
        placeDef.shape === 'ladder' ||
        placeDef.shape === 'sign' ||
        placeDef.shape === 'fence_gate' ||
        placeDef.shape === 'chest' ||
        placeId === BlockId.FURNACE
      ) {
        meta = facing;
      }

      if (this.world.setBlockWithMeta(placeX, placeY, placeZ, placeId, meta, true, true)) {
        this.sound.playBlockPlace(placeDef.sound);
        this.consumeOneHeldItem();
      }
    }
  }

  private findFluidAlongLook(maxDist: number): { fx: number; fy: number; fz: number; fbid: number } | null {
    const eye = this.getEyePosition();
    const dir = this.getLookDirection();
    for (let d = 0.4; d <= maxDist; d += 0.2) {
      const fx = Math.floor(eye.x + dir.x * d);
      const fy = Math.floor(eye.y + dir.y * d);
      const fz = Math.floor(eye.z + dir.z * d);
      const bid = this.world.getBlock(fx, fy, fz);
      if ((bid === BlockId.WATER || bid === BlockId.LAVA) && (this.world.getMeta(fx, fy, fz) & 15) === 0) {
        return { fx, fy, fz, fbid: bid };
      }
      if (bid !== BlockId.AIR && getBlockDef(bid).solid) return null;
    }
    return null;
  }

  private breakBlockAt(x: number, y: number, z: number, dropLoot: boolean): void {
    const bid = this.world.getBlock(x, y, z);
    if (bid === BlockId.AIR) return;
    const def = getBlockDef(bid);
    if (def.hardness < 0 && this.worldMeta?.mode !== 'creative') return;

    const meta = this.world.getMeta(x, y, z);
    this.world.setBlockWithMeta(x, y, z, BlockId.AIR, 0, true, true);

    // Clean up coupled 2-block Doors & Beds
    if (bid === BlockId.OAK_DOOR_CLOSED || bid === BlockId.OAK_DOOR_OPEN) {
      const above = this.world.getBlock(x, y + 1, z);
      const below = this.world.getBlock(x, y - 1, z);
      if (above === BlockId.OAK_DOOR_CLOSED || above === BlockId.OAK_DOOR_OPEN) {
        this.world.setBlockWithMeta(x, y + 1, z, BlockId.AIR, 0, true, true);
      } else if (below === BlockId.OAK_DOOR_CLOSED || below === BlockId.OAK_DOOR_OPEN) {
        this.world.setBlockWithMeta(x, y - 1, z, BlockId.AIR, 0, true, true);
      }
    } else if (bid === BlockId.BED) {
      const [ox, oz] = facingOffset(meta & 3);
      const isHead = (meta & 4) !== 0;
      const px = isHead ? x - ox : x + ox;
      const pz = isHead ? z - oz : z + oz;
      if (this.world.getBlock(px, y, pz) === BlockId.BED) {
        this.world.setBlockWithMeta(px, y, pz, BlockId.AIR, 0, true, true);
      }
    }

    this.sound.playBlockBreak(def.sound);
    _tmpColor.set(def.mapColor);
    this.spawnParticleBurst(x + 0.5, y + 0.5, z + 0.5, _tmpColor.getHex(), 12);

    if (dropLoot) {
      const held = this.inventory[this.selectedSlot];
      const drops = getBlockDrops(bid, meta, held.itemId);
      for (const d of drops) {
        this.spawnDroppedItem(x + 0.5, y + 0.4, z + 0.5, d.itemId, d.count);
      }
      if (bid === BlockId.COAL_ORE || bid === BlockId.DIAMOND_ORE || bid === BlockId.MONSTER_SPAWNER) {
        this.addXp(bid === BlockId.DIAMOND_ORE ? 8 : bid === BlockId.MONSTER_SPAWNER ? 12 : 3);
      }
      this.wearHeldTool(1);
      this.hungerExhaustion += 0.08;
    }
  }

  private dropSelectedItem(dropFullStack = false): void {
    const slot = this.inventory[this.selectedSlot];
    if (isSlotEmpty(slot)) return;
    const dropCount = dropFullStack ? slot.count : 1;
    const eye = this.getEyePosition();
    const dir = this.getLookDirection();
    const drop = this.spawnDroppedItem(
      eye.x + dir.x * 0.9,
      eye.y - 0.15,
      eye.z + dir.z * 0.9,
      slot.itemId,
      dropCount,
      slot.durability,
      1.1,
    );
    drop.vx = dir.x * 5.2;
    drop.vy = dir.y * 3.5 + 2.2;
    drop.vz = dir.z * 5.2;

    if (this.worldMeta?.mode === 'survival') {
      slot.count -= dropCount;
      if (slot.count <= 0) this.inventory[this.selectedSlot] = emptySlot();
      this.syncInventoryToUi();
      this.updateHeldHandAppearance();
    }
  }

  public spawnDroppedItem(
    x: number,
    y: number,
    z: number,
    itemId: number,
    count: number,
    durability?: number,
    pickupDelay = 0.25,
  ): DroppedItem {
    // Merge into an existing matching nearby drop when stackable
    const maxStack = getMaxStackSize(itemId);
    if (maxStack > 1 && durability === undefined) {
      for (const existing of this.droppedItems) {
        if (existing.itemId === itemId && existing.count < maxStack) {
          const d = Math.hypot(existing.x - x, existing.y - y, existing.z - z);
          if (d < 1.5) {
            const add = Math.min(maxStack - existing.count, count);
            existing.count += add;
            count -= add;
            if (count <= 0) return existing;
          }
        }
      }
    }

    const colorHex = isBlockId(itemId)
      ? getBlockDef(itemId).mapColor
      : getItemDef(itemId)?.color ?? '#cccccc';
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.58, metalness: 0.08 });
    const mesh = new THREE.Mesh(this.dropGeo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = this.effectiveQuality.shadows;
    this.scene.add(mesh);
    const item: DroppedItem = {
      id: this.nextDropId++,
      itemId,
      count,
      durability,
      x,
      y,
      z,
      vx: (Math.random() - 0.5) * 2.4,
      vy: 2.8 + Math.random() * 1.4,
      vz: (Math.random() - 0.5) * 2.4,
      age: 0,
      pickupDelay,
      mesh,
    };
    this.droppedItems.push(item);
    return item;
  }

  private clearDroppedItems(): void {
    for (const d of this.droppedItems) {
      this.scene.remove(d.mesh);
      (d.mesh.material as THREE.Material).dispose();
    }
    this.droppedItems.length = 0;
  }

  private handleExplosion(x: number, y: number, z: number, radius: number): void {
    this.sound.playExplosion();
    this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.75);
    this.hitstopTimer = 0.045;

    const destroyed = this.world.explode(x, y, z, radius);
    this.spawnParticleBurst(x, y, z, 0xffaa33, 24);
    this.spawnParticleBurst(x, y, z, 0x555860, 20);

    for (let i = 0; i < destroyed.length; i += 3) {
      const b = destroyed[i];
      const def = getBlockDef(b.blockId);
      if (def.dropId > 0) {
        this.spawnDroppedItem(b.x + 0.5, b.y + 0.5, b.z + 0.5, def.dropId, 1);
      }
    }

    const dist = Math.hypot(this.player.x - x, this.player.y + 0.9 - y, this.player.z - z);
    if (dist < radius * 1.65) {
      const dmg = Math.max(2, Math.round((1 - dist / (radius * 1.65)) * 15));
      this.damagePlayer(dmg, this.player.x - x, this.player.z - z, 'Caught in an explosion');
    }

    for (const mob of this.mobs.mobs) {
      const md = Math.hypot(mob.x - x, mob.y - y, mob.z - z);
      if (md < radius * 1.5) {
        this.mobs.damageMob(mob, Math.round((1 - md / (radius * 1.5)) * 18), mob.x - x, mob.z - z);
      }
    }
  }

  private damagePlayer(rawAmount: number, knockX: number, knockZ: number, reason: string): void {
    if (this.worldMeta?.mode === 'creative' || this.screenMode !== 'playing') return;
    if (this.damageInvulnTimer > 0) return;

    const finalDmg = applyArmorDamageReduction(rawAmount, this.armor);
    this.health = Math.max(0, this.health - finalDmg);
    this.damageInvulnTimer = 0.55;
    this.damageFlash = 1.0;
    this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.42);
    this.sound.playHurt();

    const kn = Math.hypot(knockX, knockZ);
    if (kn > 0.01) {
      this.player.vx += (knockX / kn) * 6.5;
      this.player.vz += (knockZ / kn) * 6.5;
      this.player.vy = Math.max(this.player.vy, 4.2);
    }

    this.syncInventoryToUi();
    this.emitHud();

    if (this.health <= 0) {
      this.triggerDeath(reason);
    }
  }

  private triggerDeath(reason: string): void {
    // Drop inventory & armor in Survival unless keepInventory is enabled
    if (this.worldMeta?.mode === 'survival' && !this.getKeepInventory()) {
      for (let i = 0; i < this.inventory.length; i++) {
        const s = this.inventory[i];
        if (!isSlotEmpty(s)) {
          this.spawnDroppedItem(
            this.player.x + (Math.random() - 0.5) * 1.4,
            this.player.y + 0.6,
            this.player.z + (Math.random() - 0.5) * 1.4,
            s.itemId,
            s.count,
            s.durability,
            0.6,
          );
          this.inventory[i] = emptySlot();
        }
      }
      for (let i = 0; i < this.armor.length; i++) {
        const s = this.armor[i];
        if (!isSlotEmpty(s)) {
          this.spawnDroppedItem(this.player.x, this.player.y + 0.8, this.player.z, s.itemId, 1, s.durability, 0.6);
          this.armor[i] = emptySlot();
        }
      }
      this.xp = 0;
      this.level = 0;
      this.syncInventoryToUi();
    }

    this.onFireTimer = 0;
    this.screenMode = 'dead';
    this.activeModal = 'none';
    this.clearInputs();
    this.exitPointerLock();
    this.cb.onDeath(reason);
  }

  private addXp(amount: number): void {
    this.xp += amount;
    const needed = 15 + this.level * 8;
    if (this.xp >= needed) {
      this.xp -= needed;
      this.level += 1;
      this.sound.playLevelUp();
    }
  }

  private spawnParticleBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    gravity = 16,
    speedScale = 1.0,
  ): void {
    const scaledCount = count > 0 ? Math.max(1, Math.round(count * this.effectiveQuality.particleMultiplier)) : 0;
    for (let i = 0; i < scaledCount; i++) {
      const idx = this.particleCursor;
      const p = this.particles[idx];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.4;
      p.y = y + (Math.random() - 0.5) * 0.4;
      p.z = z + (Math.random() - 0.5) * 0.4;
      p.vx = (Math.random() - 0.5) * 5.2 * speedScale;
      p.vy = (1.6 + Math.random() * 4.0) * speedScale;
      p.vz = (Math.random() - 0.5) * 5.2 * speedScale;
      p.gravity = gravity;
      p.life = 0;
      p.maxLife = 0.4 + Math.random() * 0.45;
      p.scale = 0.65 + Math.random() * 0.7;
      p.color.setHex(colorHex);
      this.particleMesh.setColorAt(idx, p.color);
    }
    if (scaledCount > 0 && this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private emitAmbientTorchParticles(dt: number): void {
    this.ambientParticleTimer += dt;
    if (this.ambientParticleTimer < 0.25) return;
    this.ambientParticleTimer = 0;

    const px = Math.floor(this.player.x);
    const py = Math.floor(this.player.y);
    const pz = Math.floor(this.player.z);

    // Sample a few nearby offsets for torches/fire/lit furnaces
    for (let i = 0; i < 10; i++) {
      const wx = px + Math.floor((Math.random() - 0.5) * 14);
      const wy = py + Math.floor((Math.random() - 0.5) * 8);
      const wz = pz + Math.floor((Math.random() - 0.5) * 14);
      const bid = this.world.getBlock(wx, wy, wz);
      if (bid === BlockId.TORCH) {
        this.spawnParticleBurst(wx + 0.5, wy + 0.72, wz + 0.5, 0xffaa2b, 1, -1.8, 0.14);
        this.spawnParticleBurst(wx + 0.5, wy + 0.78, wz + 0.5, 0x555860, 1, -2.5, 0.12);
      } else if (bid === BlockId.FIRE || bid === BlockId.FURNACE_LIT) {
        this.spawnParticleBurst(wx + 0.5, wy + 0.6, wz + 0.5, 0xff6e1a, 2, -2.2, 0.18);
      }
    }
  }

  // ─── Main Simulation & Render Loop ─────────────────────────────────────────

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick(): void {
    if (this.disposed || this.tabHidden || this.contextLost) return;
    const now = performance.now();

    // Respect user/battery frame rate cap (30 / 60 / Unlimited) on hardware GPUs
    const cap = this.effectiveQuality.effectiveFrameCap;
    if (!this.isSoftwareGl && cap > 0 && this.lastRenderTime > 0) {
      const minInterval = 1000 / cap - 1.2;
      if (now - this.lastRenderTime < minInterval) {
        this.scheduleNextFrame();
        return;
      }
    }
    this.lastRenderTime = now;

    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(0.1, Math.max(0.001, rawDt));
    this.elapsedSeconds += dt;
    this.frameTimeMs = this.frameTimeMs * 0.85 + Math.min(100, rawDt * 1000) * 0.15;

    // Advance GPU shader time (water waves, lava flow, wind sway)
    this.world.shaderUniforms.uTime.value = this.elapsedSeconds;

    // Rolling FPS counter & Adaptive Quality controller (with hysteresis in Auto mode)
    this.fpsSamples++;
    this.fpsTimer += rawDt;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.fpsSamples / this.fpsTimer);
      this.fpsSamples = 0;
      this.fpsTimer = 0;
    }

    if (this.screenMode === 'playing') {
      if (this.adaptiveQuality.sample(this.currentFps, dt, this.settings.qualityPreset === 'auto')) {
        this.applyEffectiveQuality();
        this.cb.onToast?.(`Quality adjusted to ${this.effectiveQuality.tierName}`, 'info');
      }
    }

    if (
      this.screenMode === 'menu' ||
      this.screenMode === 'new_world' ||
      this.screenMode === 'load_world' ||
      this.screenMode === 'settings' ||
      this.screenMode === 'controls' ||
      this.screenMode === 'about'
    ) {
      this.stepMenuPanorama(dt);
    } else if (this.screenMode === 'loading') {
      this.stepLoading(dt);
    } else if (this.screenMode === 'playing') {
      // Fixed-timestep physics & simulation (60 Hz) so speed is identical on 30, 60, 120, and 144 Hz displays!
      const FIXED_DT = 1 / 60;
      this.physicsAccum = Math.min(0.1, this.physicsAccum + dt);
      let substeps = 0;
      while (this.physicsAccum >= FIXED_DT && substeps < 4) {
        this.stepGameplay(FIXED_DT, substeps === 0);
        this.physicsAccum -= FIXED_DT;
        substeps++;
      }
      if (substeps === 0) {
        // High-refresh-rate display (> 60 Hz): keep camera & look responsive between fixed physics ticks
        this.updateCameraRig(dt);
      }
    }

    const blurMenu = this.settings.dofOnInventory && this.screenMode === 'playing' && this.activeModal !== 'none';
    this.postProcess.render(this.elapsedSeconds, this.screenMode === 'playing' && this.player.eyeInWater, blurMenu);
    this.scheduleNextFrame();
  }

  private stepMenuPanorama(dt: number): void {
    this.world.update(dt, 4.0, this.loadingSpawn.x, this.loadingSpawn.z);
    this.panoramaAngle += dt * 0.11;
    const cx = this.loadingSpawn.x;
    const cy = this.loadingSpawn.y + 11;
    const cz = this.loadingSpawn.z;
    const radius = 22;
    this.camera.position.set(
      cx + Math.cos(this.panoramaAngle) * radius,
      cy + Math.sin(this.panoramaAngle * 0.7) * 2.5,
      cz + Math.sin(this.panoramaAngle) * radius,
    );
    this.camera.lookAt(cx, this.loadingSpawn.y + 1.5, cz);
    const skyRes = this.sky.update(this.scene, this.timeOfDay, cx, cy, cz, 5, false, dt, 'plains', this.world.shaderUniforms);
    this.world.currentDaylight = skyRes.daylight;
  }

  private stepLoading(dt: number): void {
    this.world.update(dt, 8.0, this.loadingSpawn.x, this.loadingSpawn.z);
    const initRadius = Math.min(3, this.effectiveQuality.renderDistance);
    const status = this.world.ensureChunksAround(this.loadingSpawn.x, this.loadingSpawn.z, initRadius, 8);
    const progress = Math.min(1, status.loadedInRing / Math.max(1, this.loadingTargetChunks));
    this.cb.onLoadingProgress(progress, progress > 0.7 ? 'Finalizing chunks...' : 'Generating terrain...');

    if (status.loadedInRing >= Math.min(9, this.loadingTargetChunks) || progress >= 0.85) {
      this.ensureSafeVerticalPosition();
      // Seed initial living passive wildlife so meadows & forests are immediately alive!
      if (this.mobs.mobs.length === 0) {
        this.mobs.seedInitialPassiveMobs(this.player.x, this.player.y, this.player.z, 6);
      }
      this.screenMode = 'playing';
      this.handGroup.visible = !this.thirdPerson;
      this.updateHeldHandAppearance();
      this.cb.onScreenChange('playing');
      this.emitHud();
    }
  }

  private stepGameplay(dt: number, doChunkWork = true): void {
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    this.cameraShakeTrauma = Math.max(0, this.cameraShakeTrauma - dt * 2.6);
    this.damageInvulnTimer = Math.max(0, this.damageInvulnTimer - dt);
    this.placeCooldown = Math.max(0, this.placeCooldown - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.selectedItemPopupTimer = Math.max(0, this.selectedItemPopupTimer - dt);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    // Day/night clock
    const prevTime = this.timeOfDay;
    this.timeOfDay = (this.timeOfDay + dt / DAY_LENGTH_SECONDS) % 1;
    if (this.timeOfDay < prevTime) {
      this.dayCount += 1;
    }

    // Stream chunks around player with camera-forward priority & tier-specific frame upload budget
    if (doChunkWork) {
      const look = this.getLookDirection();
      this.world.ensureChunksAround(
        this.player.x,
        this.player.z,
        this.effectiveQuality.renderDistance,
        this.isSoftwareGl ? 2 : this.effectiveQuality.tier === 'low' ? 2 : 4,
        look.x,
        look.z,
      );
      this.world.update(dt, this.effectiveQuality.meshBudgetMs, this.player.x, this.player.z);
    }

    // Poll Gamepad API (Xbox / PlayStation / Switch Pro)
    const rawPads = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : null;
    const gp = pollGamepadInput(rawPads, this.gamepadPrev);
    if (gp.connected) {
      if (gp.pausePressed) {
        this.pauseGame();
        return;
      }
      if (gp.inventoryPressed) {
        if (this.activeModal !== 'none') {
          this.setActiveModal('none');
        } else {
          this.setActiveModal(this.worldMeta?.mode === 'creative' ? 'creative' : 'inventory');
        }
      }
      if (gp.cameraPressed && this.activeModal === 'none') {
        this.thirdPerson = !this.thirdPerson;
        this.emitHud();
      }
      if (gp.hotbarDelta !== 0 && this.activeModal === 'none') {
        this.selectHotbarSlot(this.selectedSlot + gp.hotbarDelta);
      }
      if (this.activeModal === 'none' && !this.chatOpen && (gp.lookX !== 0 || gp.lookY !== 0)) {
        const gpSens = 2.6 * this.settings.mouseSensitivity * dt;
        const inv = this.settings.invertY ? 1 : -1;
        this.player.yaw -= gp.lookX * gpSens;
        this.player.pitch = THREE.MathUtils.clamp(
          this.player.pitch + gp.lookY * gpSens * inv,
          -Math.PI * 0.49,
          Math.PI * 0.49,
        );
      }
      if (gp.jump && !this.gamepadJumpWasHeld) {
        this.jumpJustPressed = true;
      }
      this.gamepadJumpWasHeld = gp.jump;
    } else {
      this.gamepadJumpWasHeld = false;
    }

    // Gather movement inputs (custom KeyBindings + Touch + Gamepad)
    const controlsActive = this.activeModal === 'none' && !this.chatOpen;
    const kb = this.settings.keyBindings;
    let forward = 0;
    let strafe = 0;
    if (controlsActive) {
      if (this.keysHeld.has(kb.forward) || this.keysHeld.has('ArrowUp')) forward += 1;
      if (this.keysHeld.has(kb.backward) || this.keysHeld.has('ArrowDown')) forward -= 1;
      if (this.keysHeld.has(kb.right) || this.keysHeld.has('ArrowRight')) strafe += 1;
      if (this.keysHeld.has(kb.left) || this.keysHeld.has('ArrowLeft')) strafe -= 1;
      forward += this.mobileInput.moveY + gp.moveY;
      strafe += this.mobileInput.moveX + gp.moveX;
    }

    const sprintHeld =
      controlsActive &&
      (this.keysHeld.has(kb.sprint) ||
        this.keysHeld.has('ControlRight') ||
        this.doubleTapSprinting ||
        this.mobileInput.sprint ||
        gp.sprint) &&
      (this.worldMeta?.mode === 'creative' || this.hunger > 6);

    const physRes = stepPlayerPhysics(
      this.player,
      {
        forward: THREE.MathUtils.clamp(forward, -1, 1),
        strafe: THREE.MathUtils.clamp(strafe, -1, 1),
        jumpHeld: controlsActive && (this.keysHeld.has(kb.jump) || this.mobileInput.jump || gp.jump),
        jumpJustPressed: controlsActive && this.jumpJustPressed,
        sneakHeld:
          controlsActive &&
          (this.keysHeld.has(kb.sneak) || this.keysHeld.has('ShiftRight') || this.mobileInput.sneak || gp.sneak),
        sprintHeld,
        autoJump: this.settings.autoJump,
      },
      dt,
      (x, y, z) => this.world.getBlock(x, y, z),
    );
    this.jumpJustPressed = false;

    // Footstep sounds, sprint dust particles & walk bob
    if (physRes.steppedDistance > 0.001) {
      this.walkBobPhase += physRes.steppedDistance * 2.1;
      this.footstepAccum += physRes.steppedDistance;
      if (this.footstepAccum >= 1.85) {
        this.footstepAccum = 0;
        const groundDef = getBlockDef(physRes.groundBlockId);
        this.sound.playFootstep(this.player.inWater ? 'water' : groundDef.sound);
        if (this.player.sprinting && !this.player.inWater) {
          _tmpColor.set(groundDef.mapColor);
          this.spawnParticleBurst(this.player.x, this.player.y + 0.08, this.player.z, _tmpColor.getHex(), 3, 12, 0.35);
        }
      }
      this.hungerExhaustion += physRes.steppedDistance * (this.player.sprinting ? 0.05 : 0.012);
    }

    if (physRes.enteredWater) {
      this.sound.playSplash();
      this.onFireTimer = 0;
      this.spawnParticleBurst(this.player.x, this.player.y + 0.4, this.player.z, 0x4ca3ff, 8);
    }

    if (physRes.fallDamage > 0) {
      this.damagePlayer(physRes.fallDamage, 0, 0, 'Fell from a high place');
    }

    if (physRes.inFire || this.player.inLava) {
      this.onFireTimer = 6.0;
    }
    if (this.player.inWater) {
      this.onFireTimer = 0;
    }

    // Cactus contact damage
    if (physRes.touchingCactus) {
      this.cactusTickTimer += dt;
      if (this.cactusTickTimer >= 0.65) {
        this.cactusTickTimer = 0;
        this.damagePlayer(1, 0, 0, 'Pricked by a cactus');
      }
    } else {
      this.cactusTickTimer = 0;
    }

    this.stepSurvivalSystems(dt);

    // Update Sky, Weather & Shader Uniforms
    const biome = this.world.getBiomeAt(this.player.x, this.player.z);
    const skyRes = this.sky.update(
      this.scene,
      this.timeOfDay,
      this.player.x,
      this.player.y + PLAYER_EYE_HEIGHT,
      this.player.z,
      this.effectiveQuality.renderDistance,
      this.player.eyeInWater,
      dt,
      biome,
      this.world.shaderUniforms,
    );
    this.world.currentDaylight = skyRes.daylight;

    // Gentle rain ambience sound when raining outside desert/tundra
    if (this.sky.getWeather() !== 'clear' && biome !== 'desert' && biome !== 'tundra' && !this.player.eyeInWater) {
      this.rainSoundTimer += dt;
      if (this.rainSoundTimer >= 0.45) {
        this.rainSoundTimer = 0;
        this.sound.playRainDrop();
      }
    }

    // Update Mobs
    this.mobs.update(
      dt,
      this.player.x,
      this.player.y,
      this.player.z,
      skyRes.isNight,
      this.worldMeta?.mode === 'creative',
      this.getDifficulty(),
    );

    this.stepDroppedItems(dt);
    this.emitAmbientTorchParticles(dt);
    this.stepParticles(dt);
    this.updateCameraRig(dt);
    this.stepRaycastAndMining(dt, controlsActive, gp.breaking, gp.placing);

    // Auto-save every 60 seconds
    this.autoSaveTimer += dt;
    if (this.autoSaveTimer >= 60) {
      this.autoSaveTimer = 0;
      const save = this.buildSaveData();
      if (save) {
        this.cb.onAutoSave(save);
      }
    }

    // Throttled HUD snapshot emit (~12 Hz)
    this.hudEmitTimer += dt;
    if (this.hudEmitTimer >= 0.085) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }
  }

  private stepSurvivalSystems(dt: number): void {
    if (this.worldMeta?.mode === 'creative') {
      this.health = this.maxHealth;
      this.hunger = 20;
      this.air = this.maxAir;
      this.onFireTimer = 0;
      return;
    }

    const diff = this.getDifficulty();

    // Peaceful regenerates health & hunger rapidly
    if (diff === 'peaceful') {
      this.hunger = 20;
      this.saturation = 10;
      if (this.health < this.maxHealth) {
        this.regenTimer += dt;
        if (this.regenTimer >= 1.0) {
          this.regenTimer = 0;
          this.health = Math.min(this.maxHealth, this.health + 1);
        }
      }
    } else {
      // Hunger drain from exhaustion
      if (this.hungerExhaustion >= 3.5) {
        this.hungerExhaustion -= 3.5;
        if (this.saturation > 0) {
          this.saturation = Math.max(0, this.saturation - 1);
        } else if (this.hunger > 0) {
          this.hunger = Math.max(0, this.hunger - 1);
        }
      }

      // Natural health regeneration when hunger >= 18
      if (this.hunger >= 18 && this.health < this.maxHealth) {
        this.regenTimer += dt;
        if (this.regenTimer >= 2.8) {
          this.regenTimer = 0;
          this.health = Math.min(this.maxHealth, this.health + 1);
          this.hungerExhaustion += 1.2;
        }
      } else {
        this.regenTimer = 0;
      }

      // Starvation when hunger == 0
      const starveFloor = diff === 'hard' ? 0 : diff === 'easy' ? 10 : 1;
      if (this.hunger <= 0 && this.health > starveFloor) {
        this.starveTimer += dt;
        if (this.starveTimer >= 4.0) {
          this.starveTimer = 0;
          this.damagePlayer(1, 0, 0, 'Starved to death');
        }
      } else {
        this.starveTimer = 0;
      }
    }

    // Drowning underwater (15s full breath = 20 / 15 = 1.333/sec)
    if (this.player.eyeInWater) {
      this.air = Math.max(0, this.air - dt * (20 / 15));
      if (this.air <= 0) {
        this.drownTimer += dt;
        if (this.drownTimer >= 1.0) {
          this.drownTimer = 0;
          this.damagePlayer(2, 0, 0, 'Drowned');
        }
      }
    } else {
      this.air = Math.min(this.maxAir, this.air + dt * 5.0);
      this.drownTimer = 0;
    }

    // Lava immersion damage
    if (this.player.inLava) {
      this.lavaTimer += dt;
      if (this.lavaTimer >= 0.55) {
        this.lavaTimer = 0;
        this.damagePlayer(4, 0, 0, 'Tried to swim in lava');
      }
    } else {
      this.lavaTimer = 0;
    }

    // Burning after touching fire or lava (extinguished by water or milk)
    if (this.onFireTimer > 0) {
      this.onFireTimer = Math.max(0, this.onFireTimer - dt);
      this.fireTickTimer += dt;
      if (this.fireTickTimer >= 1.0) {
        this.fireTickTimer = 0;
        this.damagePlayer(1, 0, 0, 'Burned to a crisp');
      }
    } else {
      this.fireTickTimer = 0;
    }
  }

  private stepDroppedItems(dt: number): void {
    for (let i = this.droppedItems.length - 1; i >= 0; i--) {
      const item = this.droppedItems[i];
      item.age += dt;
      item.pickupDelay = Math.max(0, item.pickupDelay - dt);

      if (item.age > 240) {
        this.scene.remove(item.mesh);
        (item.mesh.material as THREE.Material).dispose();
        this.droppedItems.splice(i, 1);
        continue;
      }

      item.vy -= 18 * dt;
      const nx = item.x + item.vx * dt;
      const ny = item.y + item.vy * dt;
      const nz = item.z + item.vz * dt;
      if (getBlockDef(this.world.getBlock(Math.floor(nx), Math.floor(ny - 0.14), Math.floor(nz))).solid) {
        item.y = Math.floor(ny - 0.14) + 1.16;
        item.vy = 0;
        item.vx *= 0.8;
        item.vz *= 0.8;
      } else {
        item.x = nx;
        item.y = ny;
        item.z = nz;
      }

      // Magnetic pickup toward player
      const dx = this.player.x - item.x;
      const dy = this.player.y + 0.85 - item.y;
      const dz = this.player.z - item.z;
      const dist = Math.hypot(dx, dy, dz);

      if (item.pickupDelay <= 0 && dist < 3.0) {
        const pull = 12 * dt;
        item.x += (dx / (dist || 1)) * pull;
        item.y += (dy / (dist || 1)) * pull;
        item.z += (dz / (dist || 1)) * pull;

        if (dist < 0.85) {
          const leftover = addItemToInventory(this.inventory, item.itemId, item.count, item.durability);
          if (leftover < item.count) {
            this.sound.playPickup();
            this.syncInventoryToUi();
            this.updateHeldHandAppearance();
            if (leftover <= 0) {
              this.scene.remove(item.mesh);
              (item.mesh.material as THREE.Material).dispose();
              this.droppedItems.splice(i, 1);
              continue;
            } else {
              item.count = leftover;
            }
          }
        }
      }

      item.mesh.position.set(item.x, item.y + Math.sin(item.age * 3.5) * 0.08, item.z);
      item.mesh.rotation.y = item.age * 2.2;
    }
  }

  private stepParticles(dt: number): void {
    let anyChanged = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyChanged = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = p.scale * (1 - p.life / p.maxLife);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.life * 6, p.life * 4, 0);
      _dummy.scale.setScalar(Math.max(0.01, s));
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }
    if (anyChanged) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateCameraRig(dt: number): void {
    const reduce = this.settings.reduceMotion;
    const targetFov = this.settings.fov + (!reduce && this.player.sprinting ? 10 : 0);
    this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, 10, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const eye = this.getEyePosition();
    const bobAmp =
      !reduce && this.player.onGround && !this.player.flying
        ? Math.min(0.06, Math.hypot(this.player.vx, this.player.vz) * 0.012)
        : 0;
    const bobY = Math.sin(this.walkBobPhase * 2) * bobAmp;
    const bobX = Math.cos(this.walkBobPhase) * bobAmp * 0.5;

    const shake = reduce ? 0 : this.cameraShakeTrauma * this.cameraShakeTrauma;
    const shakeX = (Math.random() - 0.5) * shake * 0.14;
    const shakeY = (Math.random() - 0.5) * shake * 0.14;

    if (this.handSwing > 0) {
      this.handSwing = Math.max(0, this.handSwing - dt * 5.2);
    }
    const swingAngle = Math.sin(this.handSwing * Math.PI) * 0.65;
    this.handGroup.position.set(
      0.42 + bobX * 0.35,
      -0.34 + bobY * 0.35 - swingAngle * 0.08,
      -0.62 - swingAngle * 0.12,
    );
    this.handGroup.rotation.set(-swingAngle * 0.85, swingAngle * 0.3, 0);

    if (this.thirdPerson) {
      this.handGroup.visible = false;
      this.playerActor.root.visible = true;
      this.playerActor.root.position.set(this.player.x, this.player.y, this.player.z);
      this.playerActor.root.rotation.y = this.player.yaw + Math.PI;
      this.playerActor.head.rotation.x = -this.player.pitch * 0.8;
      const swing = Math.sin(this.walkBobPhase * 1.4) * Math.min(0.75, Math.hypot(this.player.vx, this.player.vz) * 0.18);
      for (let i = 0; i < this.playerActor.limbs.length; i++) {
        this.playerActor.limbs[i].rotation.x = i % 2 === 0 ? swing : -swing;
      }

      const dir = this.getLookDirection();
      const desiredDist = 4.2;
      const wallHit = raycastVoxel(eye.x, eye.y, eye.z, -dir.x, -dir.y, -dir.z, desiredDist, (x, y, z) =>
        this.world.getBlock(x, y, z),
      );
      const dist = wallHit ? Math.max(0.8, wallHit.distance - 0.35) : desiredDist;
      _v1.set(eye.x - dir.x * dist + shakeX, eye.y - dir.y * dist + 0.3 + shakeY, eye.z - dir.z * dist);
      this.camera.position.copy(_v1);
      _v2.set(eye.x + dir.x * 6, eye.y + dir.y * 6, eye.z + dir.z * 6);
      this.camera.lookAt(_v2);
    } else {
      this.playerActor.root.visible = false;
      this.handGroup.visible = true;
      this.camera.position.set(eye.x + bobX + shakeX, eye.y + bobY + shakeY, eye.z);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y = this.player.yaw;
      this.camera.rotation.x = this.player.pitch;
      this.camera.rotation.z = shakeX * 0.25;
    }
  }

  private stepRaycastAndMining(dt: number, controlsActive: boolean, gpBreaking = false, gpPlacing = false): void {
    const eye = this.getEyePosition();
    const dir = this.getLookDirection();
    const hit = raycastVoxel(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 5.0, (x, y, z) =>
      this.world.getBlock(x, y, z),
    );
    this.currentHit = hit;

    if (hit) {
      this.outlineMesh.visible = true;
      this.outlineMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      this.outlineMesh.visible = false;
    }

    const breakingHeld = controlsActive && (this.mouseLeftHeld || this.mobileInput.breaking || gpBreaking);
    const placingHeld = controlsActive && (this.mouseRightHeld || this.mobileInput.placing || gpPlacing);

    if (placingHeld && this.placeCooldown <= 0) {
      this.triggerSecondaryAction();
    }

    if (breakingHeld && hit) {
      const key = `${hit.x},${hit.y},${hit.z}`;
      if (this.worldMeta?.mode === 'creative') {
        if (this.placeCooldown <= 0) {
          this.placeCooldown = 0.16;
          this.breakBlockAt(hit.x, hit.y, hit.z, false);
        }
        this.crackMesh.visible = false;
        this.miningProgress = 0;
        return;
      }

      if (key !== this.miningKey) {
        this.miningKey = key;
        this.miningTime = 0;
      }

      const held = this.inventory[this.selectedSlot];
      const breakSec = getBreakTime(hit.blockId, held.itemId);
      if (Number.isFinite(breakSec)) {
        this.miningTime += dt;
        this.miningProgress = Math.min(1, this.miningTime / breakSec);
        if (this.handSwing <= 0.05) this.handSwing = 0.7;

        const stage = Math.min(
          this.atlas.crackTextures.length - 1,
          Math.floor(this.miningProgress * this.atlas.crackTextures.length),
        );
        this.crackMat.map = this.atlas.crackTextures[stage];
        this.crackMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
        this.crackMesh.visible = true;

        if (this.miningTime >= breakSec) {
          this.breakBlockAt(hit.x, hit.y, hit.z, true);
          this.miningTime = 0;
          this.miningProgress = 0;
          this.miningKey = '';
          this.crackMesh.visible = false;
        }
      } else {
        this.crackMesh.visible = false;
        this.miningProgress = 0;
      }
    } else {
      this.miningTime = 0;
      this.miningProgress = 0;
      this.miningKey = '';
      this.crackMesh.visible = false;
    }
  }

  private emitHud(): void {
    const held = this.inventory[this.selectedSlot];
    const cx = floorDiv(Math.floor(this.player.x), CHUNK_SIZE);
    const cz = floorDiv(Math.floor(this.player.z), CHUNK_SIZE);
    const effLight = this.world.getEffectiveLight(
      Math.floor(this.player.x),
      Math.floor(this.player.y + 1),
      Math.floor(this.player.z),
    );
    const attackCharge = THREE.MathUtils.clamp(1 - this.attackCooldown / ATTACK_COOLDOWN_SEC, 0, 1);

    this.cb.onHudUpdate({
      health: this.health,
      maxHealth: this.maxHealth,
      hunger: this.hunger,
      air: this.air,
      maxAir: this.maxAir,
      armor: calculateArmorPoints(this.armor),
      xp: this.xp,
      level: this.level,
      selectedSlot: this.selectedSlot,
      selectedItemName: getItemName(held?.itemId ?? 0),
      selectedItemPopupTimer: this.selectedItemPopupTimer,
      mode: this.worldMeta?.mode ?? 'survival',
      difficulty: this.getDifficulty(),
      flying: this.player.flying,
      sneaking: this.player.sneaking || this.mobileInput.sneak,
      underwater: this.player.eyeInWater,
      onFire: this.onFireTimer > 0,
      damageFlash: this.damageFlash,
      fps: this.currentFps,
      frameTimeMs: Math.round(this.frameTimeMs * 10) / 10,
      qualityTier: this.effectiveQuality.tierName,
      weather: this.sky.getWeather(),
      lightLevel: effLight,
      attackCharge,
      pos: { x: this.player.x, y: this.player.y, z: this.player.z },
      chunk: { cx, cz },
      biome: this.world.getBiomeAt(this.player.x, this.player.z),
      seed: this.worldMeta?.seed ?? 0,
      timeOfDay: this.timeOfDay,
      dayCount: this.dayCount,
      entityCount: this.mobs.mobs.length + this.droppedItems.length,
      loadedChunks: this.world.getLoadedChunkCount(),
      thirdPerson: this.thirdPerson,
      pointerLocked: this.pointerLocked,
      pointerLockSupported: this.pointerLockSupported,
      targetBlockName: this.currentHit ? getBlockDef(this.currentHit.blockId).name : null,
      miningProgress: this.miningProgress,
      activeModal: this.activeModal,
      openBlockEntityPos: this.openBlockEntityPos,
      contextLost: this.contextLost,
      batterySaverActive: this.adaptiveQuality.isBatterySaverActive(),
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.unsubBattery();

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('orientationchange', this.onResizeBound);
    window.visualViewport?.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('wheel', this.onWheelBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenuBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.removeEventListener('pagehide', this.onPageHideBound);
    window.removeEventListener('pointerdown', this.onFirstGestureBound);

    this.exitPointerLock();
    this.postProcess.dispose();
    this.sound.dispose();
    this.world.dispose();
    this.mobs.dispose();
    this.sky.dispose();
    this.atlas.dispose();
    this.clearDroppedItems();
    disposeActor(this.playerActor);

    this.outlineMesh.geometry.dispose();
    (this.outlineMesh.material as THREE.Material).dispose();
    this.crackMesh.geometry.dispose();
    this.crackMat.dispose();
    this.handMesh.geometry.dispose();
    (this.handMesh.material as THREE.Material).dispose();
    this.sleeveMesh.geometry.dispose();
    (this.sleeveMesh.material as THREE.Material).dispose();
    this.toolHeadMesh.geometry.dispose();
    (this.toolHeadMesh.material as THREE.Material).dispose();
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    this.dropGeo.dispose();

    if (this.scene.environment) {
      this.scene.environment.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
