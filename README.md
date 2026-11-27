# BlockCraft

A 100% client-side 3D voxel sandbox survival game built with React 19, TypeScript, Vite, Three.js, Web Workers, Web Audio API, and IndexedDB. Zero external assets, zero API keys, and zero backend required.

## Features
- **High-Performance Voxel Engine**: Multi-worker terrain generation & greedy meshing, single 32×32 procedural texture atlas, frame-budgeted GPU uploads, adaptive quality scaling, and configurable render scale (50%–100%).
- **Realistic Graphics**: Smooth per-vertex ambient occlusion + sky/block light propagation, texel-snapped directional sun shadows, atmospheric sky dome with sunrise/sunset/stars/clouds/god rays, animated GLSL water & lava shaders, wind-swaying biome-tinted foliage, weather (rain, snow, thunderstorms), and configurable post-processing (Fast / Fancy / Ultra).
- **Authentic Survival & Creative Gameplay**: 85+ block types, 125+ crafting recipes with interactive Recipe Book, realistic fluids (source/flowing water & lava, infinite water sources, obsidian/cobblestone formation), gravity blocks, crop farming & tree growth, underground dungeons & plains cabins, full mob AI (breeding, shearing, milking, wall-climbing spiders, burning undead, hissing creepers), beds, durability, and slash commands.
- **PWA & Cross-Input Support**: Installable offline-capable Progressive Web App with customizable touch controls, gamepad support, and automatic device quality tiers.

## Local World Saves
BlockCraft saves all worlds and player progress **locally in your browser using IndexedDB** (with automatic fallback to `localStorage` or in-memory storage in restricted environments). You can also export and import JSON world backups directly from the Load World menu.

## Controls
- **WASD**: Move | **Mouse**: Look | **Space**: Jump (double-tap to fly in Creative) | **Shift**: Sneak (edge-safe) | **Ctrl / Double-W**: Sprint
- **Left Click (hold)**: Break block / Attack | **Right Click**: Place block / Interact / Eat | **Middle Click**: Pick block (Creative)
- **E**: Inventory & Recipe Book | **Q / Ctrl+Q**: Drop item / stack | **1–9 / Scroll**: Hotbar
- **F3**: Debug overlay | **F5**: 3rd-person camera | **T or /**: Chat & Slash Commands | **Esc**: Pause

## Local Development
```bash
npm install
npm run dev
```

## Testing & Type Checking
```bash
npm run lint
npm test
```

## Production Build
```bash
npm run build
```
The static bundle is generated in `dist/`. You can preview it locally with `npm run preview`.

## Deploy on Vercel
Import the repository on Vercel with the following settings (auto-configured via `vercel.json`):
- **Framework Preset**: `Vite`
- **Install Command**: `npm install`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Environment Variables**: None required
