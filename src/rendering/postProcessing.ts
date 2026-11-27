import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GraphicsPreset } from '../types/game';
export { AdaptiveQualityController } from '../systems/deviceQuality';
export type { EffectiveQualityState } from '../systems/deviceQuality';

/**
 * Unified lightweight finish pass:
 * - Underwater animated light caustics & aquatic refraction tint
 * - Optional subtle depth-of-field blur when inventory modal is open
 * - Subtle atmospheric vignette
 * - Optional single-pass luma-based FXAA edge smoothing
 */
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uTime: { value: 0 },
    uUnderwater: { value: 0 },
    uBlurAmount: { value: 0 },
    uFxaaEnabled: { value: 1 },
    uVignette: { value: 0.22 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uUnderwater;
    uniform float uBlurAmount;
    uniform float uFxaaEnabled;
    uniform float uVignette;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec2 uv = vUv;

      // Subtle underwater ripple distortion
      if (uUnderwater > 0.01) {
        uv.x += sin(uv.y * 22.0 + uTime * 3.1) * 0.0022 * uUnderwater;
        uv.y += cos(uv.x * 18.0 + uTime * 2.5) * 0.0018 * uUnderwater;
      }

      vec3 cM = texture2D(tDiffuse, uv).rgb;
      vec3 col = cM;

      // Optional inventory-open soft DOF blur OR lightweight FXAA
      if (uBlurAmount > 0.02) {
        float r = 2.6 * uBlurAmount;
        vec3 acc = cM * 0.28;
        acc += texture2D(tDiffuse, uv + vec2(r, r) * texel).rgb * 0.18;
        acc += texture2D(tDiffuse, uv + vec2(-r, r) * texel).rgb * 0.18;
        acc += texture2D(tDiffuse, uv + vec2(r, -r) * texel).rgb * 0.18;
        acc += texture2D(tDiffuse, uv + vec2(-r, -r) * texel).rgb * 0.18;
        col = acc;
      } else if (uFxaaEnabled > 0.5) {
        vec3 cNW = texture2D(tDiffuse, uv + vec2(-1.0, -1.0) * texel).rgb;
        vec3 cNE = texture2D(tDiffuse, uv + vec2(1.0, -1.0) * texel).rgb;
        vec3 cSW = texture2D(tDiffuse, uv + vec2(-1.0, 1.0) * texel).rgb;
        vec3 cSE = texture2D(tDiffuse, uv + vec2(1.0, 1.0) * texel).rgb;
        float lM = luma(cM);
        float lMin = min(lM, min(min(luma(cNW), luma(cNE)), min(luma(cSW), luma(cSE))));
        float lMax = max(lM, max(max(luma(cNW), luma(cNE)), max(luma(cSW), luma(cSE))));
        if (lMax - lMin > 0.085) {
          col = mix(cM, (cNW + cNE + cSW + cSE) * 0.25, 0.35);
        }
      }

      // Underwater caustics shimmer + blue-teal absorption
      if (uUnderwater > 0.01) {
        float caust1 = sin(uv.x * 28.0 + uTime * 2.2 + sin(uv.y * 22.0 - uTime * 1.6));
        float caust2 = cos(uv.y * 30.0 - uTime * 1.9 + cos(uv.x * 24.0 + uTime * 1.4));
        float caustic = smoothstep(0.62, 1.0, (caust1 * 0.5 + caust2 * 0.5) * 0.5 + 0.5);
        col = mix(col, col * vec3(0.52, 0.84, 1.06) + vec3(0.05, 0.16, 0.24) * caustic, uUnderwater * 0.72);
      }

      // Soft cinematic vignette
      float dist = distance(vUv, vec2(0.5));
      float vig = smoothstep(0.45, 0.96, dist);
      col *= 1.0 - vig * uVignette;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostProcessPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isSoftwareGl: boolean;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private finishPass: ShaderPass | null = null;
  private loadingPromise: Promise<void> | null = null;
  private disposed = false;

  private enabled = false;
  private lastPreset: GraphicsPreset = 'fast';
  private lastBloom = false;
  private lastFxaa = true;
  private lastWidth = 1280;
  private lastHeight = 720;
  private lastPixelRatio = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    isSoftwareGl: boolean,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.isSoftwareGl = isSoftwareGl;
  }

  /**
   * Code-split lazy loader: Three.js post-processing passes are only downloaded & initialized
   * when the device actually enables MEDIUM/HIGH post-processing. LOW/mobile devices pay 0 bytes!
   */
  private ensureComposerAsync(): void {
    if (this.composer || this.loadingPromise || this.disposed) return;
    this.loadingPromise = Promise.all([
      import('three/examples/jsm/postprocessing/EffectComposer.js'),
      import('three/examples/jsm/postprocessing/RenderPass.js'),
      import('three/examples/jsm/postprocessing/UnrealBloomPass.js'),
      import('three/examples/jsm/postprocessing/ShaderPass.js'),
    ])
      .then(([{ EffectComposer: EC }, { RenderPass: RP }, { UnrealBloomPass: UBP }, { ShaderPass: SP }]) => {
        if (this.disposed) return;
        const w = Math.max(1, this.lastWidth);
        const h = Math.max(1, this.lastHeight);
        const composer = new EC(this.renderer);
        composer.addPass(new RP(this.scene, this.camera));

        const bloom = new UBP(
          new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
          0.26,
          0.45,
          0.95,
        );
        composer.addPass(bloom);

        const finish = new SP(FinishShader);
        finish.uniforms.uResolution.value.set(w * this.lastPixelRatio, h * this.lastPixelRatio);
        composer.addPass(finish);

        this.composer = composer;
        this.bloomPass = bloom;
        this.finishPass = finish;
        this.applyPassSettings();
      })
      .catch(() => {
        // Fallback to direct renderer.render() if dynamic chunk fails offline
        this.enabled = false;
      })
      .finally(() => {
        this.loadingPromise = null;
      });
  }

  private applyPassSettings(): void {
    if (!this.composer || !this.bloomPass || !this.finishPass) return;
    this.composer.setPixelRatio(this.lastPixelRatio);
    this.composer.setSize(this.lastWidth, this.lastHeight);
    this.bloomPass.enabled = this.lastBloom;
    this.bloomPass.strength = this.lastPreset === 'ultra' ? 0.34 : 0.22;
    this.finishPass.uniforms.uFxaaEnabled.value = this.lastFxaa ? 1.0 : 0.0;
    this.finishPass.uniforms.uResolution.value.set(
      this.lastWidth * this.lastPixelRatio,
      this.lastHeight * this.lastPixelRatio,
    );
  }

  public configure(
    preset: GraphicsPreset,
    bloomEnabled: boolean,
    width: number,
    height: number,
    pixelRatio: number,
    fxaaEnabled = true,
  ): void {
    this.lastPreset = preset;
    this.lastBloom = bloomEnabled;
    this.lastFxaa = fxaaEnabled;
    this.lastWidth = Math.max(1, width);
    this.lastHeight = Math.max(1, height);
    this.lastPixelRatio = pixelRatio;

    if (this.isSoftwareGl || preset === 'fast') {
      this.enabled = false;
      return;
    }
    this.enabled = true;
    if (!this.composer) {
      this.ensureComposerAsync();
    } else {
      this.applyPassSettings();
    }
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.lastWidth = Math.max(1, width);
    this.lastHeight = Math.max(1, height);
    this.lastPixelRatio = pixelRatio;
    if (!this.composer || !this.finishPass) return;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.lastWidth, this.lastHeight);
    this.finishPass.uniforms.uResolution.value.set(
      this.lastWidth * pixelRatio,
      this.lastHeight * pixelRatio,
    );
  }

  /** Rebuilds render targets after WebGL context loss/restoration. */
  public rebuild(): void {
    if (this.composer) {
      this.bloomPass?.dispose();
      this.composer.dispose();
      this.composer = null;
      this.bloomPass = null;
      this.finishPass = null;
    }
    if (this.enabled) {
      this.ensureComposerAsync();
    }
  }

  public render(elapsedTime: number, underwater: boolean, blurMenu: boolean): void {
    if (!this.enabled || !this.composer || !this.finishPass) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.finishPass.uniforms.uTime.value = elapsedTime;
    this.finishPass.uniforms.uUnderwater.value = underwater ? 1.0 : 0.0;
    this.finishPass.uniforms.uBlurAmount.value = blurMenu ? 1.0 : 0.0;
    this.composer.render();
  }

  public dispose(): void {
    this.disposed = true;
    this.bloomPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.finishPass = null;
  }
}
