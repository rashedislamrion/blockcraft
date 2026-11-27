import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_TOUCH_LAYOUT,
  DiagnosticsSnapshot,
  Difficulty,
  FrameCap,
  GameMode,
  GameSettings,
  KeyAction,
  QualityPreset,
  QualityTier,
  TouchActionMode,
  TouchButtonId,
  TouchControlMode,
  WorldMeta,
} from '../types/game';
import { applyQualityPresetToSettings } from '../systems/deviceQuality';
import { clampTouchLayout, formatKeyCodeLabel } from '../systems/inputMapping';
import { StorageBackend } from '../systems/storage';

interface NewWorldModalProps {
  onCreate: (
    name: string,
    seedText: string,
    mode: GameMode,
    difficulty: Difficulty,
    keepInventory: boolean,
  ) => void;
  onBack: () => void;
}

export const NewWorldModal: React.FC<NewWorldModalProps> = ({ onCreate, onBack }) => {
  const [name, setName] = useState('My Voxel World');
  const [seedText, setSeedText] = useState('');
  const [mode, setMode] = useState<GameMode>('survival');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [keepInventory, setKeepInventory] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Please enter a world name.');
      return;
    }
    setError('');
    onCreate(cleanName, seedText.trim(), mode, difficulty, keepInventory);
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <div className="pixel-panel w-full max-w-md p-4 sm:p-6 text-stone-100 max-h-[92dvh] overflow-y-auto">
        <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm mb-3">
          Create New World
        </h2>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="world-name-input" className="block text-xs uppercase tracking-wider text-stone-300 mb-1">
              World Name
            </label>
            <input
              id="world-name-input"
              type="text"
              maxLength={32}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-[#14171d] border-2 border-[#3a4252] text-stone-100 text-sm focus:outline-none focus:border-amber-400"
              placeholder="Enter world name..."
            />
            {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
          </div>

          <div>
            <label htmlFor="world-seed-input" className="block text-xs uppercase tracking-wider text-stone-300 mb-1">
              Seed (Optional — Random if empty)
            </label>
            <input
              id="world-seed-input"
              type="text"
              maxLength={32}
              value={seedText}
              onChange={(e) => setSeedText(e.target.value)}
              className="w-full px-3 py-2 bg-[#14171d] border-2 border-[#3a4252] text-stone-100 text-sm focus:outline-none focus:border-amber-400"
              placeholder="e.g. 42077 or EmeraldValley"
            />
          </div>

          <div>
            <span className="block text-xs uppercase tracking-wider text-stone-300 mb-1.5">Game Mode</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('survival')}
                className={`pixel-btn min-h-[48px] py-2 px-3 text-left cursor-pointer ${
                  mode === 'survival' ? 'border-amber-400 bg-[#35523b]' : ''
                }`}
              >
                <div className="text-sm font-bold text-white">Survival</div>
                <div className="text-[11px] text-stone-300 mt-0.5">Mine, craft, hunger &amp; mobs</div>
              </button>
              <button
                type="button"
                onClick={() => setMode('creative')}
                className={`pixel-btn min-h-[48px] py-2 px-3 text-left cursor-pointer ${
                  mode === 'creative' ? 'border-amber-400 bg-[#2e4866]' : ''
                }`}
              >
                <div className="text-sm font-bold text-white">Creative</div>
                <div className="text-[11px] text-stone-300 mt-0.5">Unlimited blocks &amp; flying</div>
              </button>
            </div>
          </div>

          <div>
            <span className="block text-xs uppercase tracking-wider text-stone-300 mb-1.5">Difficulty</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(['peaceful', 'easy', 'normal', 'hard'] as Difficulty[]).map((diff) => (
                <button
                  key={diff}
                  type="button"
                  onClick={() => setDifficulty(diff)}
                  className={`pixel-btn min-h-[40px] py-1.5 px-2 text-[11px] font-bold uppercase cursor-pointer ${
                    difficulty === diff ? 'border-amber-400 bg-[#3b4b63] text-amber-200' : 'text-stone-300'
                  }`}
                >
                  {diff}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 px-3 py-2 bg-[#161922] border border-stone-700 cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase text-stone-200">Keep Inventory on Death</div>
              <div className="text-[11px] text-stone-400">Preserve items &amp; armor when you respawn</div>
            </div>
            <input
              type="checkbox"
              checked={keepInventory}
              onChange={(e) => setKeepInventory(e.target.checked)}
              className="w-4 h-4 accent-emerald-500 shrink-0"
            />
          </label>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onBack}
              className="pixel-btn flex-1 min-h-[44px] py-2 text-sm font-bold uppercase text-stone-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="pixel-btn pixel-btn-primary flex-1 min-h-[44px] py-2 text-sm font-bold uppercase text-white cursor-pointer"
            >
              Create &amp; Play
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface LoadWorldModalProps {
  worlds: WorldMeta[];
  storageBackend: StorageBackend;
  storageWarning: string | null;
  onLoad: (worldId: string) => void;
  onExport: (worldId: string) => void;
  onImportFile: (file: File) => void;
  onDelete: (worldId: string) => void;
  onCreateNew: () => void;
  onBack: () => void;
}

export const LoadWorldModal: React.FC<LoadWorldModalProps> = ({
  worlds,
  storageBackend,
  storageWarning,
  onLoad,
  onExport,
  onImportFile,
  onDelete,
  onCreateNew,
  onBack,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <div className="pixel-panel w-full max-w-xl p-4 sm:p-6 text-stone-100 flex flex-col max-h-[90dvh]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm">
            Saved Worlds
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="pixel-btn min-h-[40px] px-2.5 py-1.5 text-xs font-bold uppercase text-amber-200 cursor-pointer"
            >
              Import .JSON
            </button>
            <button
              type="button"
              onClick={onCreateNew}
              className="pixel-btn pixel-btn-primary min-h-[40px] px-3 py-1.5 text-xs font-bold uppercase text-white cursor-pointer"
            >
              + New World
            </button>
          </div>
        </div>

        {(storageBackend !== 'indexeddb' || storageWarning) && (
          <div className="mb-3 px-3 py-2 bg-amber-950/85 border border-amber-400/70 text-[11px] text-amber-100 leading-snug">
            {storageWarning ??
              `Using ${storageBackend} storage fallback. Use Export .JSON to back up important worlds.`}
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-[140px]">
          {worlds.length === 0 ? (
            <div className="border-2 border-dashed border-stone-600 p-6 text-center text-stone-400 text-sm">
              No saved worlds yet. Create a new world or import a .JSON backup!
            </div>
          ) : (
            worlds.map((w) => (
              <div
                key={w.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 bg-[#171a21] border-2 border-[#343b49]"
              >
                <div className="min-w-0">
                  <div className="font-bold text-stone-100 truncate">{w.name}</div>
                  <div className="text-xs text-stone-400 flex flex-wrap gap-x-2.5 gap-y-0.5 mt-0.5 tabular-nums">
                    <span className="uppercase text-emerald-300 font-semibold">{w.mode}</span>
                    {w.difficulty && <span className="uppercase text-amber-200">{w.difficulty}</span>}
                    <span>Seed: {w.seed}</span>
                    <span>{new Date(w.lastPlayed).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLoad(w.id)}
                    aria-label={`Play ${w.name}`}
                    className="pixel-btn pixel-btn-primary min-h-[40px] px-3 py-1.5 text-xs font-bold uppercase text-white cursor-pointer"
                  >
                    Play
                  </button>
                  <button
                    type="button"
                    onClick={() => onExport(w.id)}
                    aria-label={`Export ${w.name}`}
                    className="pixel-btn min-h-[40px] px-2.5 py-1.5 text-xs font-bold uppercase text-amber-200 cursor-pointer"
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(w.id)}
                    aria-label={`Delete ${w.name}`}
                    className="pixel-btn pixel-btn-danger min-h-[40px] px-2.5 py-1.5 text-xs font-bold uppercase text-white cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="pt-3 mt-2 border-t border-stone-700">
          <button
            type="button"
            onClick={onBack}
            className="pixel-btn w-full min-h-[44px] py-2 text-sm font-bold uppercase text-stone-200 cursor-pointer"
          >
            Back
          </button>
        </div>
      </div>
    </div>
  );
};

type SettingsTab = 'graphics' | 'controls' | 'touch' | 'accessibility' | 'diagnostics';

const KEY_ACTION_LABELS: Array<[KeyAction, string]> = [
  ['forward', 'Move Forward'],
  ['backward', 'Move Backward'],
  ['left', 'Strafe Left'],
  ['right', 'Strafe Right'],
  ['jump', 'Jump / Fly Up'],
  ['sprint', 'Sprint'],
  ['sneak', 'Sneak / Fly Down'],
  ['inventory', 'Inventory'],
  ['drop', 'Drop Item'],
  ['chat', 'Open Chat'],
  ['camera', 'Camera View (F5)'],
  ['debug', 'Debug Info (F3)'],
];

const TOUCH_BUTTON_LABELS: Record<TouchButtonId, string> = {
  jump: 'Jump',
  sneak: 'Sneak',
  fly: 'Fly',
  breakBtn: 'Break',
  placeBtn: 'Place',
  inventory: 'Bag',
  chat: 'Chat',
  camera: 'Cam',
  pause: 'Pause',
};

interface SettingsModalProps {
  settings: GameSettings;
  detectedTier: QualityTier;
  getDiagnostics: () => DiagnosticsSnapshot | null;
  onRunBenchmark: () => Promise<QualityTier>;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  detectedTier,
  getDiagnostics,
  onRunBenchmark,
  onChange,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>('graphics');
  const [rebindingAction, setRebindingAction] = useState<KeyAction | null>(null);
  const [selectedTouchBtn, setSelectedTouchBtn] = useState<TouchButtonId>('jump');
  const [diag, setDiag] = useState<DiagnosticsSnapshot | null>(() => getDiagnostics());
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkResult, setBenchmarkResult] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const dragBtnRef = useRef<TouchButtonId | null>(null);

  const update = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  // Refresh live diagnostics while Diagnostics tab is active
  useEffect(() => {
    if (tab !== 'diagnostics') return;
    setDiag(getDiagnostics());
    const id = window.setInterval(() => {
      setDiag(getDiagnostics());
    }, 500);
    return () => window.clearInterval(id);
  }, [tab, getDiagnostics]);

  // Listen for key press when rebinding
  useEffect(() => {
    if (!rebindingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRebindingAction(null);
        return;
      }
      onChange({
        ...settings,
        keyBindings: { ...settings.keyBindings, [rebindingAction]: e.code },
      });
      setRebindingAction(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [rebindingAction, onChange, settings]);

  const handleSelectQualityPreset = (preset: QualityPreset) => {
    onChange(applyQualityPresetToSettings(settings, preset, detectedTier));
  };

  const handleBenchmark = async () => {
    setBenchmarkRunning(true);
    setBenchmarkResult(null);
    try {
      const rec = await onRunBenchmark();
      const next = applyQualityPresetToSettings(settings, rec, detectedTier);
      onChange(next);
      setBenchmarkResult(`Recommended tier: ${rec.toUpperCase()} (applied)`);
      setDiag(getDiagnostics());
    } finally {
      setBenchmarkRunning(false);
    }
  };

  const handleEditorPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const id = dragBtnRef.current;
    const box = editorRef.current;
    if (!id || !box) return;
    const rect = box.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const yPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    const nextLayout = clampTouchLayout({
      ...settings.touchLayout,
      [id]: { ...settings.touchLayout[id], xPct, yPct },
    });
    update('touchLayout', nextLayout);
  };

  const tabs: Array<[SettingsTab, string]> = [
    ['graphics', 'Graphics'],
    ['controls', 'Controls'],
    ['touch', 'Touch Layout'],
    ['accessibility', 'Access'],
    ['diagnostics', 'Diagnostics'],
  ];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-2 sm:p-4">
      <div className="pixel-panel w-full max-w-2xl p-3.5 sm:p-5 text-stone-100 max-h-[92dvh] flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm">
            Settings
          </h2>
          <div className="flex flex-wrap gap-1">
            {tabs.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`pixel-btn min-h-[36px] px-2.5 py-1 text-[11px] font-bold uppercase cursor-pointer ${
                  tab === id ? 'bg-[#355a3c] text-emerald-200 border-emerald-400' : 'text-stone-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-4 pr-1 text-xs sm:text-sm min-h-[220px]">
          {tab === 'graphics' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="block text-xs uppercase text-stone-300 mb-1.5">
                    Quality Preset (Detected: {detectedTier.toUpperCase()})
                  </span>
                  <div className="grid grid-cols-4 gap-1">
                    {(['auto', 'low', 'medium', 'high'] as QualityPreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleSelectQualityPreset(preset)}
                        className={`pixel-btn min-h-[38px] py-1 text-[11px] font-bold uppercase cursor-pointer ${
                          settings.qualityPreset === preset
                            ? 'bg-[#355a3c] text-emerald-200 border-emerald-400'
                            : 'text-stone-300'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs uppercase text-stone-300 mb-1.5">Frame Rate Cap</span>
                  <div className="grid grid-cols-3 gap-1">
                    {([30, 60, 0] as FrameCap[]).map((cap) => (
                      <button
                        key={cap}
                        type="button"
                        onClick={() => update('frameCap', cap)}
                        className={`pixel-btn min-h-[38px] py-1 text-[11px] font-bold uppercase cursor-pointer ${
                          settings.frameCap === cap
                            ? 'bg-[#3b4b63] text-amber-200 border-amber-400'
                            : 'text-stone-300'
                        }`}
                      >
                        {cap === 0 ? 'Unlim' : `${cap} FPS`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <span className="block text-xs uppercase text-stone-300 mb-1.5">Difficulty</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(['peaceful', 'easy', 'normal', 'hard'] as Difficulty[]).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => update('difficulty', diff)}
                      className={`pixel-btn min-h-[38px] py-1 text-[11px] font-bold uppercase cursor-pointer ${
                        settings.difficulty === diff
                          ? 'bg-[#3b4b63] text-amber-200 border-amber-400'
                          : 'text-stone-300'
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="set-render" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Render Distance</span>
                    <span className="tabular-nums text-amber-300">{settings.renderDistance} Chunks</span>
                  </label>
                  <input
                    id="set-render"
                    type="range"
                    min={3}
                    max={12}
                    step={1}
                    value={settings.renderDistance}
                    onChange={(e) => update('renderDistance', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-scale" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Render Scale</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.renderScale * 100)}%</span>
                  </label>
                  <input
                    id="set-scale"
                    type="range"
                    min={0.5}
                    max={1.0}
                    step={0.05}
                    value={settings.renderScale}
                    onChange={(e) => update('renderScale', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-fov" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Field of View</span>
                    <span className="tabular-nums text-amber-300">{settings.fov}°</span>
                  </label>
                  <input
                    id="set-fov"
                    type="range"
                    min={60}
                    max={110}
                    step={1}
                    value={settings.fov}
                    onChange={(e) => update('fov', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-master" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Master Volume</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.masterVolume * 100)}%</span>
                  </label>
                  <input
                    id="set-master"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.masterVolume}
                    onChange={(e) => update('masterVolume', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-sfx" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Effects Volume</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.sfxVolume * 100)}%</span>
                  </label>
                  <input
                    id="set-sfx"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.sfxVolume}
                    onChange={(e) => update('sfxVolume', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-music" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Music Volume</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.musicVolume * 100)}%</span>
                  </label>
                  <input
                    id="set-music"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.musicVolume}
                    onChange={(e) => update('musicVolume', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                {(
                  [
                    ['shadows', 'Sun Shadows'],
                    ['bloom', 'Bloom Glow'],
                    ['godRays', 'God Rays'],
                    ['fxaa', 'FXAA'],
                    ['fancyLeaves', 'Fancy Leaves'],
                    ['ambientOcclusion', 'Voxel AO'],
                    ['dofOnInventory', 'Inventory DOF'],
                    ['autoJump', 'Auto-Jump'],
                    ['keepInventory', 'Keep Inv'],
                    ['showFps', 'Show FPS'],
                    ['showMinimap', 'Minimap'],
                    ['muteWhenHidden', 'Mute Hidden'],
                  ] as Array<[keyof GameSettings, string]>
                ).map(([key, label]) => {
                  const on = Boolean(settings[key]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => update(key, (!on) as never)}
                      className={`pixel-btn min-h-[38px] px-2 py-1.5 text-[11px] font-bold uppercase cursor-pointer ${
                        on ? 'bg-[#355a3c] text-emerald-200 border-emerald-500/60' : 'text-stone-400'
                      }`}
                    >
                      {label}: {on ? 'ON' : 'OFF'}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'controls' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="block text-xs uppercase text-stone-300 mb-1.5">Touch Controls</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(['auto', 'on', 'off'] as TouchControlMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => update('touchMode', m)}
                        className={`pixel-btn min-h-[38px] py-1 text-[11px] font-bold uppercase cursor-pointer ${
                          settings.touchMode === m
                            ? 'bg-[#355a3c] text-emerald-200 border-emerald-400'
                            : 'text-stone-300'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs uppercase text-stone-300 mb-1.5">Touch Action Style</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['gesture', 'Tap & Hold'],
                        ['buttons', 'Break/Place'],
                      ] as Array<[TouchActionMode, string]>
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => update('touchActionMode', m)}
                        className={`pixel-btn min-h-[38px] py-1 text-[11px] font-bold uppercase cursor-pointer ${
                          settings.touchActionMode === m
                            ? 'bg-[#3b4b63] text-amber-200 border-amber-400'
                            : 'text-stone-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="set-msens" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Mouse Sensitivity</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.mouseSensitivity * 100)}%</span>
                  </label>
                  <input
                    id="set-msens"
                    type="range"
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    value={settings.mouseSensitivity}
                    onChange={(e) => update('mouseSensitivity', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-tsens" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Touch Look Sensitivity</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.touchSensitivity * 100)}%</span>
                  </label>
                  <input
                    id="set-tsens"
                    type="range"
                    min={0.3}
                    max={2.5}
                    step={0.05}
                    value={settings.touchSensitivity}
                    onChange={(e) => update('touchSensitivity', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => update('invertY', !settings.invertY)}
                  className={`pixel-btn min-h-[38px] px-3 py-1.5 text-[11px] font-bold uppercase cursor-pointer ${
                    settings.invertY ? 'bg-[#355a3c] text-emerald-200 border-emerald-400' : 'text-stone-300'
                  }`}
                >
                  Invert Look Y: {settings.invertY ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => update('keyBindings', { ...DEFAULT_KEY_BINDINGS })}
                  className="pixel-btn min-h-[38px] px-3 py-1.5 text-[11px] font-bold uppercase text-amber-200 cursor-pointer"
                >
                  Reset Keys
                </button>
              </div>

              <div>
                <div className="text-xs uppercase text-amber-200 font-bold mb-1.5">
                  Keyboard Rebinding {rebindingAction ? '— Press any key (Esc to cancel)' : '(Click a key to change)'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {KEY_ACTION_LABELS.map(([action, label]) => {
                    const active = rebindingAction === action;
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#161922] border border-stone-700"
                      >
                        <span className="text-xs text-stone-200 truncate">{label}</span>
                        <button
                          type="button"
                          onClick={() => setRebindingAction(active ? null : action)}
                          className={`pixel-btn min-w-[68px] min-h-[34px] px-2 py-1 text-[11px] font-bold uppercase cursor-pointer ${
                            active ? 'border-amber-400 bg-amber-900/70 text-amber-100' : 'text-amber-200'
                          }`}
                        >
                          {active ? 'Press...' : formatKeyCodeLabel(settings.keyBindings[action])}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="p-2.5 bg-[#151821] border border-stone-700 text-[11px] text-stone-300 space-y-1">
                <div className="font-bold uppercase text-emerald-300">Gamepad Support (Auto-Detected)</div>
                <div>
                  Left Stick: Move · Right Stick: Look · A/Cross: Jump · B/Circle: Sneak · RT/R2: Break · LT/L2: Place · LB/RB: Hotbar · Y: Inventory · X: Camera · Start: Pause
                </div>
              </div>
            </>
          )}

          {tab === 'touch' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-stone-300">
                  Drag any button to reposition it. Tap a button to adjust its scale.
                </p>
                <button
                  type="button"
                  onClick={() => update('touchLayout', { ...DEFAULT_TOUCH_LAYOUT })}
                  className="pixel-btn min-h-[36px] px-3 py-1 text-[11px] font-bold uppercase text-amber-200 cursor-pointer"
                >
                  Reset Layout
                </button>
              </div>

              <div
                ref={editorRef}
                onPointerMove={handleEditorPointerMove}
                onPointerUp={() => {
                  dragBtnRef.current = null;
                }}
                onPointerCancel={() => {
                  dragBtnRef.current = null;
                }}
                className="relative w-full h-56 sm:h-64 bg-[#101520] border-2 border-stone-600 overflow-hidden select-none touch-none"
              >
                {/* Reference crosshair & hotbar zones */}
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-stone-500 text-lg pointer-events-none">
                  +
                </div>
                <div className="absolute left-5 bottom-12 w-16 h-16 rounded-full border border-dashed border-stone-500/70 flex items-center justify-center text-[9px] text-stone-400 pointer-events-none">
                  Joystick
                </div>
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-[62%] h-7 border border-dashed border-stone-500/70 bg-stone-900/50 flex items-center justify-center text-[9px] uppercase text-stone-400 pointer-events-none">
                  Hotbar Zone
                </div>

                {(Object.keys(TOUCH_BUTTON_LABELS) as TouchButtonId[]).map((id) => {
                  const anchor = settings.touchLayout[id];
                  const selected = selectedTouchBtn === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setSelectedTouchBtn(id);
                        dragBtnRef.current = id;
                      }}
                      style={{
                        left: `${anchor.xPct}%`,
                        top: `${anchor.yPct}%`,
                        transform: `translate(-50%, -50%) scale(${anchor.scale})`,
                      }}
                      className={`absolute w-11 h-11 rounded-full border-2 flex items-center justify-center text-[10px] font-bold uppercase cursor-grab active:cursor-grabbing ${
                        selected
                          ? 'bg-emerald-700/90 border-amber-300 text-white z-20'
                          : 'bg-[#1c2331]/85 border-stone-400/80 text-stone-200 z-10'
                      }`}
                    >
                      {TOUCH_BUTTON_LABELS[id]}
                    </button>
                  );
                })}
              </div>

              <div className="p-2.5 bg-[#151821] border border-stone-700">
                <label htmlFor="touch-btn-scale" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                  <span>Selected Button ({TOUCH_BUTTON_LABELS[selectedTouchBtn]}) Scale</span>
                  <span className="tabular-nums text-amber-300">
                    {Math.round(settings.touchLayout[selectedTouchBtn].scale * 100)}%
                  </span>
                </label>
                <input
                  id="touch-btn-scale"
                  type="range"
                  min={0.8}
                  max={1.5}
                  step={0.05}
                  value={settings.touchLayout[selectedTouchBtn].scale}
                  onChange={(e) => {
                    const next = clampTouchLayout({
                      ...settings.touchLayout,
                      [selectedTouchBtn]: {
                        ...settings.touchLayout[selectedTouchBtn],
                        scale: Number(e.target.value),
                      },
                    });
                    update('touchLayout', next);
                  }}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>
          )}

          {tab === 'accessibility' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="set-uiscale" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>HUD / UI Scale</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.uiScale * 100)}%</span>
                  </label>
                  <input
                    id="set-uiscale"
                    type="range"
                    min={0.75}
                    max={1.5}
                    step={0.05}
                    value={settings.uiScale}
                    onChange={(e) => update('uiScale', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="set-textscale" className="flex justify-between text-xs uppercase text-stone-300 mb-1">
                    <span>Text Size</span>
                    <span className="tabular-nums text-amber-300">{Math.round(settings.textScale * 100)}%</span>
                  </label>
                  <input
                    id="set-textscale"
                    type="range"
                    min={0.85}
                    max={1.35}
                    step={0.05}
                    value={settings.textScale}
                    onChange={(e) => update('textScale', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    ['reduceMotion', 'Reduce Motion', 'Disables head bobbing & camera sway'],
                    ['highContrastCrosshair', 'High-Contrast Aim', 'Bold yellow crosshair with dark border'],
                    ['colorBlindUi', 'Color-Blind UI', 'High-contrast cyan/amber vitals palette'],
                  ] as Array<[keyof GameSettings, string, string]>
                ).map(([key, label, desc]) => {
                  const on = Boolean(settings[key]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => update(key, (!on) as never)}
                      className={`pixel-btn p-3 text-left cursor-pointer ${
                        on ? 'bg-[#355a3c] border-emerald-400' : ''
                      }`}
                    >
                      <div className="text-xs font-bold uppercase text-white">
                        {label}: {on ? 'ON' : 'OFF'}
                      </div>
                      <div className="text-[10px] text-stone-300 mt-0.5 leading-snug">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'diagnostics' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[#151821] border border-stone-700">
                <div>
                  <div className="text-xs font-bold uppercase text-amber-200">Device Performance Benchmark</div>
                  <div className="text-[11px] text-stone-400">
                    Measures live GPU frame times for ~1.5s and applies the ideal preset.
                  </div>
                  {benchmarkResult && (
                    <div className="text-xs font-bold text-emerald-300 mt-1">{benchmarkResult}</div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={benchmarkRunning}
                  onClick={() => void handleBenchmark()}
                  className="pixel-btn pixel-btn-primary min-h-[42px] px-3.5 py-2 text-xs font-bold uppercase text-white cursor-pointer disabled:opacity-60"
                >
                  {benchmarkRunning ? 'Benchmarking...' : 'Run Quick Benchmark'}
                </button>
              </div>

              {diag ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs tabular-nums">
                  {[
                    ['Device Class', diag.deviceClass.toUpperCase()],
                    ['Detected Tier', diag.detectedTier.toUpperCase()],
                    ['Active Quality', diag.activeTierLabel],
                    ['FPS / Frame', `${diag.fps} FPS (${diag.frameTimeMs} ms)`],
                    ['Draw Calls', String(diag.drawCalls)],
                    ['Triangles', diag.triangles.toLocaleString()],
                    ['Loaded Chunks', String(diag.loadedChunks)],
                    ['Active Mobs', String(diag.entityCount)],
                    ['Effective DPR', `${diag.effectiveDpr}×`],
                    ['CPU / RAM', `${diag.hardwareConcurrency} cores / ${diag.deviceMemoryGb ?? '?'} GB`],
                    ['WebGL / Max Tex', `WebGL${diag.webglVersion} / ${diag.maxTextureSize}px`],
                    ['Storage / Mem', `${diag.storageBackend} / ~${diag.estimatedMemoryMb} MB`],
                  ].map(([k, v]) => (
                    <div key={k} className="p-2 bg-[#161922] border border-stone-700/80">
                      <div className="text-[10px] uppercase text-stone-400">{k}</div>
                      <div className="font-bold text-stone-100 truncate" title={v}>
                        {v}
                      </div>
                    </div>
                  ))}
                  <div className="col-span-2 sm:col-span-3 p-2 bg-[#161922] border border-stone-700/80">
                    <div className="text-[10px] uppercase text-stone-400">GPU Renderer</div>
                    <div className="font-bold text-stone-200 break-words">{diag.rendererString}</div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-stone-400 p-4 text-center">Diagnostics unavailable.</div>
              )}
            </div>
          )}
        </div>

        <div className="pt-3 mt-3 border-t border-stone-700">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2 text-sm font-bold uppercase text-white cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export const ControlsModal: React.FC<{ settings: GameSettings; onClose: () => void }> = ({ settings, onClose }) => {
  const kb = settings.keyBindings;
  const bindings: Array<[string, string]> = [
    [
      `${formatKeyCodeLabel(kb.forward)} / ${formatKeyCodeLabel(kb.left)} / ${formatKeyCodeLabel(kb.backward)} / ${formatKeyCodeLabel(kb.right)}`,
      'Move',
    ],
    [formatKeyCodeLabel(kb.jump), 'Jump / Swim Up / Double-tap Fly (Creative)'],
    [`${formatKeyCodeLabel(kb.sprint)} or Double-Fwd`, 'Sprint (sprint-hit deals knockback)'],
    [formatKeyCodeLabel(kb.sneak), 'Sneak (Edge-safe, won’t fall off blocks)'],
    ['Left Click / Hold', 'Mine Block / Attack Mob (jump-fall for Crits)'],
    ['Right Click / Tap', 'Place / Interact / Sleep Bed / Bucket / Shear / Eat'],
    ['1 – 9 / Scroll / Swipe', 'Select Hotbar Slot'],
    [formatKeyCodeLabel(kb.inventory), 'Open Inventory, Crafting & Recipe Book'],
    [formatKeyCodeLabel(kb.drop), 'Drop 1 Item (Ctrl + Drop = Entire Stack)'],
    [`${formatKeyCodeLabel(kb.chat)} or /`, 'Chat & Slash Commands'],
    [`${formatKeyCodeLabel(kb.debug)} / ${formatKeyCodeLabel(kb.camera)}`, 'Debug Info / Third-Person Camera'],
    ['Gamepad / Touch', 'Auto-supported — customize in Settings → Controls'],
  ];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-3 sm:p-4">
      <div className="pixel-panel w-full max-w-lg p-4 sm:p-6 text-stone-100 max-h-[88dvh] flex flex-col">
        <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm mb-3">
          Controls
        </h2>
        <div className="flex-1 overflow-y-auto divide-y divide-stone-700/70 text-xs sm:text-sm">
          {bindings.map(([k, desc]) => (
            <div key={k} className="flex items-center justify-between py-2 gap-3">
              <span className="px-2 py-0.5 bg-[#151820] border border-stone-600 text-amber-200 font-bold shrink-0">
                {k}
              </span>
              <span className="text-stone-200 text-right">{desc}</span>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2 mt-4 text-sm font-bold uppercase text-white cursor-pointer"
        >
          Back
        </button>
      </div>
    </div>
  );
};

export const AboutModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-3 sm:p-4">
    <div className="pixel-panel w-full max-w-md p-4 sm:p-6 text-stone-100 space-y-3 max-h-[88dvh] overflow-y-auto">
      <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm">
        About BlockCraft
      </h2>
      <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
        BlockCraft is a 100% client-side procedural 3D voxel sandbox survival game built with Three.js, multi-worker greedy meshing, custom GLSL shaders, Web Audio synthesis, PWA offline support, and IndexedDB world saves.
      </p>
      <ul className="text-xs text-stone-300 space-y-1 list-disc list-inside">
        <li>Cross-device adaptive quality tiers (Low / Medium / High / Auto), touch controls, gamepad support, and customizable keybindings.</li>
        <li>Infinite seed-based terrain with 7 biomes, rivers, caves, dungeons, cabins, and realistic water/lava physics.</li>
        <li>85+ procedural blocks, smooth voxel lighting &amp; AO, real-time sun shadows, dynamic weather, and 125+ crafting recipes.</li>
        <li>Zero external assets and zero backend — works completely offline with portable .JSON world export/import.</li>
      </ul>
      <button
        type="button"
        onClick={onClose}
        className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2 mt-2 text-sm font-bold uppercase text-white cursor-pointer"
      >
        Back
      </button>
    </div>
  </div>
);
