import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveQualityController,
  applyQualityPresetToSettings,
  DeviceProbeInput,
  getTierPresetDefaults,
  selectAutoQualityTier,
} from './deviceQuality';
import { DEFAULT_SETTINGS } from '../types/game';

const BASE_PROBE: DeviceProbeInput = {
  hasTouch: false,
  userAgent: 'Mozilla/5.0',
  screenWidth: 1920,
  screenHeight: 1080,
  devicePixelRatio: 1,
  hardwareConcurrency: 8,
  deviceMemoryGb: 16,
  rendererString: 'ANGLE (NVIDIA GeForce RTX 3070 Direct3D11)',
  maxTextureSize: 16384,
  webglVersion: 2,
  supportsPointerLock: true,
  supportsOffscreenCanvas: true,
  supportsWorkers: true,
};

describe('Device Detection & Automatic Quality Tier Selector', () => {
  it('classifies dedicated desktop GPUs as HIGH', () => {
    assert.equal(selectAutoQualityTier(BASE_PROBE), 'high');
  });

  it('classifies integrated laptop GPUs as MEDIUM', () => {
    assert.equal(
      selectAutoQualityTier({
        ...BASE_PROBE,
        screenWidth: 1366,
        screenHeight: 768,
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        rendererString: 'ANGLE (Intel(R) Iris(R) Xe Graphics)',
      }),
      'medium',
    );
  });

  it('classifies modern flagship phones as MEDIUM and budget phones as LOW', () => {
    assert.equal(
      selectAutoQualityTier({
        ...BASE_PROBE,
        hasTouch: true,
        screenWidth: 390,
        screenHeight: 844,
        devicePixelRatio: 3,
        hardwareConcurrency: 6,
        deviceMemoryGb: 6,
        rendererString: 'Apple GPU',
      }),
      'medium',
    );
    assert.equal(
      selectAutoQualityTier({
        ...BASE_PROBE,
        hasTouch: true,
        screenWidth: 360,
        screenHeight: 640,
        devicePixelRatio: 2,
        hardwareConcurrency: 4,
        deviceMemoryGb: 3,
        rendererString: 'Mali-T830',
      }),
      'low',
    );
  });

  it('forces LOW for WebGL1, small texture limits, or software renderers', () => {
    assert.equal(selectAutoQualityTier({ ...BASE_PROBE, webglVersion: 1 }), 'low');
    assert.equal(selectAutoQualityTier({ ...BASE_PROBE, maxTextureSize: 2048 }), 'low');
    assert.equal(
      selectAutoQualityTier({ ...BASE_PROBE, rendererString: 'Google SwiftShader' }),
      'low',
    );
  });

  it('enforces tier DPR caps and sensible graphics defaults per tier', () => {
    const low = getTierPresetDefaults('low');
    const med = getTierPresetDefaults('medium');
    const high = getTierPresetDefaults('high');

    assert.ok(low.maxDpr <= 1.25);
    assert.equal(low.shadows, false);
    assert.equal(low.bloom, false);
    assert.equal(low.simpleWater, true);
    assert.equal(low.weatherParticles, false);
    assert.equal(low.atlasTilePx, 16);

    assert.ok(med.maxDpr <= 1.5);
    assert.equal(med.shadows, true);
    assert.equal(med.atlasTilePx, 32);

    assert.ok(high.maxDpr <= 2.0);
    assert.equal(high.shadows, true);
    assert.equal(high.bloom, true);
    assert.ok(high.renderDistance >= 8);
  });
});

describe('AdaptiveQualityController Hysteresis & Battery Saver', () => {
  it('steps down after 3 seconds below 30 FPS and respects cooldown hysteresis', () => {
    const ctrl = new AdaptiveQualityController(false, 'high');
    const settings = applyQualityPresetToSettings(DEFAULT_SETTINGS, 'auto', 'high');

    assert.equal(ctrl.resolve(settings).tier, 'high');

    // 2.5s below 30 FPS should NOT step down yet
    assert.equal(ctrl.sample(24, 1.0, true), false);
    assert.equal(ctrl.sample(24, 1.5, true), false);
    assert.equal(ctrl.resolve(settings).tier, 'high');

    // Crossing 3.0s steps down from high -> medium
    assert.equal(ctrl.sample(22, 0.6, true), true);
    assert.equal(ctrl.resolve(settings).tier, 'medium');

    // Cooldown prevents immediate oscillation even if FPS spikes or drops
    assert.equal(ctrl.sample(20, 1.0, true), false);
    assert.equal(ctrl.sample(60, 1.0, true), false);
    assert.equal(ctrl.resolve(settings).tier, 'medium');
  });

  it('steps up only after 10 consecutive seconds above 58 FPS', () => {
    const ctrl = new AdaptiveQualityController(false, 'medium');
    const settings = applyQualityPresetToSettings(DEFAULT_SETTINGS, 'auto', 'medium');

    for (let i = 0; i < 9; i++) {
      assert.equal(ctrl.sample(60, 1.0, true), false);
    }
    assert.equal(ctrl.resolve(settings).tier, 'medium');

    // 10th second triggers upgrade to high
    assert.equal(ctrl.sample(60, 1.1, true), true);
    assert.equal(ctrl.resolve(settings).tier, 'high');
  });

  it('caps frame rate to 30 FPS and steps quality down in battery saver mode', () => {
    const ctrl = new AdaptiveQualityController(false, 'high');
    const settings = applyQualityPresetToSettings(DEFAULT_SETTINGS, 'auto', 'high');
    ctrl.setBatterySaver(true);

    const eff = ctrl.resolve(settings);
    assert.equal(eff.effectiveFrameCap, 30);
    assert.equal(eff.tier, 'medium');
    assert.ok(eff.renderScale <= 0.7);
  });
});
