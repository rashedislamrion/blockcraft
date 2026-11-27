export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 128;
export const SEA_LEVEL = 40;
export const DAY_LENGTH_SECONDS = 600; // 10 real minutes per full day

export type GameMode = 'survival' | 'creative';
export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';
export type GraphicsPreset = 'fast' | 'fancy' | 'ultra';
export type QualityTier = 'low' | 'medium' | 'high';
export type QualityPreset = 'auto' | 'low' | 'medium' | 'high';
export type FrameCap = 30 | 60 | 0; // 0 = Unlimited
export type TouchControlMode = 'auto' | 'on' | 'off';
export type TouchActionMode = 'gesture' | 'buttons';
export type WeatherType = 'clear' | 'rain' | 'thunder';

export type KeyAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'jump'
  | 'sprint'
  | 'sneak'
  | 'inventory'
  | 'drop'
  | 'chat'
  | 'camera'
  | 'debug';

export type KeyBindings = Record<KeyAction, string>;

export type TouchButtonId =
  | 'jump'
  | 'sneak'
  | 'fly'
  | 'breakBtn'
  | 'placeBtn'
  | 'inventory'
  | 'chat'
  | 'camera'
  | 'pause';

export interface TouchButtonAnchor {
  xPct: number; // 0..100 from left
  yPct: number; // 0..100 from top
  scale: number; // 0.8..1.5
}

export type TouchControlLayout = Record<TouchButtonId, TouchButtonAnchor>;

export interface DeviceProfile {
  deviceClass: 'phone' | 'tablet' | 'laptop' | 'desktop';
  hasTouch: boolean;
  isIOS: boolean;
  isSafari: boolean;
  isFirefox: boolean;
  isSoftwareGl: boolean;
  webglVersion: 0 | 1 | 2;
  rendererString: string;
  maxTextureSize: number;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  screenMinDim: number;
  screenMaxDim: number;
  devicePixelRatio: number;
  supportsPointerLock: boolean;
  supportsOffscreenCanvas: boolean;
  supportsWorkers: boolean;
  detectedTier: QualityTier;
}

export interface DiagnosticsSnapshot {
  deviceClass: DeviceProfile['deviceClass'];
  rendererString: string;
  webglVersion: 0 | 1 | 2;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  maxTextureSize: number;
  detectedTier: QualityTier;
  activeTierLabel: string;
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  loadedChunks: number;
  entityCount: number;
  effectiveDpr: number;
  estimatedMemoryMb: number;
  storageBackend: 'indexeddb' | 'localstorage' | 'memory';
}

export type ScreenMode =
  | 'menu'
  | 'new_world'
  | 'load_world'
  | 'settings'
  | 'controls'
  | 'about'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'dead'
  | 'webgl_error';

export type ActiveModal =
  | 'none'
  | 'inventory'
  | 'crafting_table'
  | 'furnace'
  | 'chest'
  | 'creative';

export type BiomeType =
  | 'plains'
  | 'forest'
  | 'desert'
  | 'tundra'
  | 'mountains'
  | 'ocean'
  | 'beach';

export interface InventorySlot {
  itemId: number; // 0 = empty, >0 = blockId or itemId
  count: number;
  durability?: number;
  maxDurability?: number;
}

export interface FurnaceState {
  input: InventorySlot;
  fuel: InventorySlot;
  output: InventorySlot;
  burnTime: number;
  maxBurnTime: number;
  cookTime: number;
  maxCookTime: number;
}

export interface ChestState {
  slots: InventorySlot[]; // 27 slots
}

export interface BlockEntityRecord {
  type: 'furnace' | 'chest';
  x: number;
  y: number;
  z: number;
  furnace?: FurnaceState;
  chest?: ChestState;
}

export interface WorldMeta {
  id: string;
  name: string;
  seed: number;
  seedText: string;
  mode: GameMode;
  difficulty?: Difficulty;
  keepInventory?: boolean;
  createdAt: number;
  lastPlayed: number;
  timeOfDay: number; // 0..1 (0.25 = noon, 0.75 = midnight)
  weather?: WeatherType;
  spawn: { x: number; y: number; z: number };
  respawnPoint?: { x: number; y: number; z: number };
}

export interface PlayerSaveData {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  hunger: number;
  saturation: number;
  air: number;
  xp: number;
  level: number;
  selectedSlot: number;
  flying: boolean;
  inventory: InventorySlot[]; // 36 slots (0..8 hotbar, 9..35 main)
  armor: InventorySlot[]; // 4 slots: helmet, chestplate, leggings, boots
}

export interface SavedWorldData {
  meta: WorldMeta;
  player: PlayerSaveData;
  /** Map of chunkKey "cx,cz" -> compact array of [localIndex, blockId, ...] pairs */
  chunkDiffs: Record<string, number[]>;
  /** Optional map of chunkKey "cx,cz" -> compact array of [localIndex, metaByte, ...] pairs */
  chunkMetaDiffs?: Record<string, number[]>;
  blockEntities: BlockEntityRecord[];
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  sprint: 'ControlLeft',
  sneak: 'ShiftLeft',
  inventory: 'KeyE',
  drop: 'KeyQ',
  chat: 'KeyT',
  camera: 'F5',
  debug: 'F3',
};

export const DEFAULT_TOUCH_LAYOUT: TouchControlLayout = {
  jump: { xPct: 89, yPct: 65, scale: 1.05 },
  sneak: { xPct: 72, yPct: 68, scale: 0.95 },
  fly: { xPct: 89, yPct: 48, scale: 0.95 },
  breakBtn: { xPct: 72, yPct: 48, scale: 1.0 },
  placeBtn: { xPct: 89, yPct: 30, scale: 1.0 },
  inventory: { xPct: 79, yPct: 9, scale: 0.92 },
  chat: { xPct: 65, yPct: 9, scale: 0.92 },
  camera: { xPct: 51, yPct: 9, scale: 0.92 },
  pause: { xPct: 93, yPct: 9, scale: 0.92 },
};

export interface GameSettings {
  renderDistance: number; // 3..12
  fov: number; // 60..110
  mouseSensitivity: number; // 0.2..2.5
  touchSensitivity: number; // 0.3..2.5
  masterVolume: number; // 0..1
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  muteWhenHidden: boolean;
  qualityPreset: QualityPreset; // auto / low / medium / high
  graphicsPreset: GraphicsPreset; // synced internal fast / fancy / ultra
  frameCap: FrameCap; // 30 / 60 / 0 (unlimited)
  renderScale: number; // 0.5..1.0
  uiScale: number; // 0.75..1.5
  textScale: number; // 0.85..1.35
  fancyLeaves: boolean;
  shadows: boolean;
  ambientOcclusion: boolean;
  bloom: boolean;
  godRays: boolean;
  fxaa: boolean;
  dofOnInventory: boolean;
  autoJump: boolean;
  difficulty: Difficulty;
  keepInventory: boolean;
  showFps: boolean;
  showMinimap: boolean;
  invertY: boolean;
  touchMode: TouchControlMode;
  touchActionMode: TouchActionMode;
  touchLayout: TouchControlLayout;
  keyBindings: KeyBindings;
  reduceMotion: boolean;
  highContrastCrosshair: boolean;
  colorBlindUi: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  renderDistance: 6,
  fov: 75,
  mouseSensitivity: 1.0,
  touchSensitivity: 1.0,
  masterVolume: 0.8,
  musicVolume: 0.45,
  sfxVolume: 0.85,
  muteWhenHidden: true,
  qualityPreset: 'auto',
  graphicsPreset: 'fancy',
  frameCap: 60,
  renderScale: 1.0,
  uiScale: 1.0,
  textScale: 1.0,
  fancyLeaves: true,
  shadows: true,
  ambientOcclusion: true,
  bloom: false,
  godRays: true,
  fxaa: true,
  dofOnInventory: false,
  autoJump: false,
  difficulty: 'normal',
  keepInventory: false,
  showFps: false,
  showMinimap: false,
  invertY: false,
  touchMode: 'auto',
  touchActionMode: 'gesture',
  touchLayout: DEFAULT_TOUCH_LAYOUT,
  keyBindings: DEFAULT_KEY_BINDINGS,
  reduceMotion: false,
  highContrastCrosshair: false,
  colorBlindUi: false,
};

export interface ChatMessage {
  id: number;
  text: string;
  type: 'info' | 'system' | 'error' | 'chat';
  timestamp: number;
}

export interface HudSnapshot {
  health: number;
  maxHealth: number;
  hunger: number;
  air: number;
  maxAir: number;
  armor: number;
  xp: number;
  level: number;
  selectedSlot: number;
  selectedItemName: string;
  selectedItemPopupTimer: number;
  mode: GameMode;
  difficulty: Difficulty;
  flying: boolean;
  sneaking: boolean;
  underwater: boolean;
  onFire: boolean;
  damageFlash: number;
  fps: number;
  frameTimeMs: number;
  qualityTier: string;
  weather: WeatherType;
  lightLevel: number;
  attackCharge: number;
  pos: { x: number; y: number; z: number };
  chunk: { cx: number; cz: number };
  biome: BiomeType;
  seed: number;
  timeOfDay: number;
  dayCount: number;
  entityCount: number;
  loadedChunks: number;
  thirdPerson: boolean;
  pointerLocked: boolean;
  pointerLockSupported: boolean;
  targetBlockName: string | null;
  miningProgress: number;
  activeModal: ActiveModal;
  openBlockEntityPos: { x: number; y: number; z: number } | null;
  contextLost: boolean;
  batterySaverActive: boolean;
}

export type MobType =
  | 'pig'
  | 'cow'
  | 'sheep'
  | 'chicken'
  | 'zombie'
  | 'skeleton'
  | 'spider'
  | 'creeper';

export interface MobileInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1 (forward positive)
  sprint: boolean;
  jump: boolean;
  sneak: boolean;
  breaking: boolean;
  placing: boolean;
}
