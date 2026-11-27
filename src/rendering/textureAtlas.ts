import * as THREE from 'three';
import { BLOCK_DEFS, BlockId, getBlockDef, getItemDef, isBlockId, ITEM_DEFS, ItemId, TEX } from '../world/blocks';
import { ATLAS_GRID } from '../world/mesher';

const TILE_PX = 32;
const ATLAS_PX = ATLAS_GRID * TILE_PX; // 512x512 crisp 32x32 pixel-art atlas

function hash2(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r},${g},${b})`;
}

export class TextureAtlas {
  public readonly canvas: HTMLCanvasElement;
  public readonly ctx: CanvasRenderingContext2D;
  private lowCanvas: HTMLCanvasElement | null = null;
  public texture: THREE.CanvasTexture;
  public readonly crackTextures: THREE.CanvasTexture[] = [];
  private readonly iconCache = new Map<number, string>();
  private maxAnisotropy: number;
  private isLowQuality: boolean;

  constructor(maxAnisotropy = 4, lowQuality = false) {
    this.maxAnisotropy = maxAnisotropy;
    this.isLowQuality = lowQuality;

    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_PX;
    this.canvas.height = ATLAS_PX;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas unavailable for texture atlas');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;

    this.drawAllStaticTiles();
    this.texture = this.createAtlasTexture(lowQuality, maxAnisotropy);

    this.buildCrackTextures();
  }

  private getLowResCanvas(): HTMLCanvasElement {
    if (!this.lowCanvas) {
      const lc = document.createElement('canvas');
      lc.width = ATLAS_GRID * 16; // 256x256 (16x16 crisp tiles)
      lc.height = ATLAS_GRID * 16;
      const g = lc.getContext('2d');
      if (g) {
        g.imageSmoothingEnabled = false;
        g.drawImage(this.canvas, 0, 0, ATLAS_PX, ATLAS_PX, 0, 0, lc.width, lc.height);
      }
      this.lowCanvas = lc;
    }
    return this.lowCanvas;
  }

  private createAtlasTexture(lowQuality: boolean, maxAnisotropy: number): THREE.CanvasTexture {
    const srcCanvas = lowQuality ? this.getLowResCanvas() : this.canvas;
    const tex = new THREE.CanvasTexture(srcCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    if (lowQuality) {
      // Crisp 16x16 textures with zero mipmap blur and zero anisotropy overhead
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.anisotropy = 1;
    } else {
      tex.minFilter = THREE.NearestMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = Math.min(4, Math.max(1, maxAnisotropy));
    }
    tex.needsUpdate = true;
    return tex;
  }

  public rebuildTexture(lowQuality: boolean, maxAnisotropy = this.maxAnisotropy, force = false): THREE.CanvasTexture {
    if (!force && lowQuality === this.isLowQuality && maxAnisotropy === this.maxAnisotropy) {
      return this.texture;
    }
    this.isLowQuality = lowQuality;
    this.maxAnisotropy = maxAnisotropy;
    this.texture.dispose();
    this.texture = this.createAtlasTexture(lowQuality, maxAnisotropy);
    return this.texture;
  }

  public markCrackTexturesDirty(): void {
    for (const ct of this.crackTextures) {
      ct.needsUpdate = true;
    }
  }

  private tileOrigin(tileIdx: number): [number, number] {
    const col = tileIdx % ATLAS_GRID;
    const row = Math.floor(tileIdx / ATLAS_GRID);
    return [col * TILE_PX, row * TILE_PX];
  }

  /** Draws a 32x32 micro-textured surface with multi-scale grain + fake directional bevel shading. */
  private fillNoiseTile(tileIdx: number, baseHex: string, variance: number, seed: number, alpha = 1): void {
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
    ctx.globalAlpha = alpha;
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const fine = (hash2(x, y, seed) - 0.5) * 1.4;
        const coarse = (hash2(x >> 1, y >> 1, seed + 17) - 0.5) * 1.2;
        const microRelief = (hash2(x, y - 1, seed + 17) - hash2(x, y + 1, seed + 17)) * 0.25;
        const n = (fine * 0.55 + coarse * 0.45 + microRelief) * variance;
        ctx.fillStyle = shadeHex(baseHex, 1 + n);
        ctx.fillRect(ox + x, oy + y, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawPlanksTile(tileIdx: number, baseHex: string, seed: number): void {
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    for (let y = 0; y < TILE_PX; y++) {
      const plankRow = y >> 3;
      const seam = y % 8 === 0;
      const highlight = y % 8 === 1;
      for (let x = 0; x < TILE_PX; x++) {
        const vertSeam =
          (plankRow === 0 && x === 14) ||
          (plankRow === 1 && x === 28) ||
          (plankRow === 2 && x === 8) ||
          (plankRow === 3 && x === 22);
        const grain = (hash2(x >> 2, y, seed) - 0.5) * 0.14 + (hash2(x, y, seed + 5) - 0.5) * 0.06;
        const factor = seam || vertSeam ? 0.64 : highlight ? 1.07 + grain : 1.0 + grain;
        ctx.fillStyle = shadeHex(baseHex, factor);
        ctx.fillRect(ox + x, oy + y, 1, 1);
      }
    }
  }

  private drawLogSide(tileIdx: number, barkHex: string, darkHex: string, birch = false, seed = 10): void {
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        if (birch) {
          const mark = hash2(x >> 2, y >> 1, seed) > 0.85 && (y % 6 === 2 || y % 6 === 3);
          const n = (hash2(x, y, seed + 1) - 0.5) * 0.1;
          ctx.fillStyle = mark ? darkHex : shadeHex(barkHex, 1 + n);
        } else {
          const ridge = Math.sin(x * 0.85 + hash2(x >> 1, y >> 2, seed) * 1.4) * 0.14;
          const fine = (hash2(x, y >> 1, seed + 3) - 0.5) * 0.16;
          ctx.fillStyle = shadeHex(barkHex, 1 + ridge + fine);
        }
        ctx.fillRect(ox + x, oy + y, 1, 1);
      }
    }
  }

  private drawLogTop(tileIdx: number, barkHex: string, innerHex: string, seed: number): void {
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const dx = x - 15.5;
        const dy = y - 15.5;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const r = Math.hypot(dx, dy);
        const n = (hash2(x, y, seed) - 0.5) * 0.12;
        if (d > 13.0) ctx.fillStyle = shadeHex(barkHex, 1 + n);
        else if (Math.floor(r * 0.85) % 2 === 0) ctx.fillStyle = shadeHex(innerHex, 0.90 + n);
        else ctx.fillStyle = shadeHex(innerHex, 1.06 + n);
        ctx.fillRect(ox + x, oy + y, 1, 1);
      }
    }
  }

  private drawLeavesTile(tileIdx: number, leafHex: string, seed: number): void {
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
    for (let y = 0; y < TILE_PX; y += 2) {
      for (let x = 0; x < TILE_PX; x += 2) {
        const r = hash2(x, y, seed);
        if (r < 0.22) continue;
        const shade = 0.78 + r * 0.36;
        ctx.fillStyle = shadeHex(leafHex, shade);
        ctx.fillRect(ox + x, oy + y, 2, 2);
        // Subtle 1px highlight on leaf cluster tip
        if (r > 0.72) {
          ctx.fillStyle = shadeHex(leafHex, shade * 1.16);
          ctx.fillRect(ox + x, oy + y, 1, 1);
        }
      }
    }
  }

  private drawOreTile(tileIdx: number, oreHex: string, seed: number): void {
    this.fillNoiseTile(tileIdx, '#7d8288', 0.14, seed);
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    const clusters: Array<[number, number, number, number]> = [
      [5, 5, 5, 4],
      [19, 7, 6, 4],
      [10, 17, 6, 5],
      [21, 21, 5, 5],
      [5, 24, 5, 4],
    ];
    for (let c = 0; c < clusters.length; c++) {
      const [cx, cy, cw, ch] = clusters[c];
      for (let dy = 0; dy < ch; dy++) {
        for (let dx = 0; dx < cw; dx++) {
          if (hash2(cx + dx, cy + dy, seed + 51) < 0.32) continue;
          const topLit = dy === 0 ? 1.2 : dy === ch - 1 ? 0.76 : 1.0;
          ctx.fillStyle = shadeHex(oreHex, topLit * (0.9 + hash2(dx, dy, seed + c) * 0.24));
          ctx.fillRect(ox + cx + dx, oy + cy + dy, 1, 1);
        }
      }
    }
  }

  private drawMineralBlock(tileIdx: number, baseHex: string, rimHex: string, seed: number): void {
    this.fillNoiseTile(tileIdx, baseHex, 0.08, seed);
    const [ox, oy] = this.tileOrigin(tileIdx);
    const ctx = this.ctx;
    ctx.strokeStyle = rimHex;
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 2, oy + 2, TILE_PX - 4, TILE_PX - 4);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(ox + 4, oy + 4, TILE_PX - 8, 2);
    ctx.fillRect(ox + 4, oy + 4, 2, TILE_PX - 8);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(ox + 4, oy + TILE_PX - 6, TILE_PX - 8, 2);
    ctx.fillRect(ox + TILE_PX - 6, oy + 4, 2, TILE_PX - 8);
  }

  private drawAllStaticTiles(): void {
    const ctx = this.ctx;

    // Grass top (bright neutral-green base so biome vertex tints look vivid), Dirt, Grass side
    this.fillNoiseTile(TEX.GRASS_TOP, '#62a840', 0.15, 1);
    this.fillNoiseTile(TEX.DIRT, '#755033', 0.16, 2);
    // Tiny pebble flecks in dirt
    {
      const [ox, oy] = this.tileOrigin(TEX.DIRT);
      for (let i = 0; i < 18; i++) {
        const px = Math.floor(hash2(i, 1, 202) * 30);
        const py = Math.floor(hash2(i, 2, 202) * 30);
        ctx.fillStyle = i % 2 === 0 ? '#573a24' : '#947458';
        ctx.fillRect(ox + px, oy + py, 2, 2);
      }
    }

    // Grass side (dirt base + overhanging grass fringe with shadow lip)
    this.fillNoiseTile(TEX.GRASS_SIDE, '#755033', 0.15, 3);
    {
      const [ox, oy] = this.tileOrigin(TEX.GRASS_SIDE);
      for (let x = 0; x < TILE_PX; x++) {
        const drop = 5 + Math.floor(hash2(x >> 1, 0, 31) * 6);
        for (let y = 0; y < drop; y++) {
          const shade = y === drop - 1 ? 0.78 : 0.92 + hash2(x, y, 32) * 0.2;
          ctx.fillStyle = shadeHex('#529834', shade);
          ctx.fillRect(ox + x, oy + y, 1, 1);
        }
        ctx.fillStyle = 'rgba(0,0,0,0.24)';
        ctx.fillRect(ox + x, oy + drop, 1, 1);
      }
    }

    // Snow-grass side
    this.fillNoiseTile(TEX.GRASS_SNOW_SIDE, '#855f3f', 0.14, 63);
    {
      const [ox, oy] = this.tileOrigin(TEX.GRASS_SNOW_SIDE);
      for (let x = 0; x < TILE_PX; x++) {
        const drop = 7 + Math.floor(hash2(x >> 1, 0, 64) * 6);
        for (let y = 0; y < drop; y++) {
          ctx.fillStyle = shadeHex('#eff6fb', 0.93 + hash2(x, y, 65) * 0.08);
          ctx.fillRect(ox + x, oy + y, 1, 1);
        }
      }
    }

    // Stone with subtle horizontal strata cracks
    this.fillNoiseTile(TEX.STONE, '#7e8389', 0.13, 4);
    {
      const [ox, oy] = this.tileOrigin(TEX.STONE);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(ox + 3, oy + 9, 10, 1);
      ctx.fillRect(ox + 17, oy + 21, 11, 1);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(ox + 3, oy + 10, 10, 1);
      ctx.fillRect(ox + 17, oy + 22, 11, 1);
    }

    // Cobblestone & Mossy Cobblestone
    const drawCobble = (tileIdx: number, mossy: boolean, seed: number) => {
      this.fillNoiseTile(tileIdx, '#72767c', 0.18, seed);
      const [ox, oy] = this.tileOrigin(tileIdx);
      for (let row = 0; row < 4; row++) {
        const y0 = row * 8;
        ctx.fillStyle = '#3d4045';
        ctx.fillRect(ox, oy + y0, TILE_PX, 2);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(ox, oy + y0 + 2, TILE_PX, 1);
        const shift = (row % 2) * 6;
        for (let x = shift; x < TILE_PX; x += 11) {
          ctx.fillStyle = '#3d4045';
          ctx.fillRect(ox + x, oy + y0, 2, 8);
        }
      }
      if (mossy) {
        for (let y = 0; y < TILE_PX; y += 2) {
          for (let x = 0; x < TILE_PX; x += 2) {
            const nearSeam = y % 8 <= 2 || x % 11 <= 2;
            if (nearSeam && hash2(x, y, seed + 99) > 0.38) {
              ctx.fillStyle = shadeHex('#427a30', 0.8 + hash2(x, y, seed + 12) * 0.4);
              ctx.fillRect(ox + x, oy + y, 2, 2);
            }
          }
        }
      }
    };
    drawCobble(TEX.COBBLESTONE, false, 5);
    drawCobble(TEX.MOSSY_COBBLESTONE, true, 65);

    // Stone Bricks
    this.fillNoiseTile(TEX.STONE_BRICKS, '#7a7e84', 0.11, 73);
    {
      const [ox, oy] = this.tileOrigin(TEX.STONE_BRICKS);
      ctx.fillStyle = '#474a4f';
      ctx.fillRect(ox, oy + 15, TILE_PX, 2);
      ctx.fillRect(ox, oy + 31, TILE_PX, 1);
      ctx.fillRect(ox + 15, oy, 2, 16);
      ctx.fillRect(ox + 30, oy + 16, 2, 16);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(ox, oy + 1, TILE_PX, 1);
      ctx.fillRect(ox, oy + 17, TILE_PX, 1);
    }

    // Obsidian
    this.fillNoiseTile(TEX.OBSIDIAN, '#1c122a', 0.22, 64);
    {
      const [ox, oy] = this.tileOrigin(TEX.OBSIDIAN);
      for (let i = 0; i < 24; i++) {
        const px = Math.floor(hash2(i, 1, 640) * 28);
        const py = Math.floor(hash2(i, 2, 640) * 28);
        ctx.fillStyle = i % 2 === 0 ? '#3f2461' : '#0f0818';
        ctx.fillRect(ox + px, oy + py, 3, 2);
      }
    }

    // Monster Spawner (dark iron cage bars + glowing core)
    {
      const [ox, oy] = this.tileOrigin(TEX.MONSTER_SPAWNER);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = '#1b2c3a';
      ctx.fillRect(ox, oy, TILE_PX, 4);
      ctx.fillRect(ox, oy + TILE_PX - 4, TILE_PX, 4);
      ctx.fillRect(ox, oy, 4, TILE_PX);
      ctx.fillRect(ox + TILE_PX - 4, oy, 4, TILE_PX);
      for (let b = 8; b < 26; b += 6) {
        ctx.fillRect(ox + b, oy + 4, 2, TILE_PX - 8);
        ctx.fillRect(ox + 4, oy + b, TILE_PX - 8, 2);
      }
      ctx.fillStyle = '#38708c';
      ctx.fillRect(ox + 12, oy + 12, 8, 8);
      ctx.fillStyle = '#ff9c38';
      ctx.fillRect(ox + 14, oy + 14, 4, 4);
    }

    // Sand, Sandstone, Gravel, Snow, Ice, Clay, Bedrock
    this.fillNoiseTile(TEX.SAND, '#dfd194', 0.11, 6);
    this.fillNoiseTile(TEX.SANDSTONE_TOP, '#d6c688', 0.1, 7);
    this.fillNoiseTile(TEX.SANDSTONE_SIDE, '#d1c180', 0.09, 8);
    {
      const [ox, oy] = this.tileOrigin(TEX.SANDSTONE_SIDE);
      ctx.fillStyle = '#af9c5d';
      ctx.fillRect(ox, oy + 8, TILE_PX, 2);
      ctx.fillRect(ox, oy + 22, TILE_PX, 2);
    }
    this.fillNoiseTile(TEX.GRAVEL, '#8b8783', 0.24, 9);
    this.fillNoiseTile(TEX.SNOW, '#eef5fa', 0.05, 10);
    this.fillNoiseTile(TEX.ICE, '#8bc2f5', 0.09, 11, 0.78);
    {
      const [ox, oy] = this.tileOrigin(TEX.ICE);
      ctx.fillStyle = 'rgba(255,255,255,0.48)';
      ctx.fillRect(ox + 4, oy + 4, 8, 2);
      ctx.fillRect(ox + 6, oy + 6, 8, 2);
      ctx.fillRect(ox + 18, oy + 18, 8, 2);
    }
    this.fillNoiseTile(TEX.CLAY, '#9ca4b3', 0.1, 62);
    this.fillNoiseTile(TEX.BEDROCK, '#2b2d32', 0.34, 31);
    this.fillNoiseTile(TEX.STONE_SLAB_TOP, '#969aa0', 0.08, 93);
    {
      const [ox, oy] = this.tileOrigin(TEX.STONE_SLAB_TOP);
      ctx.strokeStyle = '#6c7075';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, TILE_PX - 2, TILE_PX - 2);
    }

    // Static fallback water & lava tiles (for UI icons; in-world liquids use custom GLSL shaders)
    this.fillNoiseTile(TEX.WATER, '#2c78d6', 0.12, 111, 0.85);
    this.fillNoiseTile(TEX.LAVA, '#f2651b', 0.28, 112);

    // Logs, Planks, Leaves
    this.drawLogTop(TEX.OAK_LOG_TOP, '#63492c', '#b48b56', 13);
    this.drawLogSide(TEX.OAK_LOG_SIDE, '#6a4e2f', '#422f1b', false, 14);
    this.drawLogTop(TEX.BIRCH_LOG_TOP, '#d6d2c7', '#cfc294', 15);
    this.drawLogSide(TEX.BIRCH_LOG_SIDE, '#dcd8ce', '#2c2c2c', true, 16);
    this.drawLogTop(TEX.SPRUCE_LOG_TOP, '#46301d', '#8c6640', 17);
    this.drawLogSide(TEX.SPRUCE_LOG_SIDE, '#4a331e', '#2d1e10', false, 18);

    this.drawPlanksTile(TEX.OAK_PLANKS, '#b58a54', 19);
    this.drawPlanksTile(TEX.BIRCH_PLANKS, '#d6c691', 20);
    this.drawPlanksTile(TEX.SPRUCE_PLANKS, '#7b5835', 21);

    this.drawLeavesTile(TEX.OAK_LEAVES, '#4a8e32', 22);
    this.drawLeavesTile(TEX.BIRCH_LEAVES, '#5e993c', 23);
    this.drawLeavesTile(TEX.SPRUCE_LEAVES, '#2f6544', 24);

    // Glass
    {
      const [ox, oy] = this.tileOrigin(TEX.GLASS);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = 'rgba(206, 236, 248, 0.20)';
      ctx.fillRect(ox, oy, TILE_PX, TILE_PX);
      ctx.strokeStyle = 'rgba(222, 244, 255, 0.9)';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, TILE_PX - 2, TILE_PX - 2);
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.fillRect(ox + 6, oy + 5, 4, 2);
      ctx.fillRect(ox + 4, oy + 7, 4, 2);
      ctx.fillRect(ox + 21, oy + 22, 5, 2);
    }

    // Bricks
    this.fillNoiseTile(TEX.BRICKS, '#9f4e3d', 0.13, 26);
    {
      const [ox, oy] = this.tileOrigin(TEX.BRICKS);
      ctx.fillStyle = '#cac4b8';
      for (let y = 0; y < TILE_PX; y += 8) ctx.fillRect(ox, oy + y, TILE_PX, 2);
      for (let row = 0; row < 4; row++) {
        const shift = (row % 2) * 8;
        for (let x = shift; x < TILE_PX; x += 16) ctx.fillRect(ox + x, oy + row * 8, 2, 8);
      }
    }

    // Ores
    this.drawOreTile(TEX.COAL_ORE, '#222327', 27);
    this.drawOreTile(TEX.IRON_ORE, '#dfb694', 28);
    this.drawOreTile(TEX.GOLD_ORE, '#f8ce3d', 29);
    this.drawOreTile(TEX.DIAMOND_ORE, '#47ece6', 30);

    // Mineral blocks
    this.drawMineralBlock(TEX.IRON_BLOCK, '#d7dde3', '#9aa2ab', 84);
    this.drawMineralBlock(TEX.GOLD_BLOCK, '#f5cc42', '#bd8a18', 85);
    this.drawMineralBlock(TEX.DIAMOND_BLOCK, '#4eeae4', '#1b9da3', 86);
    this.drawMineralBlock(TEX.COAL_BLOCK, '#24252a', '#131418', 87);

    // Crafting Table
    this.drawPlanksTile(TEX.CRAFTING_TOP, '#a57543', 32);
    {
      const [ox, oy] = this.tileOrigin(TEX.CRAFTING_TOP);
      ctx.fillStyle = '#4e3319';
      ctx.fillRect(ox + 2, oy + 2, 28, 2);
      ctx.fillRect(ox + 2, oy + 28, 28, 2);
      ctx.fillRect(ox + 2, oy + 2, 2, 28);
      ctx.fillRect(ox + 28, oy + 2, 2, 28);
      ctx.fillRect(ox + 11, oy + 2, 2, 28);
      ctx.fillRect(ox + 20, oy + 2, 2, 28);
      ctx.fillRect(ox + 2, oy + 11, 28, 2);
      ctx.fillRect(ox + 2, oy + 20, 28, 2);
    }
    this.drawPlanksTile(TEX.CRAFTING_SIDE, '#9c6e3f', 33);
    {
      const [ox, oy] = this.tileOrigin(TEX.CRAFTING_SIDE);
      ctx.fillStyle = '#4c321a';
      ctx.fillRect(ox, oy, TILE_PX, 4);
      ctx.fillStyle = '#c5ccd4';
      ctx.fillRect(ox + 6, oy + 10, 6, 12);
      ctx.fillRect(ox + 20, oy + 10, 6, 6);
      ctx.fillStyle = '#6c4724';
      ctx.fillRect(ox + 22, oy + 16, 2, 10);
    }

    // Furnace (unlit & lit)
    this.fillNoiseTile(TEX.FURNACE_TOP, '#6c6f74', 0.1, 34);
    this.fillNoiseTile(TEX.FURNACE_SIDE, '#686b70', 0.12, 35);
    const drawFurnaceFront = (tileIdx: number, lit: boolean) => {
      this.fillNoiseTile(tileIdx, '#66696e', 0.12, 36);
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.fillStyle = '#202226';
      ctx.fillRect(ox + 6, oy + 6, 20, 8);
      ctx.fillRect(ox + 7, oy + 19, 18, 9);
      if (lit) {
        ctx.fillStyle = '#ff6a14';
        ctx.fillRect(ox + 8, oy + 20, 16, 7);
        ctx.fillStyle = '#ffda4f';
        ctx.fillRect(ox + 10, oy + 22, 12, 4);
        ctx.fillStyle = '#fff9c4';
        ctx.fillRect(ox + 13, oy + 23, 6, 2);
      } else {
        ctx.fillStyle = '#383230';
        ctx.fillRect(ox + 9, oy + 23, 14, 4);
      }
    };
    drawFurnaceFront(TEX.FURNACE_FRONT, false);
    drawFurnaceFront(TEX.FURNACE_FRONT_LIT, true);

    // Chest
    this.fillNoiseTile(TEX.CHEST_TOP, '#a87433', 0.1, 37);
    this.fillNoiseTile(TEX.CHEST_SIDE, '#9f6c2e', 0.1, 38);
    this.fillNoiseTile(TEX.CHEST_FRONT, '#a47030', 0.1, 39);
    for (const t of [TEX.CHEST_TOP, TEX.CHEST_SIDE, TEX.CHEST_FRONT]) {
      const [ox, oy] = this.tileOrigin(t);
      ctx.strokeStyle = '#473015';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, TILE_PX - 2, TILE_PX - 2);
      if (t !== TEX.CHEST_TOP) {
        ctx.fillStyle = '#473015';
        ctx.fillRect(ox, oy + 10, TILE_PX, 2);
      }
      if (t === TEX.CHEST_FRONT) {
        ctx.fillStyle = '#e8c452';
        ctx.fillRect(ox + 13, oy + 8, 6, 8);
        ctx.fillStyle = '#755c1f';
        ctx.fillRect(ox + 15, oy + 12, 2, 2);
      }
    }

    // Torch
    {
      const [ox, oy] = this.tileOrigin(TEX.TORCH);
      ctx.fillStyle = '#7a542a';
      ctx.fillRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = '#ff8e1f';
      ctx.fillRect(ox, oy, TILE_PX, 10);
      ctx.fillStyle = '#fff18c';
      ctx.fillRect(ox + 6, oy + 2, 20, 6);
    }

    // 8 Wool colors
    const wools: Array<[number, string]> = [
      [TEX.WOOL_WHITE, '#e8e8e8'],
      [TEX.WOOL_RED, '#bb3832'],
      [TEX.WOOL_ORANGE, '#e07b26'],
      [TEX.WOOL_YELLOW, '#e8ca39'],
      [TEX.WOOL_GREEN, '#4b9032'],
      [TEX.WOOL_CYAN, '#2e8e96'],
      [TEX.WOOL_BLUE, '#3755a9'],
      [TEX.WOOL_PURPLE, '#7c40a3'],
    ];
    wools.forEach(([idx, hex], i) => this.fillNoiseTile(idx, hex, 0.11, 100 + i));

    // Bookshelf
    this.drawPlanksTile(TEX.BOOKSHELF_SIDE, '#b48a55', 49);
    {
      const [ox, oy] = this.tileOrigin(TEX.BOOKSHELF_SIDE);
      const bookColors = ['#b03232', '#316cb0', '#38853f', '#c99c32', '#7a3c9e', '#8c5332'];
      for (const shelfY of [4, 18]) {
        ctx.fillStyle = '#2e2012';
        ctx.fillRect(ox, oy + shelfY, TILE_PX, 10);
        for (let bx = 0; bx < TILE_PX; bx += 4) {
          ctx.fillStyle = bookColors[((bx >> 2) + shelfY) % bookColors.length];
          ctx.fillRect(ox + bx, oy + shelfY, 4, 10);
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(ox + bx + 3, oy + shelfY, 1, 10);
          ctx.fillStyle = 'rgba(255,255,255,0.22)';
          ctx.fillRect(ox + bx + 1, oy + shelfY + 2, 2, 1);
        }
      }
    }

    // TNT
    this.fillNoiseTile(TEX.TNT_TOP, '#c83b2c', 0.1, 50);
    this.fillNoiseTile(TEX.TNT_BOTTOM, '#a93024', 0.1, 52);
    this.fillNoiseTile(TEX.TNT_SIDE, '#cc3a2b', 0.1, 51);
    {
      const [ox, oy] = this.tileOrigin(TEX.TNT_SIDE);
      ctx.fillStyle = '#f0ede4';
      ctx.fillRect(ox, oy + 10, TILE_PX, 12);
      ctx.fillStyle = '#1b1d22';
      ctx.fillRect(ox + 4, oy + 12, 6, 2); ctx.fillRect(ox + 6, oy + 14, 2, 6);
      ctx.fillRect(ox + 12, oy + 12, 2, 8); ctx.fillRect(ox + 14, oy + 14, 2, 2); ctx.fillRect(ox + 16, oy + 16, 2, 2); ctx.fillRect(ox + 18, oy + 12, 2, 8);
      ctx.fillRect(ox + 22, oy + 12, 6, 2); ctx.fillRect(ox + 24, oy + 14, 2, 6);
    }

    // Glowstone Lamp
    this.fillNoiseTile(TEX.GLOWSTONE, '#f4d36e', 0.24, 53);
    {
      const [ox, oy] = this.tileOrigin(TEX.GLOWSTONE);
      ctx.fillStyle = '#fff6c2';
      ctx.fillRect(ox + 6, oy + 6, 8, 8);
      ctx.fillRect(ox + 18, oy + 16, 8, 8);
    }

    // Ladder
    {
      const [ox, oy] = this.tileOrigin(TEX.LADDER);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = '#a67b46';
      ctx.fillRect(ox + 4, oy, 4, TILE_PX);
      ctx.fillRect(ox + 24, oy, 4, TILE_PX);
      for (const ry of [4, 12, 20, 28]) {
        ctx.fillRect(ox + 4, oy + ry, 24, 3);
      }
    }

    // Oak Door
    this.drawPlanksTile(TEX.DOOR_WOOD, '#9f7240', 55);
    {
      const [ox, oy] = this.tileOrigin(TEX.DOOR_WOOD);
      ctx.strokeStyle = '#4e351a';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, TILE_PX - 2, TILE_PX - 2);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(ox + 6, oy + 6, 8, 8);
      ctx.fillRect(ox + 18, oy + 6, 8, 8);
      ctx.fillStyle = '#dec664';
      ctx.fillRect(ox + 24, oy + 18, 4, 4);
    }

    // Cactus
    this.fillNoiseTile(TEX.CACTUS_TOP, '#3e7f34', 0.12, 56);
    this.fillNoiseTile(TEX.CACTUS_SIDE, '#3b7b31', 0.1, 57);
    {
      const [ox, oy] = this.tileOrigin(TEX.CACTUS_SIDE);
      ctx.fillStyle = '#244f1d';
      for (let x = 4; x < TILE_PX; x += 8) ctx.fillRect(ox + x, oy, 2, TILE_PX);
      ctx.fillStyle = '#e0e6bc';
      ctx.fillRect(ox + 2, oy + 6, 2, 2);
      ctx.fillRect(ox + 18, oy + 14, 2, 2);
      ctx.fillRect(ox + 10, oy + 24, 2, 2);
      ctx.fillRect(ox + 26, oy + 22, 2, 2);
    }

    // Farmland (dry & wet)
    const drawFarmland = (tileIdx: number, baseHex: string, furrowHex: string, seed: number) => {
      this.fillNoiseTile(tileIdx, baseHex, 0.12, seed);
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.fillStyle = furrowHex;
      for (let y = 3; y < TILE_PX; y += 6) {
        ctx.fillRect(ox, oy + y, TILE_PX, 2);
      }
    };
    drawFarmland(TEX.FARMLAND_DRY, '#785334', '#4d321c', 67);
    drawFarmland(TEX.FARMLAND_WET, '#4a2e19', '#2b180b', 68);

    // Wheat crop stages 0..3
    const drawCropStage = (tileIdx: number, color: string, heightPx: number, tipColor: string) => {
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      for (let x = 3; x < TILE_PX - 2; x += 5) {
        const h = Math.min(TILE_PX - 2, heightPx + ((x * 7) % 6));
        ctx.fillStyle = color;
        ctx.fillRect(ox + x, oy + TILE_PX - h, 2, h);
        ctx.fillStyle = tipColor;
        ctx.fillRect(ox + x - 1, oy + TILE_PX - h, 4, 4);
      }
    };
    drawCropStage(TEX.WHEAT_STAGE_0, '#4f9932', 8, '#6dc447');
    drawCropStage(TEX.WHEAT_STAGE_1, '#68a634', 15, '#96c949');
    drawCropStage(TEX.WHEAT_STAGE_2, '#a8b038', 22, '#d4c84c');
    drawCropStage(TEX.WHEAT_STAGE_3, '#c7a436', 28, '#edd258');
    drawCropStage(TEX.CARROT_CROP, '#3d8f2c', 18, '#e87822');
    drawCropStage(TEX.POTATO_CROP, '#4a9436', 20, '#d9b56e');

    // Bed textures
    this.fillNoiseTile(TEX.BED_TOP_HEAD, '#f0eee8', 0.06, 74);
    {
      const [ox, oy] = this.tileOrigin(TEX.BED_TOP_HEAD);
      ctx.fillStyle = '#c4322b';
      ctx.fillRect(ox, oy + 16, TILE_PX, 16);
      ctx.fillStyle = '#e8e4dc';
      ctx.fillRect(ox + 4, oy + 3, 24, 11);
    }
    this.fillNoiseTile(TEX.BED_TOP_FOOT, '#c4322b', 0.09, 75);
    this.fillNoiseTile(TEX.BED_SIDE, '#9c2721', 0.1, 76);
    {
      const [ox, oy] = this.tileOrigin(TEX.BED_SIDE);
      ctx.fillStyle = '#9c6e3c';
      ctx.fillRect(ox, oy + 22, TILE_PX, 10);
    }

    // Sign wood
    this.drawPlanksTile(TEX.SIGN_WOOD, '#be9358', 92);

    // Hay bale
    this.fillNoiseTile(TEX.HAY_TOP, '#d4b342', 0.16, 88);
    this.fillNoiseTile(TEX.HAY_SIDE, '#cca939', 0.16, 89);
    {
      const [ox, oy] = this.tileOrigin(TEX.HAY_SIDE);
      ctx.fillStyle = '#a83126';
      ctx.fillRect(ox, oy + 7, TILE_PX, 3);
      ctx.fillRect(ox, oy + 22, TILE_PX, 3);
    }

    // Tall grass
    {
      const [ox, oy] = this.tileOrigin(TEX.TALL_GRASS);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      for (let i = 0; i < 11; i++) {
        const bx = 2 + i * 3;
        const bh = 12 + ((i * 9) % 16);
        ctx.fillStyle = i % 2 === 0 ? '#5ea63e' : '#7ac250';
        ctx.fillRect(ox + bx, oy + TILE_PX - bh, 2, bh);
        if (bh > 16) ctx.fillRect(ox + bx + (i % 2 === 0 ? 2 : -2), oy + TILE_PX - bh, 2, 4);
      }
    }

    // Flowers
    const drawFlower = (tileIdx: number, petalHex: string, centerHex: string) => {
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = '#3d822a';
      ctx.fillRect(ox + 14, oy + 16, 4, 16);
      ctx.fillRect(ox + 10, oy + 24, 4, 2);
      ctx.fillRect(ox + 18, oy + 22, 4, 2);
      ctx.fillStyle = petalHex;
      ctx.fillRect(ox + 10, oy + 8, 12, 10);
      ctx.fillRect(ox + 12, oy + 6, 8, 14);
      ctx.fillStyle = centerHex;
      ctx.fillRect(ox + 14, oy + 10, 4, 4);
    };
    drawFlower(TEX.FLOWER_RED, '#de3434', '#2f1a1a');
    drawFlower(TEX.FLOWER_YELLOW, '#f7d638', '#c9881c');

    // Saplings
    const drawSapling = (tileIdx: number, trunkHex: string, leafHex: string) => {
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = trunkHex;
      ctx.fillRect(ox + 14, oy + 18, 4, 14);
      ctx.fillStyle = leafHex;
      ctx.fillRect(ox + 8, oy + 8, 16, 12);
      ctx.fillRect(ox + 11, oy + 4, 10, 16);
      ctx.fillStyle = shadeHex(leafHex, 1.2);
      ctx.fillRect(ox + 12, oy + 7, 6, 5);
    };
    drawSapling(TEX.OAK_SAPLING, '#6a4e2f', '#3d822a');
    drawSapling(TEX.BIRCH_SAPLING, '#d6d2c7', '#5a9938');
    drawSapling(TEX.SPRUCE_SAPLING, '#4a331e', '#265c3b');

    // Mushrooms
    const drawMushroom = (tileIdx: number, capHex: string, spots: boolean) => {
      const [ox, oy] = this.tileOrigin(tileIdx);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      ctx.fillStyle = '#e5dcc8';
      ctx.fillRect(ox + 13, oy + 20, 6, 12);
      ctx.fillStyle = capHex;
      ctx.fillRect(ox + 7, oy + 12, 18, 9);
      ctx.fillRect(ox + 10, oy + 9, 12, 12);
      if (spots) {
        ctx.fillStyle = '#f5f2ea';
        ctx.fillRect(ox + 10, oy + 14, 3, 3);
        ctx.fillRect(ox + 18, oy + 12, 3, 3);
        ctx.fillRect(ox + 15, oy + 17, 2, 2);
      }
    };
    drawMushroom(TEX.MUSHROOM_RED, '#cc3228', true);
    drawMushroom(TEX.MUSHROOM_BROWN, '#8f694b', false);

    // Fire
    {
      const [ox, oy] = this.tileOrigin(TEX.FIRE);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      for (let x = 2; x < TILE_PX - 2; x += 4) {
        const h = 14 + ((x * 11) % 16);
        ctx.fillStyle = '#ff5912';
        ctx.fillRect(ox + x, oy + TILE_PX - h, 4, h);
        ctx.fillStyle = '#ffb82e';
        ctx.fillRect(ox + x + 1, oy + TILE_PX - Math.floor(h * 0.72), 2, Math.floor(h * 0.72));
        ctx.fillStyle = '#fff6a6';
        ctx.fillRect(ox + x + 1, oy + TILE_PX - Math.floor(h * 0.35), 2, Math.floor(h * 0.35));
      }
    }

    // Sugar cane
    {
      const [ox, oy] = this.tileOrigin(TEX.SUGAR_CANE);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
      for (const sx of [5, 14, 23]) {
        ctx.fillStyle = '#79b854';
        ctx.fillRect(ox + sx, oy + 2, 4, 30);
        ctx.fillStyle = '#538a34';
        ctx.fillRect(ox + sx, oy + 10, 4, 2);
        ctx.fillRect(ox + sx, oy + 22, 4, 2);
      }
    }
  }

  /** No-op: Water & Lava animation is now 100% GPU GLSL shader-driven (zero atlas re-uploads!). */
  public updateAnimatedTiles(_elapsedSeconds: number): void {
    // Intentionally empty — prevents 5 Hz full-atlas GPU stalls
  }

  private buildCrackTextures(): void {
    for (let stage = 0; stage < 8; stage++) {
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, 32, 32);
      g.fillStyle = 'rgba(0, 0, 0, 0.76)';
      const lines = (stage + 1) * 7;
      for (let i = 0; i < lines; i++) {
        const cx = 16 + Math.round((hash2(i, stage, 701) - 0.5) * (stage + 2) * 3.8);
        const cy = 16 + Math.round((hash2(stage, i, 702) - 0.5) * (stage + 2) * 3.8);
        g.fillRect(Math.max(0, Math.min(30, cx)), Math.max(0, Math.min(30, cy)), 2, 2);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.needsUpdate = true;
      this.crackTextures.push(tex);
    }
  }

  public getItemIconUrl(itemId: number): string {
    if (itemId === 0) return '';
    const cached = this.iconCache.get(itemId);
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 48;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;

    if (isBlockId(itemId)) {
      const def = getBlockDef(itemId);
      if (itemId === BlockId.TORCH) {
        g.fillStyle = '#6c4923';
        g.fillRect(21, 18, 6, 24);
        g.fillStyle = '#8b6132';
        g.fillRect(21, 18, 3, 24);
        g.fillStyle = '#ff7b1c';
        g.fillRect(18, 10, 12, 10);
        g.fillStyle = '#ffcb3d';
        g.fillRect(20, 8, 8, 9);
        g.fillStyle = '#fff9ba';
        g.fillRect(22, 10, 4, 5);
      } else if (itemId === BlockId.BED) {
        g.fillStyle = '#8c5e2e';
        g.fillRect(6, 28, 36, 10);
        g.fillStyle = '#c4322b';
        g.fillRect(6, 18, 26, 12);
        g.fillStyle = '#f2efe6';
        g.fillRect(30, 16, 12, 12);
      } else if (itemId === BlockId.SIGN) {
        g.fillStyle = '#8a6234';
        g.fillRect(22, 26, 4, 16);
        g.fillStyle = '#be9358';
        g.fillRect(8, 10, 32, 18);
        g.fillStyle = '#6e4c24';
        g.fillRect(12, 15, 24, 2);
        g.fillRect(14, 21, 18, 2);
      } else if (def.shape === 'cross' || def.shape === 'ladder' || def.shape === 'crop' || def.shape === 'fire') {
        const [ox, oy] = this.tileOrigin(def.textures.side);
        g.drawImage(this.canvas, ox, oy, TILE_PX, TILE_PX, 6, 6, 36, 36);
      } else {
        this.drawIsometricBlockIcon(g, def.textures.top, def.textures.front ?? def.textures.side, def.textures.side, def.shape === 'slab');
      }
    } else {
      this.drawPixelItemIcon(g, itemId);
    }

    const url = c.toDataURL();
    this.iconCache.set(itemId, url);
    return url;
  }

  private drawIsometricBlockIcon(
    g: CanvasRenderingContext2D,
    topTile: number,
    leftTile: number,
    rightTile: number,
    halfHeight = false
  ): void {
    const [tx, ty] = this.tileOrigin(topTile);
    const [lx, ly] = this.tileOrigin(leftTile);
    const [rx, ry] = this.tileOrigin(rightTile);
    const yShift = halfHeight ? 8 : 0;
    const hScale = halfHeight ? 0.6 : 1.15;

    g.save();
    g.translate(24, 6 + yShift);
    g.transform(1, 0.5, -1, 0.5, 0, 0);
    g.drawImage(this.canvas, tx, ty, TILE_PX, TILE_PX, 0, 0, 17, 17);
    g.restore();

    g.save();
    g.translate(7, 14.5 + yShift);
    g.transform(1, 0.5, 0, hScale, 0, 0);
    g.drawImage(this.canvas, lx, ly, TILE_PX, TILE_PX, 0, 0, 17, 17);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(0, 0, 17, 17);
    g.restore();

    g.save();
    g.translate(24, 23 + yShift);
    g.transform(1, -0.5, 0, hScale, 0, 0);
    g.drawImage(this.canvas, rx, ry, TILE_PX, TILE_PX, 0, 0, 17, 17);
    g.fillStyle = 'rgba(0,0,0,0.34)';
    g.fillRect(0, 0, 17, 17);
    g.restore();
  }

  private drawPixelItemIcon(g: CanvasRenderingContext2D, itemId: number): void {
    const def = getItemDef(itemId);
    if (!def) return;
    const p = (x: number, y: number, w: number, h: number, color: string) => {
      g.fillStyle = color;
      g.fillRect(x * 3, y * 3, w * 3, h * 3);
    };

    const c = def.color;
    const a = def.accentColor ?? shadeHex(c, 0.72);
    const handle = '#7b532c';

    if (def.toolCategory === 'pickaxe') {
      for (let i = 0; i < 8; i++) p(3 + i, 12 - i, 1, 1, handle);
      p(5, 2, 6, 2, c); p(11, 3, 2, 2, c); p(12, 5, 2, 4, a); p(4, 3, 2, 2, a);
      return;
    }
    if (def.toolCategory === 'axe') {
      for (let i = 0; i < 9; i++) p(3 + i, 12 - i, 1, 1, handle);
      p(6, 2, 5, 3, c); p(5, 3, 3, 4, a); p(9, 4, 3, 2, c);
      return;
    }
    if (def.toolCategory === 'shovel') {
      for (let i = 0; i < 8; i++) p(3 + i, 12 - i, 1, 1, handle);
      p(10, 2, 4, 4, c); p(11, 3, 2, 2, a);
      return;
    }
    if (def.toolCategory === 'hoe') {
      for (let i = 0; i < 9; i++) p(3 + i, 12 - i, 1, 1, handle);
      p(7, 2, 5, 2, c); p(6, 3, 2, 2, a);
      return;
    }
    if (def.toolCategory === 'shears') {
      p(4, 4, 3, 5, c); p(9, 4, 3, 5, c); p(6, 7, 4, 3, a); p(4, 10, 3, 3, '#c73a32'); p(9, 10, 3, 3, '#c73a32');
      return;
    }
    if (itemId === ItemId.FLINT_AND_STEEL) {
      p(4, 4, 5, 6, c); p(5, 6, 3, 3, '#1d2229'); p(9, 8, 4, 5, a); p(10, 5, 2, 2, '#ffb536');
      return;
    }
    if (itemId === ItemId.BUCKET || itemId === ItemId.WATER_BUCKET || itemId === ItemId.LAVA_BUCKET || itemId === ItemId.MILK_BUCKET) {
      p(3, 5, 10, 8, c); p(4, 12, 8, 2, '#8b939c'); p(5, 4, 6, 2, '#6c737c');
      if (itemId !== ItemId.BUCKET) p(4, 5, 8, 3, a);
      return;
    }
    if (def.toolCategory === 'sword') {
      p(2, 12, 2, 2, handle); p(4, 10, 2, 2, handle); p(4, 8, 5, 2, a);
      for (let i = 0; i < 7; i++) p(6 + i, 9 - i, 2, 2, c);
      return;
    }
    if (def.toolCategory === 'bow') {
      p(5, 2, 3, 1, c); p(8, 3, 2, 2, c); p(10, 5, 1, 6, c); p(8, 11, 2, 2, c); p(5, 13, 3, 1, c);
      p(5, 3, 1, 10, a);
      return;
    }
    if (def.armorSlot === 'helmet') {
      p(3, 4, 10, 7, c); p(5, 8, 6, 3, '#171920'); p(4, 4, 8, 2, a);
      return;
    }
    if (def.armorSlot === 'chestplate') {
      p(2, 3, 12, 4, c); p(4, 3, 8, 10, c); p(6, 3, 4, 2, '#171920'); p(5, 6, 6, 4, a);
      return;
    }
    if (def.armorSlot === 'leggings') {
      p(4, 3, 8, 4, c); p(4, 7, 3, 6, c); p(9, 7, 3, 6, c); p(4, 3, 8, 2, a);
      return;
    }
    if (def.armorSlot === 'boots') {
      p(3, 6, 4, 6, c); p(9, 6, 4, 6, c); p(2, 10, 5, 2, a); p(9, 10, 5, 2, a);
      return;
    }
    if (itemId === ItemId.STICK) {
      for (let i = 0; i < 10; i++) p(3 + i, 12 - i, 2, 1, i % 2 === 0 ? c : a);
      return;
    }
    if (itemId === ItemId.DIAMOND) {
      p(6, 3, 4, 10, c); p(4, 5, 8, 6, c); p(3, 6, 10, 4, a); p(6, 5, 3, 3, '#c8ffff');
      return;
    }
    if (itemId === ItemId.IRON_INGOT || itemId === ItemId.GOLD_INGOT || itemId === ItemId.BRICK_ITEM) {
      p(3, 6, 10, 5, c); p(4, 5, 8, 2, a); p(4, 7, 6, 2, '#ffffff44');
      return;
    }
    if (itemId === ItemId.CARROT) {
      p(9, 3, 4, 3, a); p(5, 6, 6, 4, c); p(3, 9, 4, 4, c);
      return;
    }
    if (itemId === ItemId.WHEAT_SEEDS) {
      p(4, 5, 3, 2, c); p(9, 6, 3, 2, a); p(6, 9, 3, 2, c); p(10, 10, 2, 2, a);
      return;
    }
    if (itemId === ItemId.BOWL || itemId === ItemId.MUSHROOM_STEW) {
      p(3, 7, 10, 4, '#8c5e2e'); p(5, 11, 6, 2, '#69441f');
      if (itemId === ItemId.MUSHROOM_STEW) p(4, 6, 8, 3, c);
      return;
    }
    if (def.foodRestore) {
      p(3, 5, 10, 7, c); p(5, 4, 6, 9, c); p(5, 6, 5, 4, a); p(6, 6, 2, 2, '#ffffff44');
      return;
    }
    p(4, 4, 8, 8, c); p(5, 3, 6, 10, c); p(5, 5, 4, 4, a);
  }

  public dispose(): void {
    this.texture.dispose();
    for (const ct of this.crackTextures) ct.dispose();
  }
}

export function getAllBlockIds(): number[] {
  return Object.keys(BLOCK_DEFS).map(Number).filter((id) => id > 0);
}

export function getAllItemIds(): number[] {
  return Object.keys(ITEM_DEFS).map(Number);
}
