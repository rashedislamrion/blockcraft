import * as THREE from 'three';
import { BiomeType, WeatherType } from '../types/game';
import { VoxelShaderUniforms } from './voxelShaders';

const DAY_ZENITH = new THREE.Color(0x3a82e8);
const DAY_HORIZON = new THREE.Color(0xaed8ff);
const SUNSET_ZENITH = new THREE.Color(0x35437d);
const SUNSET_HORIZON = new THREE.Color(0xf28b49);
const NIGHT_ZENITH = new THREE.Color(0x050918);
const NIGHT_HORIZON = new THREE.Color(0x121d38);
const STORM_ZENITH = new THREE.Color(0x313c4b);
const STORM_HORIZON = new THREE.Color(0x5b6778);
const UNDERWATER_FOG = new THREE.Color(0x134473);

const DAY_SUN_COLOR = new THREE.Color(0xfff4d6);
const SUNSET_SUN_COLOR = new THREE.Color(0xff964a);
const NIGHT_MOON_COLOR = new THREE.Color(0x88a8e6);
const DAY_HEMI_SKY = new THREE.Color(0xbce0ff);

const _tmpZenith = new THREE.Color();
const _tmpHorizon = new THREE.Color();
const _sunDir = new THREE.Vector3();
const _dummy = new THREE.Object3D();

export interface SkyUpdateResult {
  isNight: boolean;
  daylight: number;
  sunDir: THREE.Vector3;
  lightningFlash: number;
}

export class SkySystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  private readonly skyDome: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly sunMesh: THREE.Mesh;
  private readonly sunGlowMesh: THREE.Mesh;
  private readonly godRayMesh: THREE.Mesh;
  private readonly moonMesh: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly clouds: THREE.InstancedMesh;
  private readonly cloudOffsets: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
  private readonly precipMesh: THREE.InstancedMesh;
  private readonly precipOffsets: Float32Array;
  private readonly fog: THREE.Fog;
  private readonly isSoftwareGl: boolean;

  private cloudDrift = 0;
  private weather: WeatherType = 'clear';
  private weatherIntensity = 0; // smooth 0..1 transition
  private weatherTimer = 240;
  private lightningTimer = 12;
  private lightningFlash = 0;
  private godRaysEnabled = true;
  private weatherParticlesEnabled = true;

  public onThunderFlash?: () => void;

  constructor(scene: THREE.Scene, isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;

    // Directional sun light with texel-snapped PCF soft shadows
    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.35);
    this.sunLight.castShadow = !isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 230;
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.035;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Sky / ground Hemisphere fill light
    this.hemiLight = new THREE.HemisphereLight(0xaad2ff, 0x5c5346, 0.72);
    scene.add(this.hemiLight);

    // Atmospheric fog matched dynamically to sky horizon
    this.fog = new THREE.Fog(0xaed8ff, 48, 128);
    scene.fog = this.fog;
    scene.background = new THREE.Color(0xaed8ff);

    // Physically-inspired gradient Sky Dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: DAY_ZENITH.clone() },
        uHorizon: { value: DAY_HORIZON.clone() },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.2).normalize() },
        uSunGlowColor: { value: new THREE.Color(0xffd28a) },
        uSunGlowStrength: { value: 0.45 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlowColor;
        uniform float uSunGlowStrength;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.52));
          // Horizon atmospheric scattering halo around sun
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 12.0) * 0.45 + pow(sunDot, 96.0) * 0.65;
          col += uSunGlowColor * halo * uSunGlowStrength;
          // Lower hemisphere blends cleanly to horizon
          if (d.y < 0.0) {
            col = mix(uHorizon, uHorizon * 0.65, clamp(-d.y * 2.5, 0.0, 1.0));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(210, 20, 14), this.skyMat);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -10;
    scene.add(this.skyDome);

    // Blocky Sun + soft radial glow + subtle god-ray cone at low angles
    this.sunMesh = new THREE.Mesh(
      new THREE.BoxGeometry(15, 15, 15),
      new THREE.MeshBasicMaterial({ color: 0xfff4b0, fog: false })
    );
    scene.add(this.sunMesh);

    const glowTex = this.createRadialGlowTexture('#fff0a8', '#ff9d3b');
    this.sunGlowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 54),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        opacity: 0.55,
      })
    );
    scene.add(this.sunGlowMesh);

    const rayTex = this.createGodRayTexture();
    this.godRayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(130, 110),
      new THREE.MeshBasicMaterial({
        map: rayTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        opacity: 0.0,
      })
    );
    scene.add(this.godRayMesh);

    // Blocky Moon
    this.moonMesh = new THREE.Mesh(
      new THREE.BoxGeometry(12, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xdce8ff, fog: false })
    );
    scene.add(this.moonMesh);

    // Starfield
    const starCount = 360;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const r = 192;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        color: 0xe6f0ff,
        size: 2.2,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,
        fog: false,
      })
    );
    scene.add(this.stars);

    // Layered Volumetric-Looking Drifting Clouds (two-tier puffs)
    const cloudCount = 56;
    const cloudGeo = new THREE.BoxGeometry(1, 1, 1);
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      fog: true,
    });
    this.clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
    this.clouds.frustumCulled = false;
    for (let i = 0; i < cloudCount; i++) {
      const isUpper = i % 2 === 1;
      const baseIdx = isUpper ? i - 1 : i;
      const bx = isUpper ? this.cloudOffsets[baseIdx].x + (Math.random() - 0.5) * 8 : (Math.random() - 0.5) * 320;
      const bz = isUpper ? this.cloudOffsets[baseIdx].z + (Math.random() - 0.5) * 8 : (Math.random() - 0.5) * 320;
      this.cloudOffsets.push({
        x: bx,
        y: isUpper ? 105.5 + (baseIdx % 3) * 2.5 : 103 + (baseIdx % 3) * 2.5,
        z: bz,
        sx: isUpper ? 8 + Math.random() * 12 : 14 + Math.random() * 20,
        sy: isUpper ? 2.4 : 2.8,
        sz: isUpper ? 8 + Math.random() * 10 : 12 + Math.random() * 16,
      });
    }
    scene.add(this.clouds);

    // Weather precipitation particles (rain streaks / snow flakes via single InstancedMesh)
    const precipCount = isSoftwareGl ? 120 : 420;
    const precipGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
    const precipMat = new THREE.MeshBasicMaterial({
      color: 0xb6d6ff,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.precipMesh = new THREE.InstancedMesh(precipGeo, precipMat, precipCount);
    this.precipMesh.frustumCulled = false;
    this.precipMesh.visible = false;
    this.precipOffsets = new Float32Array(precipCount * 3);
    for (let i = 0; i < precipCount; i++) {
      this.precipOffsets[i * 3] = (Math.random() - 0.5) * 34;
      this.precipOffsets[i * 3 + 1] = Math.random() * 26;
      this.precipOffsets[i * 3 + 2] = (Math.random() - 0.5) * 34;
    }
    scene.add(this.precipMesh);
  }

  private createRadialGlowTexture(innerHex: string, outerHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, innerHex);
    grad.addColorStop(0.35, outerHex);
    grad.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private createGodRayTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, 128, 128);
    g.translate(64, 64);
    for (let i = 0; i < 9; i++) {
      g.save();
      g.rotate((i / 9) * Math.PI * 2 + 0.15);
      const grad = g.createLinearGradient(0, 0, 0, 62);
      grad.addColorStop(0, 'rgba(255, 236, 175, 0.34)');
      grad.addColorStop(0.55, 'rgba(255, 210, 130, 0.12)');
      grad.addColorStop(1, 'rgba(255, 190, 100, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(-4, 4);
      g.lineTo(4, 4);
      g.lineTo(14, 62);
      g.lineTo(-14, 62);
      g.closePath();
      g.fill();
      g.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  public setWeather(w: WeatherType): void {
    this.weather = w;
    this.weatherTimer = w === 'clear' ? 240 + Math.random() * 240 : 90 + Math.random() * 140;
  }

  public getWeather(): WeatherType {
    return this.weather;
  }

  public setGodRaysEnabled(enabled: boolean): void {
    this.godRaysEnabled = enabled;
  }

  public setWeatherParticlesEnabled(enabled: boolean): void {
    this.weatherParticlesEnabled = enabled;
    if (!enabled) {
      this.precipMesh.visible = false;
    }
  }

  public setShadowsEnabled(enabled: boolean, shadowMapSize = 1024, shadowRange = 56): void {
    const active = enabled && !this.isSoftwareGl;
    this.sunLight.castShadow = active;
    if (active) {
      const cam = this.sunLight.shadow.camera;
      if (cam.right !== shadowRange) {
        cam.left = -shadowRange;
        cam.right = shadowRange;
        cam.top = shadowRange;
        cam.bottom = -shadowRange;
        cam.updateProjectionMatrix();
      }
      if (this.sunLight.shadow.mapSize.x !== shadowMapSize) {
        this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
    }
  }

  public update(
    scene: THREE.Scene,
    timeOfDay: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    renderDistanceChunks: number,
    underwater: boolean,
    dt: number,
    biome: BiomeType = 'plains',
    shaderUniforms?: VoxelShaderUniforms
  ): SkyUpdateResult {
    // Natural weather cycle
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      if (this.weather === 'clear') {
        this.setWeather(Math.random() < 0.3 ? 'thunder' : 'rain');
      } else {
        this.setWeather('clear');
      }
    }

    const targetWeather = this.weather === 'clear' ? 0 : this.weather === 'thunder' ? 1.0 : 0.72;
    this.weatherIntensity += (targetWeather - this.weatherIntensity) * Math.min(1, dt * 0.8);

    // Thunder lightning flashes
    if (this.weather === 'thunder') {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 7 + Math.random() * 14;
        this.lightningFlash = 1.0;
        this.onThunderFlash?.();
      }
    }
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.8);

    // Sun & moon orbital math
    const angle = timeOfDay * Math.PI * 2;
    const sunY = Math.sin(angle);
    const sunX = Math.cos(angle);
    const orbitR = 165;
    _sunDir.set(sunX, sunY, -0.22).normalize();

    this.skyDome.position.set(playerX, playerY, playerZ);
    this.sunMesh.position.set(playerX + _sunDir.x * orbitR, playerY + _sunDir.y * orbitR, playerZ + _sunDir.z * orbitR);
    this.sunMesh.lookAt(playerX, playerY, playerZ);
    this.sunGlowMesh.position.copy(this.sunMesh.position);
    this.sunGlowMesh.lookAt(playerX, playerY, playerZ);

    this.moonMesh.position.set(playerX - _sunDir.x * orbitR, playerY - _sunDir.y * orbitR, playerZ - _sunDir.z * orbitR);
    this.moonMesh.lookAt(playerX, playerY, playerZ);

    const daylightRaw = THREE.MathUtils.clamp((sunY + 0.18) / 0.55, 0, 1);
    const stormDim = 1 - this.weatherIntensity * 0.42;
    const daylight = daylightRaw * stormDim;
    const twilight = THREE.MathUtils.clamp(1 - Math.abs(sunY) / 0.28, 0, 1) * (1 - this.weatherIntensity * 0.65);
    const isNight = sunY < -0.08;

    // Sky gradient blend (zenith & horizon)
    _tmpZenith.copy(NIGHT_ZENITH).lerp(DAY_ZENITH, daylightRaw);
    _tmpHorizon.copy(NIGHT_HORIZON).lerp(DAY_HORIZON, daylightRaw);
    if (twilight > 0.01) {
      _tmpZenith.lerp(SUNSET_ZENITH, twilight * 0.55);
      _tmpHorizon.lerp(SUNSET_HORIZON, twilight * 0.72);
    }
    if (this.weatherIntensity > 0.01) {
      _tmpZenith.lerp(STORM_ZENITH, this.weatherIntensity * 0.78);
      _tmpHorizon.lerp(STORM_HORIZON, this.weatherIntensity * 0.78);
    }
    if (this.lightningFlash > 0.01) {
      _tmpZenith.offsetHSL(0, 0, this.lightningFlash * 0.45);
      _tmpHorizon.offsetHSL(0, 0, this.lightningFlash * 0.48);
    }

    this.skyMat.uniforms.uZenith.value.copy(_tmpZenith);
    this.skyMat.uniforms.uHorizon.value.copy(_tmpHorizon);
    this.skyMat.uniforms.uSunDir.value.copy(_sunDir);
    this.skyMat.uniforms.uSunGlowStrength.value =
      Math.max(0, 1 - this.weatherIntensity * 0.9) * (0.28 + twilight * 0.65) * (sunY > -0.15 ? 1 : 0);

    // God rays at low sun angles
    const lowSun = THREE.MathUtils.clamp(1 - Math.abs(sunY - 0.18) / 0.34, 0, 1) * (sunY > -0.05 ? 1 : 0);
    const rayOpacity = this.godRaysEnabled && !underwater ? lowSun * (1 - this.weatherIntensity) * 0.55 : 0;
    this.godRayMesh.visible = rayOpacity > 0.02;
    if (this.godRayMesh.visible) {
      this.godRayMesh.position.set(
        playerX + _sunDir.x * 135,
        playerY + _sunDir.y * 135,
        playerZ + _sunDir.z * 135
      );
      this.godRayMesh.lookAt(playerX, playerY, playerZ);
      (this.godRayMesh.material as THREE.MeshBasicMaterial).opacity = rayOpacity;
    }

    // Fog matched to sky horizon (tightens in rain or underwater)
    const farDist = Math.max(46, renderDistanceChunks * 16 - 4) * (1 - this.weatherIntensity * 0.28);
    if (underwater) {
      (scene.background as THREE.Color).copy(UNDERWATER_FOG);
      this.fog.color.copy(UNDERWATER_FOG);
      this.fog.near = 2;
      this.fog.far = 26;
      this.skyDome.visible = false;
    } else {
      this.skyDome.visible = true;
      (scene.background as THREE.Color).copy(_tmpHorizon);
      this.fog.color.copy(_tmpHorizon);
      this.fog.near = farDist * 0.48;
      this.fog.far = farDist;
    }

    // Texel-snapped sun shadow target prevents shimmering when walking!
    const snap = 2.0;
    const sx = Math.round(playerX / snap) * snap;
    const sy = Math.round(playerY / snap) * snap;
    const sz = Math.round(playerZ / snap) * snap;
    const lx = sunY >= 0 ? _sunDir.x : -_sunDir.x;
    const ly = Math.max(0.28, Math.abs(_sunDir.y));
    this.sunLight.position.set(sx + lx * 86, sy + ly * 86, sz + 28);
    this.sunLight.target.position.set(sx, sy, sz);
    this.sunLight.target.updateMatrixWorld();

    if (sunY >= -0.05) {
      this.sunLight.color.copy(DAY_SUN_COLOR).lerp(SUNSET_SUN_COLOR, twilight * 0.72);
      this.sunLight.intensity = 0.22 + daylight * 0.96 + this.lightningFlash * 1.1;
    } else {
      this.sunLight.color.copy(NIGHT_MOON_COLOR);
      this.sunLight.intensity = 0.22 + this.lightningFlash * 1.1;
    }

    // Zero allocation hemisphere color lerp!
    this.hemiLight.intensity = 0.22 + daylight * 0.48 + this.lightningFlash * 0.4;
    this.hemiLight.color.copy(NIGHT_MOON_COLOR).lerp(DAY_HEMI_SKY, daylight);

    // Stars
    this.stars.position.set(playerX, playerY, playerZ);
    (this.stars.material as THREE.PointsMaterial).opacity = THREE.MathUtils.clamp(
      (1 - daylightRaw) * (1 - this.weatherIntensity) * 0.95,
      0,
      0.95
    );

    // Drifting clouds
    const windMult = 1 + this.weatherIntensity * 1.6;
    this.cloudDrift = (this.cloudDrift + dt * 2.0 * windMult) % 320;
    const cloudMat = this.clouds.material as THREE.MeshLambertMaterial;
    const cloudShade = (0.26 + daylight * 0.74) * (1 - this.weatherIntensity * 0.35);
    cloudMat.color.setRGB(cloudShade, cloudShade, Math.min(1, cloudShade + 0.05));
    for (let i = 0; i < this.cloudOffsets.length; i++) {
      const c = this.cloudOffsets[i];
      let cx = c.x + this.cloudDrift;
      if (cx > 160) cx -= 320;
      _dummy.position.set(playerX + cx, c.y, playerZ + c.z);
      _dummy.scale.set(c.sx, c.sy, c.sz);
      _dummy.updateMatrix();
      this.clouds.setMatrixAt(i, _dummy.matrix);
    }
    this.clouds.instanceMatrix.needsUpdate = true;

    // Weather precipitation particles (snow in tundra, rain everywhere except desert; disabled on LOW tier)
    const showPrecip = this.weatherParticlesEnabled && this.weatherIntensity > 0.12 && biome !== 'desert' && !underwater;
    this.precipMesh.visible = showPrecip;
    if (showPrecip) {
      const isSnow = biome === 'tundra';
      const pMat = this.precipMesh.material as THREE.MeshBasicMaterial;
      pMat.color.setHex(isSnow ? 0xf2f8ff : 0x9ec4f5);
      pMat.opacity = this.weatherIntensity * (isSnow ? 0.85 : 0.52);

      const fallSpeed = isSnow ? 3.2 : 24.0;
      const count = this.precipMesh.count;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let py = this.precipOffsets[i3 + 1] - fallSpeed * dt;
        if (py < -4) py += 26;
        this.precipOffsets[i3 + 1] = py;
        let px = this.precipOffsets[i3];
        if (isSnow) {
          px += Math.sin(py * 0.8 + i) * dt * 1.2;
          if (px > 17) px -= 34;
          else if (px < -17) px += 34;
          this.precipOffsets[i3] = px;
        }
        _dummy.position.set(playerX + px, playerY + py, playerZ + this.precipOffsets[i3 + 2]);
        _dummy.scale.set(isSnow ? 2.4 : 0.85, isSnow ? 0.2 : 1.0, isSnow ? 2.4 : 0.85);
        _dummy.updateMatrix();
        this.precipMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.precipMesh.instanceMatrix.needsUpdate = true;
    }

    // Sync shared voxel shaders (water reflection, lava fog, wind strength)
    if (shaderUniforms) {
      shaderUniforms.uSunDir.value.copy(_sunDir);
      shaderUniforms.uSkyColor.value.copy(_tmpZenith);
      shaderUniforms.uHorizonColor.value.copy(_tmpHorizon);
      shaderUniforms.uFogColor.value.copy(this.fog.color);
      shaderUniforms.uFogNear.value = this.fog.near;
      shaderUniforms.uFogFar.value = this.fog.far;
      shaderUniforms.uDaylight.value = daylight;
      shaderUniforms.uWindStrength.value = 0.85 + this.weatherIntensity * 1.35;
    }

    return { isNight, daylight, sunDir: _sunDir, lightningFlash: this.lightningFlash };
  }

  public dispose(): void {
    this.skyDome.geometry.dispose();
    this.skyMat.dispose();
    this.sunMesh.geometry.dispose();
    (this.sunMesh.material as THREE.Material).dispose();
    this.sunGlowMesh.geometry.dispose();
    ((this.sunGlowMesh.material as THREE.MeshBasicMaterial).map)?.dispose();
    (this.sunGlowMesh.material as THREE.Material).dispose();
    this.godRayMesh.geometry.dispose();
    ((this.godRayMesh.material as THREE.MeshBasicMaterial).map)?.dispose();
    (this.godRayMesh.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    this.clouds.geometry.dispose();
    (this.clouds.material as THREE.Material).dispose();
    this.precipMesh.geometry.dispose();
    (this.precipMesh.material as THREE.Material).dispose();
  }
}
