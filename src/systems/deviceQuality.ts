import { DeviceProfile, FrameCap, GameSettings, GraphicsPreset, QualityTier } from '../types/game';

export interface DeviceProbeInput {
  hasTouch: boolean;
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  rendererString: string;
  maxTextureSize: number;
  webglVersion: 0 | 1 | 2;
  supportsPointerLock: boolean;
  supportsOffscreenCanvas: boolean;
  supportsWorkers: boolean;
}

export interface TierPresetConfig {
  tier: QualityTier;
  graphicsPreset: GraphicsPreset;
  renderDistance: number;
  renderScale: number;
  maxDpr: number;
  shadows: boolean;
  shadowMapSize: number;
  shadowRange: number;
  bloom: boolean;
  godRays: boolean;
  fxaa: boolean;
  fancyLeaves: boolean;
  simpleWater: boolean;
  weatherParticles: boolean;
  particleMultiplier: number;
  maxPassiveMobs: number;
  maxHostileMobs: number;
  mobSimDistance: number;
  meshBudgetMs: number;
  atlasTilePx: 16 | 32;
}

export interface EffectiveQualityState extends TierPresetConfig {
  tierName: string;
  postProcessPreset: GraphicsPreset;
  effectiveFrameCap: FrameCap;
}

export function isDedicatedGpuString(renderer: string): boolean {
  return /\b(RTX|GTX|Radeon RX|GeForce|Quadro|FirePro|Apple M[1-9]|Apple GPU.*Pro|ARC A\d)/i.test(renderer);
}

export function isLowEndGpuString(renderer: string): boolean {
  return /(SwiftShader|llvmpipe|softpipe|Software|Basic Render|Mali-4|Mali-T|Adreno \(TM\) [345]\d\d|PowerVR|Intel\(R\) HD Graphics [2345]\d\d\d|Intel\(R\) UHD Graphics 600|GMA)/i.test(
    renderer,
  );
}

export function isSoftwareGlString(renderer: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(renderer);
}

/**
 * Pure device-tier classifier (unit-testable across phones, tablets, integrated laptops, and desktops).
 */
export function selectAutoQualityTier(input: DeviceProbeInput): QualityTier {
  const minDim = Math.min(input.screenWidth, input.screenHeight);
  const isPhone = input.hasTouch && minDim < 600;
  const isTablet = input.hasTouch && minDim >= 600 && minDim < 1100;
  const cores = input.hardwareConcurrency || 4;
  const ram = input.deviceMemoryGb;
  const sw = isSoftwareGlString(input.rendererString);

  if (sw || input.webglVersion < 2 || input.maxTextureSize < 4096) {
    return 'low';
  }
  if (isLowEndGpuString(input.rendererString)) {
    return 'low';
  }
  if (cores <= 2 || (ram !== null && ram <= 3)) {
    return 'low';
  }
  if (isPhone) {
    // Budget phones -> LOW, modern flagship phones -> MEDIUM
    if (cores <= 4 || (ram !== null && ram <= 4)) return 'low';
    return 'medium';
  }
  if (isTablet) {
    return cores >= 6 && (ram === null || ram >= 6) ? 'medium' : 'low';
  }
  // Desktop / Laptop
  if (isDedicatedGpuString(input.rendererString) && cores >= 6 && (ram === null || ram >= 8)) {
    return 'high';
  }
  if (cores >= 8 && (ram === null || ram >= 8) && !/Intel\(R\) (UHD|HD|Iris)/i.test(input.rendererString)) {
    return 'high';
  }
  return 'medium';
}

export function getTierPresetDefaults(tier: QualityTier): TierPresetConfig {
  if (tier === 'low') {
    return {
      tier: 'low',
      graphicsPreset: 'fast',
      renderDistance: 4,
      renderScale: 0.7,
      maxDpr: 1.25,
      shadows: false,
      shadowMapSize: 512,
      shadowRange: 28,
      bloom: false,
      godRays: false,
      fxaa: false,
      fancyLeaves: false,
      simpleWater: true,
      weatherParticles: false,
      particleMultiplier: 0.4,
      maxPassiveMobs: 8,
      maxHostileMobs: 6,
      mobSimDistance: 36,
      meshBudgetMs: 2.0,
      atlasTilePx: 16,
    };
  }
  if (tier === 'medium') {
    return {
      tier: 'medium',
      graphicsPreset: 'fancy',
      renderDistance: 6,
      renderScale: 0.9,
      maxDpr: 1.5,
      shadows: true,
      shadowMapSize: 1024,
      shadowRange: 44,
      bloom: false,
      godRays: true,
      fxaa: true,
      fancyLeaves: true,
      simpleWater: false,
      weatherParticles: true,
      particleMultiplier: 0.75,
      maxPassiveMobs: 12,
      maxHostileMobs: 10,
      mobSimDistance: 48,
      meshBudgetMs: 4.0,
      atlasTilePx: 32,
    };
  }
  return {
    tier: 'high',
    graphicsPreset: 'ultra',
    renderDistance: 9,
    renderScale: 1.0,
    maxDpr: 2.0,
    shadows: true,
    shadowMapSize: 2048,
    shadowRange: 72,
    bloom: true,
    godRays: true,
    fxaa: true,
    fancyLeaves: true,
    simpleWater: false,
    weatherParticles: true,
    particleMultiplier: 1.0,
    maxPassiveMobs: 16,
    maxHostileMobs: 14,
    mobSimDistance: 64,
    meshBudgetMs: 6.0,
    atlasTilePx: 32,
  };
}

let cachedProfile: DeviceProfile | null = null;

export function detectDeviceProfile(): DeviceProfile {
  if (cachedProfile) return cachedProfile;

  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const ua = isBrowser ? navigator.userAgent : '';
  const hasTouch = isBrowser
    ? 'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia?.('(pointer: coarse)').matches
    : false;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (hasTouch && /Macintosh/i.test(ua));
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|CriOS|FxiOS/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);

  const screenWidth = isBrowser ? Math.max(window.innerWidth, window.screen?.width || 0) : 1280;
  const screenHeight = isBrowser ? Math.max(window.innerHeight, window.screen?.height || 0) : 720;
  const minDim = Math.min(screenWidth, screenHeight);
  const maxDim = Math.max(screenWidth, screenHeight);
  const dpr = isBrowser ? Math.min(4, window.devicePixelRatio || 1) : 1;
  const hw = isBrowser && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const memRaw = isBrowser ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const deviceMemoryGb = typeof memRaw === 'number' && Number.isFinite(memRaw) ? memRaw : null;

  let webglVersion: 0 | 1 | 2 = 0;
  let rendererString = 'Unknown GPU';
  let maxTextureSize = 2048;

  if (isBrowser) {
    try {
      const probe = document.createElement('canvas');
      let gl: WebGLRenderingContext | WebGL2RenderingContext | null = probe.getContext('webgl2');
      if (gl) {
        webglVersion = 2;
      } else {
        gl = probe.getContext('webgl') || (probe.getContext('experimental-webgl') as WebGLRenderingContext | null);
        if (gl) webglVersion = 1;
      }
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        rendererString = String(gl.getParameter(param) || 'WebGL GPU');
        maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 2048;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch {
      // Keep safe defaults
    }
  }

  const isSoftwareGl = isSoftwareGlString(rendererString);
  const supportsPointerLock = isBrowser && !isIOS && 'pointerLockElement' in document;
  const supportsOffscreenCanvas = isBrowser && typeof OffscreenCanvas !== 'undefined';
  const supportsWorkers = isBrowser && typeof Worker !== 'undefined';

  const deviceClass: DeviceProfile['deviceClass'] =
    hasTouch && minDim < 600
      ? 'phone'
      : hasTouch && minDim < 1100
        ? 'tablet'
        : maxDim <= 1440 && !isDedicatedGpuString(rendererString)
          ? 'laptop'
          : 'desktop';

  const detectedTier = selectAutoQualityTier({
    hasTouch,
    userAgent: ua,
    screenWidth,
    screenHeight,
    devicePixelRatio: dpr,
    hardwareConcurrency: hw,
    deviceMemoryGb,
    rendererString,
    maxTextureSize,
    webglVersion,
    supportsPointerLock,
    supportsOffscreenCanvas,
    supportsWorkers,
  });

  cachedProfile = {
    deviceClass,
    hasTouch,
    isIOS,
    isSafari,
    isFirefox,
    isSoftwareGl,
    webglVersion,
    rendererString,
    maxTextureSize,
    hardwareConcurrency: hw,
    deviceMemoryGb,
    screenMinDim: minDim,
    screenMaxDim: maxDim,
    devicePixelRatio: dpr,
    supportsPointerLock,
    supportsOffscreenCanvas,
    supportsWorkers,
    detectedTier,
  };
  return cachedProfile;
}

/**
 * Adaptive Quality Controller with hysteresis:
 * - Active when settings.qualityPreset === 'auto' (on hardware GPUs).
 * - Steps DOWN if rolling avg FPS stays < 30 for 3 consecutive seconds.
 * - Steps UP if rolling avg FPS stays > 58 for 10 consecutive seconds (plus cooldown to prevent oscillation).
 * - Thermal / Battery saver mode forces step-down + 30 FPS cap.
 */
export class AdaptiveQualityController {
  private lowFpsDuration = 0;
  private highFpsDuration = 0;
  private cooldown = 0;
  private tierOffset = 0; // 0 = base detected tier, -1 / -2 = stepped down, +1 = stepped up
  private batterySaver = false;
  private readonly isSoftwareGl: boolean;
  private readonly detectedTier: QualityTier;

  constructor(isSoftwareGl: boolean, detectedTier: QualityTier = 'medium') {
    this.isSoftwareGl = isSoftwareGl;
    this.detectedTier = detectedTier;
  }

  public reset(): void {
    this.tierOffset = 0;
    this.lowFpsDuration = 0;
    this.highFpsDuration = 0;
    this.cooldown = 0;
  }

  public setBatterySaver(active: boolean): boolean {
    if (this.batterySaver === active) return false;
    this.batterySaver = active;
    return true;
  }

  public isBatterySaverActive(): boolean {
    return this.batterySaver;
  }

  public getTierOffset(): number {
    return this.tierOffset;
  }

  /** Returns true if the effective tier stepped up or down. */
  public sample(avgFps: number, dt: number, isAutoMode: boolean): boolean {
    if (this.isSoftwareGl || !isAutoMode || avgFps <= 0) return false;
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
      return false;
    }

    const baseIdx = this.detectedTier === 'high' ? 2 : this.detectedTier === 'medium' ? 1 : 0;
    const currentIdx = Math.max(0, Math.min(2, baseIdx + this.tierOffset));

    if (avgFps < 30) {
      this.lowFpsDuration += dt;
      this.highFpsDuration = 0;
      if (this.lowFpsDuration >= 3.0 && currentIdx > 0) {
        this.tierOffset -= 1;
        this.lowFpsDuration = 0;
        this.cooldown = 4.0; // Hysteresis guard
        return true;
      }
    } else if (avgFps > 58 && !this.batterySaver) {
      this.highFpsDuration += dt;
      this.lowFpsDuration = 0;
      if (this.highFpsDuration >= 10.0 && currentIdx < 2) {
        this.tierOffset += 1;
        this.highFpsDuration = 0;
        this.cooldown = 6.0; // Hysteresis guard
        return true;
      }
    } else {
      this.lowFpsDuration = Math.max(0, this.lowFpsDuration - dt * 0.5);
      this.highFpsDuration = Math.max(0, this.highFpsDuration - dt * 0.25);
    }

    return false;
  }

  public resolve(settings: GameSettings): EffectiveQualityState {
    if (this.isSoftwareGl) {
      const low = getTierPresetDefaults('low');
      return {
        ...low,
        tierName: 'Software Safe',
        renderDistance: Math.min(settings.renderDistance, 4),
        renderScale: Math.min(settings.renderScale, 0.75),
        maxDpr: 1.0,
        postProcessPreset: 'fast',
        effectiveFrameCap: settings.frameCap,
      };
    }

    const tierOrder: QualityTier[] = ['low', 'medium', 'high'];
    let targetTier: QualityTier;

    if (settings.qualityPreset === 'auto') {
      const baseIdx = tierOrder.indexOf(this.detectedTier);
      const effIdx = Math.max(0, Math.min(2, baseIdx + this.tierOffset - (this.batterySaver ? 1 : 0)));
      targetTier = tierOrder[effIdx];
    } else {
      const baseIdx = tierOrder.indexOf(settings.qualityPreset);
      const effIdx = Math.max(0, baseIdx - (this.batterySaver ? 1 : 0));
      targetTier = tierOrder[effIdx];
    }

    const presetCfg = getTierPresetDefaults(targetTier);
    const isLow = targetTier === 'low';
    const isHigh = targetTier === 'high';

    const shadows = isLow ? false : settings.shadows;
    const bloom = isLow ? false : settings.bloom;
    const godRays = isLow ? false : settings.godRays;
    const fxaa = isLow ? false : settings.fxaa;
    const fancyLeaves = isLow ? false : settings.fancyLeaves;

    const rd =
      settings.qualityPreset === 'auto'
        ? Math.min(settings.renderDistance, presetCfg.renderDistance + (this.tierOffset > 0 ? 1 : 0))
        : settings.renderDistance;

    const renderScale = this.batterySaver
      ? Math.min(settings.renderScale, 0.7)
      : settings.qualityPreset === 'auto'
        ? Math.min(settings.renderScale, presetCfg.renderScale)
        : settings.renderScale;

    const postProcessPreset: GraphicsPreset =
      isLow || (!bloom && !fxaa && !settings.dofOnInventory)
        ? 'fast'
        : isHigh
          ? 'ultra'
          : 'fancy';

    const capLabel = targetTier[0].toUpperCase() + targetTier.slice(1);
    const tierName = this.batterySaver
      ? `${capLabel} (Battery Saver)`
      : settings.qualityPreset === 'auto'
        ? `Auto · ${capLabel}`
        : capLabel;

    const effectiveFrameCap: FrameCap = this.batterySaver ? 30 : settings.frameCap;

    return {
      ...presetCfg,
      tier: targetTier,
      tierName,
      renderDistance: Math.max(3, Math.min(12, rd)),
      renderScale: Math.max(0.5, Math.min(1.0, renderScale)),
      shadows,
      bloom,
      godRays,
      fxaa,
      fancyLeaves,
      postProcessPreset,
      effectiveFrameCap,
    };
  }
}

export function applyQualityPresetToSettings(settings: GameSettings, preset: 'auto' | QualityTier, detectedTier: QualityTier): GameSettings {
  const effective = preset === 'auto' ? detectedTier : preset;
  const cfg = getTierPresetDefaults(effective);
  return {
    ...settings,
    qualityPreset: preset,
    graphicsPreset: cfg.graphicsPreset,
    renderDistance: cfg.renderDistance,
    renderScale: cfg.renderScale,
    shadows: cfg.shadows,
    bloom: cfg.bloom,
    godRays: cfg.godRays,
    fxaa: cfg.fxaa,
    fancyLeaves: cfg.fancyLeaves,
  };
}

/**
 * Safely subscribes to Battery Status API (only where supported — Safari does not expose getBattery).
 */
export function subscribeBatteryPressure(onChange: (lowBattery: boolean, levelPct: number) => void): () => void {
  if (typeof navigator === 'undefined') return () => {};
  const nav = navigator as unknown as {
    getBattery?: () => Promise<{
      level: number;
      charging: boolean;
      addEventListener: (ev: string, fn: () => void) => void;
      removeEventListener: (ev: string, fn: () => void) => void;
    }>;
  };
  if (typeof nav.getBattery !== 'function') return () => {};

  let disposed = false;
  let batteryRef: Awaited<ReturnType<NonNullable<typeof nav.getBattery>>> | null = null;
  const update = () => {
    if (!batteryRef || disposed) return;
    const low = !batteryRef.charging && batteryRef.level < 0.2;
    onChange(low, Math.round(batteryRef.level * 100));
  };

  nav
    .getBattery()
    .then((bat) => {
      if (disposed) return;
      batteryRef = bat;
      update();
      bat.addEventListener('levelchange', update);
      bat.addEventListener('chargingchange', update);
    })
    .catch(() => {
      // Ignore unsupported environments
    });

  return () => {
    disposed = true;
    if (batteryRef) {
      batteryRef.removeEventListener('levelchange', update);
      batteryRef.removeEventListener('chargingchange', update);
    }
  };
}
