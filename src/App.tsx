import { useCallback, useEffect, useRef, useState } from 'react';
import { isWebGLAvailable, VoxelEngine } from './rendering/voxelEngine';
import { useFullscreenLandscape, useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { detectDeviceProfile } from './systems/deviceQuality';
import { createEmptySlots, INVENTORY_SIZE } from './systems/inventory';
import {
  deleteWorld,
  getLastStorageWarning,
  getStorageBackend,
  listWorlds,
  loadSettings,
  loadWorld,
  parseWorldBackup,
  saveSettings,
  saveWorld,
  subscribeStorageWarnings,
  triggerWorldDownload,
} from './systems/storage';
import {
  ChatMessage,
  Difficulty,
  GameMode,
  GameSettings,
  HudSnapshot,
  InventorySlot,
  ScreenMode,
  WorldMeta,
} from './types/game';
import { Hud, ToastNotice } from './ui/Hud';
import { InventoryModal } from './ui/InventoryModal';
import { MainMenu } from './ui/MainMenu';
import {
  ContextLostOverlay,
  DeathModal,
  HowToPlayModal,
  IosFullscreenModal,
  LoadingOverlay,
  PauseModal,
  WebGLErrorScreen,
} from './ui/Overlays';
import { AboutModal, ControlsModal, LoadWorldModal, NewWorldModal, SettingsModal } from './ui/WorldMenus';
import { hashStringToSeed } from './world/noise';
import { findSafeSpawn } from './world/terrainGen';

const GUIDE_SEEN_KEY = 'blockcraft_guide_seen_v1';

const INITIAL_HUD: HudSnapshot = {
  health: 20,
  maxHealth: 20,
  hunger: 20,
  air: 15,
  maxAir: 15,
  armor: 0,
  xp: 0,
  level: 0,
  selectedSlot: 0,
  selectedItemName: '',
  selectedItemPopupTimer: 0,
  mode: 'survival',
  difficulty: 'normal',
  flying: false,
  sneaking: false,
  underwater: false,
  onFire: false,
  damageFlash: 0,
  fps: 60,
  frameTimeMs: 16.6,
  qualityTier: 'Auto · Medium',
  weather: 'clear',
  lightLevel: 15,
  attackCharge: 1,
  pos: { x: 2.5, y: 50, z: 2.5 },
  chunk: { cx: 0, cz: 0 },
  biome: 'plains',
  seed: 42077,
  timeOfDay: 0.16,
  dayCount: 1,
  entityCount: 0,
  loadedChunks: 0,
  thirdPerson: false,
  pointerLocked: false,
  pointerLockSupported: true,
  targetBlockName: null,
  miningProgress: 0,
  activeModal: 'none',
  openBlockEntityPos: null,
  contextLost: false,
  batterySaverActive: false,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<VoxelEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const deviceProfileRef = useRef(detectDeviceProfile());

  const [webglOk, setWebglOk] = useState(true);
  const [screen, setScreen] = useState<ScreenMode>('menu');
  const [settingsReturnTo, setSettingsReturnTo] = useState<'menu' | 'paused'>('menu');
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [savedWorlds, setSavedWorlds] = useState<WorldMeta[]>([]);
  const [activeWorldName, setActiveWorldName] = useState('BlockCraft World');
  const [saveStatus, setSaveStatus] = useState('');
  const [storageWarning, setStorageWarning] = useState<string | null>(() => getLastStorageWarning());
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [showIosInstallModal, setShowIosInstallModal] = useState(false);

  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingLabel, setLoadingLabel] = useState('Initializing...');
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [inventory, setInventory] = useState<InventorySlot[]>(() => createEmptySlots(INVENTORY_SIZE));
  const [armor, setArmor] = useState<InventorySlot[]>(() => createEmptySlots(4));
  const [debugOpen, setDebugOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInitial, setChatInitial] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [deathReason, setDeathReason] = useState('You died');
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [, setBlockEntityTick] = useState(0);

  const pwa = usePWAInstall();
  const isOnline = useOnlineStatus();
  const fs = useFullscreenLandscape();

  const showToast = useCallback((message: string, tone: 'info' | 'warn' = 'info') => {
    setToast({ id: Date.now(), message, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  const refreshWorldList = useCallback(async () => {
    const worlds = await listWorlds();
    setSavedWorlds(worlds);
    return worlds;
  }, []);

  // Apply UI scale, text scale, and color-blind mode to document root
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--ui-scale', String(settings.uiScale));
    root.style.setProperty('--text-scale', String(settings.textScale));
    root.style.fontSize = `${Math.round(16 * settings.textScale)}px`;
    document.body.classList.toggle('cb-mode', settings.colorBlindUi);
  }, [settings.uiScale, settings.textScale, settings.colorBlindUi]);

  // Subscribe to storage fallback warnings (e.g. Safari Private Mode / quota exceeded)
  useEffect(() => {
    return subscribeStorageWarnings((msg) => {
      setStorageWarning(msg);
      showToast(msg, 'warn');
    });
  }, [showToast]);

  // Mirror game state to document.body.dataset.state
  useEffect(() => {
    if (screen === 'playing') {
      document.body.dataset.state = 'playing';
    } else if (screen === 'paused') {
      document.body.dataset.state = 'paused';
    } else if (screen === 'dead') {
      document.body.dataset.state = 'gameover';
    } else {
      document.body.dataset.state = 'title';
    }
  }, [screen]);

  // Show first-launch How to Play guide once when entering gameplay (skipped for ?autostart=1)
  useEffect(() => {
    if (screen !== 'playing') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') return;
    try {
      if (!localStorage.getItem(GUIDE_SEEN_KEY)) {
        setShowHowToPlay(true);
      }
    } catch {
      // ignore storage errors
    }
  }, [screen]);

  const startCreatedWorld = useCallback(
    (
      name: string,
      seedText: string,
      mode: GameMode,
      difficulty: Difficulty = settings.difficulty,
      keepInventory: boolean = settings.keepInventory,
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      const seed = hashStringToSeed(seedText);
      const spawn = findSafeSpawn(seed);
      const meta: WorldMeta = {
        id: `world_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        name,
        seed,
        seedText: seedText || String(seed),
        mode,
        difficulty,
        keepInventory,
        createdAt: Date.now(),
        lastPlayed: Date.now(),
        timeOfDay: 0.16,
        weather: 'clear',
        spawn,
      };
      if (difficulty !== settings.difficulty || keepInventory !== settings.keepInventory) {
        const nextSettings = { ...settings, difficulty, keepInventory };
        setSettings(nextSettings);
        saveSettings(nextSettings);
        engine.updateSettings(nextSettings);
      }
      setActiveWorldName(meta.name);
      setSaveStatus('');
      setChatMessages([
        {
          id: 0,
          text: `Welcome to ${meta.name}! Press E (or tap Bag) for Inventory & Recipe Book, /help for commands.`,
          type: 'system',
          timestamp: Date.now(),
        },
      ]);
      engine.startNewWorld(meta);
      window.setTimeout(() => {
        const data = engine.buildSaveData();
        if (data) {
          void saveWorld(data).then(() => refreshWorldList());
        }
      }, 600);
    },
    [refreshWorldList, settings],
  );

  // Mount VoxelEngine once
  useEffect(() => {
    if (!isWebGLAvailable()) {
      setWebglOk(false);
      setScreen('webgl_error');
      return;
    }
    const container = canvasMountRef.current;
    if (!container) return;

    const initialSettings = loadSettings();
    const engine = new VoxelEngine(container, initialSettings, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onInventorySync: (inv, arm) => {
        setInventory(inv);
        setArmor(arm);
      },
      onLoadingProgress: (p, label) => {
        setLoadingProgress(p);
        setLoadingLabel(label);
      },
      onScreenChange: (nextScreen) => {
        setScreen(nextScreen);
        if (nextScreen === 'playing') {
          (document.activeElement as HTMLElement | null)?.blur?.();
        }
      },
      onChatMessage: (msg) => {
        setChatMessages((prev) => [...prev.slice(-24), msg]);
      },
      onDeath: (reason) => {
        setDeathReason(reason);
        setScreen('dead');
      },
      onAutoSave: (data) => {
        void saveWorld(data).then(() => refreshWorldList());
      },
      onToggleDebug: () => setDebugOpen((d) => !d),
      onOpenChat: (prefillSlash) => {
        setChatInitial(prefillSlash ? '/' : '');
        setChatOpen(true);
        engine.setChatOpen(true);
      },
      onBlockEntityUpdated: () => setBlockEntityTick((t) => (t + 1) % 100000),
      onToast: (message, tone) => showToast(message, tone ?? 'info'),
    });

    engineRef.current = engine;
    deviceProfileRef.current = engine.deviceProfile;
    void refreshWorldList();

    // Support ?autostart=1 for instant entry into gameplay
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const seed = 42077;
      const meta: WorldMeta = {
        id: 'world_quick_autostart',
        name: 'Meadow Valley',
        seed,
        seedText: String(seed),
        mode: 'survival',
        difficulty: initialSettings.difficulty,
        keepInventory: initialSettings.keepInventory,
        createdAt: Date.now(),
        lastPlayed: Date.now(),
        timeOfDay: 0.18,
        weather: 'clear',
        spawn: findSafeSpawn(seed),
      };
      setActiveWorldName(meta.name);
      engine.startNewWorld(meta);
    }

    const handleBeforeUnload = () => {
      const save = engine.buildSaveData();
      if (save) {
        void saveWorld(save);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, [refreshWorldList, showToast]);

  const handleQuickPlay = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.unlockAudioFromGesture();
    engine.sound.playClick();
    const worlds = await refreshWorldList();
    if (worlds.length > 0) {
      const saved = await loadWorld(worlds[0].id);
      if (saved) {
        setActiveWorldName(saved.meta.name);
        setSaveStatus('');
        engine.loadExistingWorld(saved);
        return;
      }
    }
    startCreatedWorld('Meadow Valley', '42077', 'survival', settings.difficulty, settings.keepInventory);
  }, [refreshWorldList, startCreatedWorld, settings.difficulty, settings.keepInventory]);

  const handleLoadWorld = useCallback(async (worldId: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.unlockAudioFromGesture();
    engine.sound.playClick();
    const saved = await loadWorld(worldId);
    if (!saved) return;
    setActiveWorldName(saved.meta.name);
    setSaveStatus('');
    setChatMessages([
      {
        id: 0,
        text: `Loaded ${saved.meta.name}.`,
        type: 'system',
        timestamp: Date.now(),
      },
    ]);
    engine.loadExistingWorld(saved);
  }, []);

  const handleExportWorld = useCallback(
    async (worldId: string) => {
      engineRef.current?.sound.playClick();
      const saved = await loadWorld(worldId);
      if (!saved) {
        showToast('Could not read world for export.', 'warn');
        return;
      }
      triggerWorldDownload(saved);
      showToast(`Exported "${saved.meta.name}" backup (.json).`, 'info');
    },
    [showToast],
  );

  const handleImportWorldFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = parseWorldBackup(text);
        await saveWorld(parsed);
        await refreshWorldList();
        showToast(`Imported world "${parsed.meta.name}"!`, 'info');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to import world JSON.', 'warn');
      }
    },
    [refreshWorldList, showToast],
  );

  const handleDeleteWorld = useCallback(
    async (worldId: string) => {
      engineRef.current?.sound.playClick();
      await deleteWorld(worldId);
      await refreshWorldList();
    },
    [refreshWorldList],
  );

  const handleSettingsChange = useCallback((next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
    engineRef.current?.updateSettings(next);
  }, []);

  const handleSaveWorld = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sound.playClick();
    const data = engine.buildSaveData();
    if (data) {
      const res = await saveWorld(data);
      await refreshWorldList();
      setSaveStatus(res.ok ? 'World saved!' : 'Saved in memory (Export recommended)');
      window.setTimeout(() => setSaveStatus(''), 2800);
    }
  }, [refreshWorldList]);

  const handleSaveAndQuit = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sound.playClick();
    const data = engine.buildSaveData();
    if (data) {
      await saveWorld(data);
      await refreshWorldList();
    }
    engine.setScreenMode('menu');
    setScreen('menu');
  }, [refreshWorldList]);

  const dismissHowToPlay = useCallback(() => {
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setShowHowToPlay(false);
    if (screen === 'playing' && !deviceProfileRef.current.hasTouch) {
      engineRef.current?.requestPointerLock();
    }
  }, [screen]);

  const getIconUrl = useCallback((itemId: number) => {
    return engineRef.current?.getItemIconUrl(itemId) ?? '';
  }, []);

  const sampleMinimapColor = useCallback((wx: number, wz: number) => {
    return engineRef.current?.world.getMinimapColor(wx, wz) ?? '#1d222b';
  }, []);

  const getDiagnostics = useCallback(() => {
    return engineRef.current?.getDiagnostics() ?? null;
  }, []);

  const activeFurnace =
    hud.activeModal === 'furnace' && hud.openBlockEntityPos && engineRef.current
      ? engineRef.current.world.getOrCreateFurnace(
          hud.openBlockEntityPos.x,
          hud.openBlockEntityPos.y,
          hud.openBlockEntityPos.z,
        )
      : null;

  const activeChest =
    hud.activeModal === 'chest' && hud.openBlockEntityPos && engineRef.current
      ? engineRef.current.world.getOrCreateChest(
          hud.openBlockEntityPos.x,
          hud.openBlockEntityPos.y,
          hud.openBlockEntityPos.z,
        )
      : null;

  if (!webglOk) {
    return <WebGLErrorScreen />;
  }

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-[#12151c]">
      {/* Isolated WebGL canvas mount (never re-rendered by React HUD updates) */}
      <div
        ref={canvasMountRef}
        data-testid="game-canvas-mount"
        className="fixed inset-0 w-full h-full touch-none"
      />

      {/* Main Menu over live 3D rotating panorama */}
      {screen === 'menu' && (
        <MainMenu
          hasSavedWorlds={savedWorlds.length > 0}
          isOnline={isOnline}
          isFullscreen={fs.isFullscreen}
          canInstallPwa={pwa.isInstallable}
          showIosInstallHint={pwa.isIOS}
          isInstalled={pwa.isInstalled}
          hasTouch={deviceProfileRef.current.hasTouch}
          onQuickPlay={() => void handleQuickPlay()}
          onNavigate={(next) => {
            engineRef.current?.unlockAudioFromGesture();
            engineRef.current?.sound.playClick();
            if (next === 'settings') setSettingsReturnTo('menu');
            if (next === 'load_world') void refreshWorldList();
            setScreen(next);
          }}
          onInstallPwa={() => void pwa.install()}
          onOpenIosGuide={() => setShowIosInstallModal(true)}
          onToggleFullscreen={() => void fs.toggleFullscreen()}
        />
      )}

      {screen === 'new_world' && (
        <NewWorldModal
          onCreate={(name, seedText, mode, difficulty, keepInventory) => {
            engineRef.current?.unlockAudioFromGesture();
            engineRef.current?.sound.playClick();
            startCreatedWorld(name, seedText, mode, difficulty, keepInventory);
          }}
          onBack={() => {
            engineRef.current?.sound.playClick();
            setScreen('menu');
          }}
        />
      )}

      {screen === 'load_world' && (
        <LoadWorldModal
          worlds={savedWorlds}
          storageBackend={getStorageBackend()}
          storageWarning={storageWarning}
          onLoad={(id) => void handleLoadWorld(id)}
          onExport={(id) => void handleExportWorld(id)}
          onImportFile={(file) => void handleImportWorldFile(file)}
          onDelete={(id) => void handleDeleteWorld(id)}
          onCreateNew={() => {
            engineRef.current?.sound.playClick();
            setScreen('new_world');
          }}
          onBack={() => {
            engineRef.current?.sound.playClick();
            setScreen('menu');
          }}
        />
      )}

      {screen === 'settings' && (
        <SettingsModal
          settings={settings}
          detectedTier={deviceProfileRef.current.detectedTier}
          getDiagnostics={getDiagnostics}
          onRunBenchmark={async () => {
            if (!engineRef.current) return deviceProfileRef.current.detectedTier;
            const rec = await engineRef.current.runQuickBenchmark();
            showToast(`Benchmark complete — applied ${rec.toUpperCase()} tier.`, 'info');
            return rec;
          }}
          onChange={handleSettingsChange}
          onClose={() => {
            engineRef.current?.sound.playClick();
            setScreen(settingsReturnTo);
          }}
        />
      )}

      {screen === 'controls' && (
        <ControlsModal
          settings={settings}
          onClose={() => {
            engineRef.current?.sound.playClick();
            setScreen('menu');
          }}
        />
      )}

      {screen === 'about' && (
        <AboutModal
          onClose={() => {
            engineRef.current?.sound.playClick();
            setScreen('menu');
          }}
        />
      )}

      {screen === 'loading' && (
        <LoadingOverlay progress={loadingProgress} label={loadingLabel} />
      )}

      {/* Active Gameplay HUD */}
      {(screen === 'playing' || screen === 'paused') && (
        <Hud
          hud={hud}
          inventory={inventory}
          settings={settings}
          hasTouch={deviceProfileRef.current.hasTouch}
          isFullscreen={fs.isFullscreen}
          isOnline={isOnline}
          toast={toast}
          debugOpen={debugOpen}
          chatOpen={chatOpen}
          chatInitialValue={chatInitial}
          chatMessages={chatMessages}
          getIconUrl={getIconUrl}
          sampleMinimapColor={sampleMinimapColor}
          onSelectSlot={(idx) => engineRef.current?.selectHotbarSlot(idx)}
          onSubmitChat={(text) => engineRef.current?.runCommand(text)}
          onOpenChat={() => {
            setChatInitial('');
            setChatOpen(true);
            engineRef.current?.setChatOpen(true);
          }}
          onCloseChat={() => {
            setChatOpen(false);
            engineRef.current?.setChatOpen(false);
          }}
          onOpenPause={() => engineRef.current?.pauseGame()}
          onToggleMinimap={() => handleSettingsChange({ ...settings, showMinimap: !settings.showMinimap })}
          onToggleFullscreen={() => void fs.toggleFullscreen()}
          onOpenInventory={() => {
            const m = hud.mode === 'creative' ? 'creative' : 'inventory';
            engineRef.current?.setActiveModal(hud.activeModal === 'none' ? m : 'none');
          }}
          onToggleSneak={() => engineRef.current?.toggleSneak()}
          onToggleFly={() => engineRef.current?.toggleFly()}
          onToggleCamera={() => engineRef.current?.toggleThirdPerson()}
          onTapPlace={() => engineRef.current?.triggerTapPlace()}
          onBreakingChange={(active) => engineRef.current?.setTouchBreaking(active)}
          onMobileInput={(partial) => engineRef.current?.setMobileInput(partial)}
          onMobileLook={(dx, dy) => engineRef.current?.applyMobileLookDelta(dx, dy)}
          onFirstGesture={() => engineRef.current?.unlockAudioFromGesture()}
        />
      )}

      {/* Inventory / Crafting Table / Furnace / Chest / Creative Modal */}
      {screen === 'playing' && hud.activeModal !== 'none' && (
        <InventoryModal
          modal={hud.activeModal}
          mode={hud.mode}
          inventory={inventory}
          armor={armor}
          furnace={activeFurnace}
          chest={activeChest}
          getIconUrl={getIconUrl}
          onUpdatePlayerInventory={(nextInv, nextArmor) => {
            setInventory(nextInv);
            setArmor(nextArmor);
            engineRef.current?.updateInventoryFromUi(nextInv, nextArmor);
          }}
          onBlockEntityMutated={() => setBlockEntityTick((t) => (t + 1) % 100000)}
          onClose={() => {
            engineRef.current?.setActiveModal('none');
            if (!deviceProfileRef.current.hasTouch) {
              engineRef.current?.requestPointerLock();
            }
          }}
        />
      )}

      {/* First-Launch / Reopenable How to Play Guide */}
      {showHowToPlay && (screen === 'playing' || screen === 'paused') && (
        <HowToPlayModal hasTouch={deviceProfileRef.current.hasTouch} onDismiss={dismissHowToPlay} />
      )}

      {/* Pause Menu */}
      {screen === 'paused' && !showHowToPlay && (
        <PauseModal
          worldName={activeWorldName}
          saveStatus={saveStatus}
          isFullscreen={fs.isFullscreen}
          onResume={() => {
            engineRef.current?.unlockAudioFromGesture();
            engineRef.current?.sound.playClick();
            engineRef.current?.resumeGame(!deviceProfileRef.current.hasTouch);
          }}
          onSave={() => void handleSaveWorld()}
          onSettings={() => {
            engineRef.current?.sound.playClick();
            setSettingsReturnTo('paused');
            setScreen('settings');
          }}
          onToggleFullscreen={() => void fs.toggleFullscreen()}
          onHowToPlay={() => {
            engineRef.current?.sound.playClick();
            setShowHowToPlay(true);
          }}
          onSaveAndQuit={() => void handleSaveAndQuit()}
        />
      )}

      {/* Death Screen */}
      {screen === 'dead' && (
        <DeathModal
          reason={deathReason}
          dayCount={hud.dayCount}
          level={hud.level}
          keepInventory={settings.keepInventory}
          onRespawn={() => {
            engineRef.current?.sound.playClick();
            engineRef.current?.respawnPlayer();
          }}
          onQuit={() => void handleSaveAndQuit()}
        />
      )}

      {/* WebGL Context Lost Recovery Overlay */}
      {hud.contextLost && <ContextLostOverlay />}

      {/* iOS Safari Fullscreen / Install Guide */}
      {(fs.showIosFullscreenGuide || showIosInstallModal) && (
        <IosFullscreenModal
          mode={showIosInstallModal ? 'install' : 'fullscreen'}
          onClose={() => {
            fs.closeIosFullscreenGuide();
            setShowIosInstallModal(false);
          }}
        />
      )}
    </div>
  );
}
