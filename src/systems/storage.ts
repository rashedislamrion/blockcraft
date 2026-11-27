import { DEFAULT_SETTINGS, GameSettings, SavedWorldData, WorldMeta } from '../types/game';
import { applyQualityPresetToSettings, detectDeviceProfile } from './deviceQuality';
import { clampTouchLayout, sanitizeKeyBindings } from './inputMapping';

const DB_NAME = 'blockcraft_worlds_v1';
const DB_VERSION = 1;
const STORE_WORLDS = 'worlds';
const SETTINGS_KEY = 'blockcraft_settings_v1';

export type StorageBackend = 'indexeddb' | 'localstorage' | 'memory';

let dbPromise: Promise<IDBDatabase> | null = null;
let activeBackend: StorageBackend = 'indexeddb';
let lastStorageWarning: string | null = null;
const memoryWorldStore = new Map<string, SavedWorldData>();
const warningListeners = new Set<(msg: string) => void>();

export function getStorageBackend(): StorageBackend {
  return activeBackend;
}

export function getLastStorageWarning(): string | null {
  return lastStorageWarning;
}

export function subscribeStorageWarnings(cb: (msg: string) => void): () => void {
  warningListeners.add(cb);
  return () => warningListeners.delete(cb);
}

function reportWarning(msg: string, backend: StorageBackend): void {
  activeBackend = backend;
  lastStorageWarning = msg;
  for (const cb of warningListeners) cb(msg);
}

/** Resets internal DB handle (useful for unit tests simulating IndexedDB outages). */
export function resetStorageStateForTest(): void {
  dbPromise = null;
  activeBackend = 'indexeddb';
  lastStorageWarning = null;
  memoryWorldStore.clear();
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WORLDS)) {
          db.createObjectStore(STORE_WORLDS, { keyPath: 'meta.id' });
        }
      };
      req.onsuccess = () => {
        activeBackend = 'indexeddb';
        resolve(req.result);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    } catch (err) {
      reject(err);
    }
  });
  return dbPromise;
}

export async function saveWorld(data: SavedWorldData): Promise<{ ok: boolean; warning?: string }> {
  // Always keep an in-memory copy so play never crashes even if storage quotas are hit
  memoryWorldStore.set(data.meta.id, data);

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WORLDS, 'readwrite');
      tx.objectStore(STORE_WORLDS).put(data);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return { ok: true };
  } catch {
    // Fallback 1: localStorage
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`bc_world_${data.meta.id}`, JSON.stringify(data));
        if (activeBackend !== 'localstorage') {
          reportWarning('IndexedDB unavailable — saving to localStorage fallback.', 'localstorage');
        }
        return { ok: true, warning: lastStorageWarning ?? undefined };
      }
    } catch {
      // Fall through to memory-only mode
    }
    // Fallback 2: Memory-only mode (e.g. Safari Private Browsing / quota exceeded)
    const warn = 'Storage full or blocked (Private Mode). Running in memory-only mode — use Export World to save a backup.';
    reportWarning(warn, 'memory');
    return { ok: false, warning: warn };
  }
}

export async function loadWorld(worldId: string): Promise<SavedWorldData | null> {
  try {
    const db = await openDb();
    const res = await new Promise<SavedWorldData | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_WORLDS, 'readonly');
      const req = tx.objectStore(STORE_WORLDS).get(worldId);
      req.onsuccess = () => resolve(req.result as SavedWorldData | undefined);
      req.onerror = () => reject(req.error);
    });
    if (res) {
      memoryWorldStore.set(worldId, res);
      return res;
    }
  } catch {
    // Fallback below
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`bc_world_${worldId}`);
      if (raw) return JSON.parse(raw) as SavedWorldData;
    }
  } catch {
    // ignore
  }

  return memoryWorldStore.get(worldId) ?? null;
}

export async function listWorlds(): Promise<WorldMeta[]> {
  try {
    const db = await openDb();
    const all = await new Promise<SavedWorldData[]>((resolve, reject) => {
      const tx = db.transaction(STORE_WORLDS, 'readonly');
      const req = tx.objectStore(STORE_WORLDS).getAll();
      req.onsuccess = () => resolve((req.result as SavedWorldData[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return all.map((w) => w.meta).sort((a, b) => b.lastPlayed - a.lastPlayed);
  } catch {
    const byId = new Map<string, WorldMeta>();
    try {
      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.startsWith('bc_world_')) {
            try {
              const parsed = JSON.parse(localStorage.getItem(key) ?? '') as SavedWorldData;
              if (parsed?.meta) byId.set(parsed.meta.id, parsed.meta);
            } catch {
              // ignore corrupted item
            }
          }
        }
      }
    } catch {
      // ignore
    }
    for (const w of memoryWorldStore.values()) {
      byId.set(w.meta.id, w.meta);
    }
    return Array.from(byId.values()).sort((a, b) => b.lastPlayed - a.lastPlayed);
  }
}

export async function deleteWorld(worldId: string): Promise<void> {
  memoryWorldStore.delete(worldId);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WORLDS, 'readwrite');
      tx.objectStore(STORE_WORLDS).delete(worldId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`bc_world_${worldId}`);
    }
  } catch {
    // ignore
  }
}

/** Exports a SavedWorldData object into a portable JSON string for backup. */
export function serializeWorldBackup(data: SavedWorldData): string {
  return JSON.stringify({ format: 'blockcraft_world_v1', exportedAt: Date.now(), world: data });
}

/** Parses and validates an imported JSON world backup file. */
export function parseWorldBackup(rawText: string): SavedWorldData {
  const parsed = JSON.parse(rawText) as { format?: string; world?: SavedWorldData } | SavedWorldData;
  const candidate =
    parsed && typeof parsed === 'object' && 'world' in parsed && parsed.world
      ? parsed.world
      : (parsed as SavedWorldData);

  if (
    !candidate ||
    typeof candidate !== 'object' ||
    !candidate.meta ||
    typeof candidate.meta.name !== 'string' ||
    typeof candidate.meta.seed !== 'number' ||
    !candidate.player ||
    typeof candidate.player.x !== 'number' ||
    !Array.isArray(candidate.player.inventory)
  ) {
    throw new Error('Invalid BlockCraft world backup file.');
  }

  return {
    meta: {
      ...candidate.meta,
      id: candidate.meta.id || `imported_${Date.now()}`,
      lastPlayed: Date.now(),
    },
    player: candidate.player,
    chunkDiffs: candidate.chunkDiffs && typeof candidate.chunkDiffs === 'object' ? candidate.chunkDiffs : {},
    chunkMetaDiffs: candidate.chunkMetaDiffs && typeof candidate.chunkMetaDiffs === 'object' ? candidate.chunkMetaDiffs : {},
    blockEntities: Array.isArray(candidate.blockEntities) ? candidate.blockEntities : [],
  };
}

export function triggerWorldDownload(data: SavedWorldData): void {
  const json = serializeWorldBackup(data);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = data.meta.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 32) || 'world';
  a.href = url;
  a.download = `blockcraft_${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function loadSettings(): GameSettings {
  const profile = detectDeviceProfile();
  const autoDefaults = applyQualityPresetToSettings(
    {
      ...DEFAULT_SETTINGS,
      // Small screens hide minimap by default
      showMinimap: false,
      autoJump: profile.hasTouch,
    },
    'auto',
    profile.detectedTier,
  );

  try {
    if (typeof localStorage === 'undefined') return autoDefaults;
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return autoDefaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...autoDefaults,
      ...parsed,
      renderDistance: Math.max(3, Math.min(12, Math.round(parsed.renderDistance ?? autoDefaults.renderDistance))),
      fov: Math.max(60, Math.min(110, Math.round(parsed.fov ?? autoDefaults.fov))),
      renderScale: Math.max(0.5, Math.min(1.0, Number(parsed.renderScale ?? autoDefaults.renderScale) || autoDefaults.renderScale)),
      uiScale: Math.max(0.75, Math.min(1.5, Number(parsed.uiScale ?? autoDefaults.uiScale) || 1.0)),
      textScale: Math.max(0.85, Math.min(1.35, Number(parsed.textScale ?? autoDefaults.textScale) || 1.0)),
      touchSensitivity: Math.max(0.3, Math.min(2.5, Number(parsed.touchSensitivity ?? 1.0) || 1.0)),
      frameCap: parsed.frameCap === 30 || parsed.frameCap === 60 || parsed.frameCap === 0 ? parsed.frameCap : 60,
      qualityPreset:
        parsed.qualityPreset === 'auto' ||
        parsed.qualityPreset === 'low' ||
        parsed.qualityPreset === 'medium' ||
        parsed.qualityPreset === 'high'
          ? parsed.qualityPreset
          : 'auto',
      touchLayout: clampTouchLayout(parsed.touchLayout),
      keyBindings: sanitizeKeyBindings(parsed.keyBindings),
    };
  } catch {
    return autoDefaults;
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }
  } catch {
    // ignore quota / private mode errors
  }
}
