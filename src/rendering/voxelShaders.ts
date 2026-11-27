import * as THREE from 'three';

export interface VoxelShaderUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSkyColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uDaylight: { value: number };
  uSimpleWater: { value: number };
}

export function createSharedVoxelUniforms(): VoxelShaderUniforms {
  return {
    uTime: { value: 0 },
    uWindStrength: { value: 1.0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.85, 0.25).normalize() },
    uSkyColor: { value: new THREE.Color(0x63a6f2) },
    uHorizonColor: { value: new THREE.Color(0xbce0ff) },
    uFogColor: { value: new THREE.Color(0xbce0ff) },
    uFogNear: { value: 65 },
    uFogFar: { value: 130 },
    uDaylight: { value: 1.0 },
    uSimpleWater: { value: 0.0 },
  };
}

/**
 * Patches MeshLambertMaterial to support:
 * 1) Atlas-tiled greedy-meshed UVs via per-vertex `aTileOrigin` + tiled `uv` (zero stretching or bleed)
 * 2) Subtle organic per-block world-space brightness variation
 * 3) Vertex wind sway on foliage (`aWind` > 0)
 * While preserving full Three.js directional sun shadows, hemisphere ambient, and scene fog!
 */
export function createTerrainMaterial(
  atlasTexture: THREE.Texture,
  uniforms: VoxelShaderUniforms,
  kind: 'opaque' | 'cutout' | 'transparent'
): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    map: atlasTexture,
    vertexColors: true,
    color: 0xffffff,
    alphaTest: kind === 'cutout' ? 0.42 : 0,
    transparent: kind === 'transparent',
    opacity: kind === 'transparent' ? 0.84 : 1.0,
    depthWrite: kind !== 'transparent',
    side: kind === 'opaque' ? THREE.FrontSide : THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aTileOrigin;
        attribute float aWind;
        uniform float uTime;
        uniform float uWindStrength;
        varying vec2 vTileOrigin;
        varying vec2 vLocalUv;
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTileOrigin = aTileOrigin;
        vLocalUv = uv;
        vec4 wpTmp = modelMatrix * vec4(transformed, 1.0);
        if (aWind > 0.001) {
          float phase = wpTmp.x * 0.72 + wpTmp.z * 0.61 + wpTmp.y * 0.35;
          float gust = sin(uTime * 2.1 + phase) * 0.042 + sin(uTime * 3.7 + phase * 1.9) * 0.016;
          float sway = gust * aWind * uWindStrength;
          transformed.x += sway;
          transformed.z += sway * 0.65;
        }
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vTileOrigin;
        varying vec2 vLocalUv;
        varying vec3 vWorldPos;
        float hashBlock(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 tileFrac = fract(vLocalUv);
          // Keep sub-tile UV edges crisp without wrapping to 0
          vec2 paddedUv = mix(vec2(0.004), vec2(0.996), tileFrac);
          vec2 atlasUv = vTileOrigin + paddedUv * 0.0625;
          vec4 sampledDiffuseColor = texture2D(map, atlasUv);
          // Subtle per-block natural tone variation (+-3.5%)
          float bVar = (hashBlock(floor(vWorldPos - 0.001)) - 0.5) * 0.07;
          sampledDiffuseColor.rgb *= (1.0 + bVar);
          diffuseColor *= sampledDiffuseColor;
        #endif`
      );
  };

  mat.customProgramCacheKey = () => `blockcraft_terrain_${kind}_v2`;
  return mat;
}

/**
 * Custom GLSL Water Shader:
 * - Animated multi-octave wave ripples & perturbed surface normals
 * - Physically-inspired Fresnel transparency & sky reflection + specular sun sparkle
 * - Depth-based turquoise -> deep ocean blue gradient (packed in vColor.g)
 * - Shoreline foam (packed in vColor.b)
 * - Distance fog matching sky horizon
 */
export function createWaterMaterial(uniforms: VoxelShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uSunDir: uniforms.uSunDir,
      uSkyColor: uniforms.uSkyColor,
      uHorizonColor: uniforms.uHorizonColor,
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
      uDaylight: uniforms.uDaylight,
      uSimpleWater: uniforms.uSimpleWater,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSimpleWater;
      attribute vec3 color;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vColor;
      varying float vFogDepth;

      void main() {
        vColor = color;
        vNormal = normal;
        vec3 pos = position;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        if (uSimpleWater < 0.5 && normal.y > 0.5) {
          float w1 = sin(worldPos.x * 1.45 + uTime * 2.1 + worldPos.z * 0.85) * 0.035;
          float w2 = cos(worldPos.z * 1.8 - uTime * 1.65 + worldPos.x * 0.5) * 0.025;
          pos.y += w1 + w2;
          worldPos = modelMatrix * vec4(pos, 1.0);
        }
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uDaylight;
      uniform float uSimpleWater;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vColor;
      varying float vFogDepth;

      void main() {
        float lightLevel = clamp(vColor.r, 0.12, 1.0);
        float depthNorm = clamp(vColor.g, 0.0, 1.0);

        // Shallow turquoise -> deep ocean sapphire
        vec3 shallowCol = vec3(0.14, 0.64, 0.72);
        vec3 deepCol = vec3(0.05, 0.21, 0.46);
        vec3 waterBody = mix(shallowCol, deepCol, smoothstep(0.05, 0.95, depthNorm));
        waterBody *= (0.32 + 0.68 * uDaylight) * lightLevel;

        // Fast LOW-tier water path (skips ripple trig, Fresnel, specular & foam)
        if (uSimpleWater > 0.5) {
          float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
          vec3 col = mix(waterBody, uFogColor, fogFactor);
          gl_FragColor = vec4(col, 0.74);
          return;
        }

        float shoreMask = clamp(vColor.b, 0.0, 1.0);

        // Animated dual-layer procedural ripple normal
        vec2 p = vWorldPos.xz;
        float r1 = sin(p.x * 2.7 + uTime * 2.4 + sin(p.y * 1.9 - uTime * 1.3));
        float r2 = cos(p.y * 3.1 - uTime * 2.0 + cos(p.x * 2.2 + uTime * 1.5));
        float r3 = sin((p.x + p.y) * 5.0 + uTime * 3.1) * 0.45;
        vec3 N = normalize(vNormal + vec3((r1 + r3) * 0.11, 0.0, (r2 - r3) * 0.11));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Fresnel sky reflection
        float ndv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndv, 3.2);
        vec3 skyRefl = mix(uHorizonColor, uSkyColor, 0.45) * (0.55 + 0.45 * uDaylight);
        vec3 col = mix(waterBody, skyRefl, clamp(fresnel * 0.78 + 0.08, 0.0, 0.85));

        // Crisp sun specular glints on ripples
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 72.0) * max(L.y * 1.4, 0.0);
        col += vec3(1.0, 0.96, 0.86) * spec * 0.9;

        // Animated shoreline foam near opaque borders
        float foamWave = sin(p.x * 4.5 + p.y * 3.8 + uTime * 3.2) * 0.5 + 0.5;
        float edgeDist = min(min(fract(p.x), 1.0 - fract(p.x)), min(fract(p.y), 1.0 - fract(p.y)));
        float foam = shoreMask * smoothstep(0.32, 0.04, edgeDist + foamWave * 0.1) * (0.65 + 0.35 * foamWave);
        col = mix(col, vec3(0.88, 0.95, 1.0) * (0.45 + 0.55 * uDaylight), foam * 0.72);

        // Alpha: clearer in shallows when looking down, more opaque at grazing angles & deeper water
        float alpha = clamp(0.46 + depthNorm * 0.28 + fresnel * 0.32 + foam * 0.25, 0.44, 0.92);

        // Distance fog matching sky
        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        col = mix(col, uFogColor, fogFactor);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL Emissive Lava Shader:
 * - Animated convective molten magma veins & glowing crust
 * - High-intensity emissive peaks (blooms cleanly when UnrealBloomPass is active)
 */
export function createLavaMaterial(uniforms: VoxelShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
    },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec3 pos = position;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        if (normal.y > 0.5) {
          pos.y += sin(worldPos.x * 1.6 + uTime * 1.1) * cos(worldPos.z * 1.4 - uTime * 0.9) * 0.025;
          worldPos = modelMatrix * vec4(pos, 1.0);
        }
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec2 p = vWorldPos.xz + vWorldPos.y * 0.35;
        float flow1 = sin(p.x * 2.2 + uTime * 0.9 + cos(p.y * 1.7 - uTime * 0.7));
        float flow2 = cos(p.y * 2.6 - uTime * 0.8 + sin(p.x * 2.1 + uTime * 0.6));
        float heat = clamp((flow1 * 0.5 + flow2 * 0.5) * 0.5 + 0.5, 0.0, 1.0);
        float hotCore = smoothstep(0.58, 0.92, heat);
        float crust = smoothstep(0.32, 0.05, heat);

        vec3 darkCrust = vec3(0.45, 0.11, 0.03);
        vec3 orangeMagma = vec3(1.05, 0.38, 0.05);
        vec3 brightYellow = vec3(1.55, 1.12, 0.32);

        vec3 col = mix(orangeMagma, brightYellow, hotCore);
        col = mix(col, darkCrust, crust * 0.75);

        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        col = mix(col, uFogColor, fogFactor * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
