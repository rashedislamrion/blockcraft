import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage, GameSettings, HudSnapshot, InventorySlot, MobileInputState } from '../types/game';
import { isSlotEmpty } from '../systems/inventory';
import { TouchControls } from './TouchControls';

export interface ToastNotice {
  id: number;
  message: string;
  tone: 'info' | 'warn';
}

interface HudProps {
  hud: HudSnapshot;
  inventory: InventorySlot[];
  settings: GameSettings;
  hasTouch: boolean;
  isFullscreen: boolean;
  isOnline: boolean;
  toast: ToastNotice | null;
  debugOpen: boolean;
  chatOpen: boolean;
  chatInitialValue: string;
  chatMessages: ChatMessage[];
  getIconUrl: (itemId: number) => string;
  sampleMinimapColor: (wx: number, wz: number) => string;
  onSelectSlot: (idx: number) => void;
  onSubmitChat: (text: string) => void;
  onOpenChat: () => void;
  onCloseChat: () => void;
  onOpenPause: () => void;
  onToggleMinimap: () => void;
  onToggleFullscreen: () => void;
  onOpenInventory: () => void;
  onToggleSneak: () => void;
  onToggleFly: () => void;
  onToggleCamera: () => void;
  onTapPlace: () => void;
  onBreakingChange: (active: boolean) => void;
  onMobileInput: (partial: Partial<MobileInputState>) => void;
  onMobileLook: (dx: number, dy: number) => void;
  onFirstGesture: () => void;
}

const HeartIcon: React.FC<{ state: 'full' | 'half' | 'empty'; colorBlind: boolean }> = ({
  state,
  colorBlind,
}) => (
  <svg viewBox="0 0 16 16" className="w-3 h-3 sm:w-4 sm:h-4 shrink-0" aria-hidden="true">
    <path
      d="M3 2h3v1h2v1h0V3h2V2h3v1h1v4h-1v2h-1v1h-1v1H9v1H7v-1H5v-1H4V9H3V7H2V3h1V2z"
      fill="#18161a"
    />
    {state !== 'empty' && (
      <path
        d={
          state === 'full'
            ? 'M3 3h3v1h2v1h0V4h2V3h3v4h-1v2h-2v2H8v1H7v-1H5V9H4V7H3V3z'
            : 'M3 3h3v1h2v8H7v-1H5V9H4V7H3V3z'
        }
        fill={colorBlind ? '#38bdf8' : '#e03131'}
      />
    )}
    {state !== 'empty' && <rect x="4" y="4" width="2" height="1" fill={colorBlind ? '#e0f2fe' : '#ff9e9e'} />}
  </svg>
);

const HungerIcon: React.FC<{ state: 'full' | 'half' | 'empty'; colorBlind: boolean }> = ({
  state,
  colorBlind,
}) => (
  <svg viewBox="0 0 16 16" className="w-3 h-3 sm:w-4 sm:h-4 shrink-0" aria-hidden="true">
    <path d="M5 2h6v2h2v5h-2v2H9v1H7v2H5v-2H4v-2h1V9H3V4h2V2z" fill="#18161a" />
    {state !== 'empty' && (
      <path
        d={
          state === 'full'
            ? 'M5 3h5v2h2v3h-2v2H6V8H4V5h1V3z'
            : 'M5 3h3v7H6V8H4V5h1V3z'
        }
        fill={colorBlind ? '#f59e0b' : '#c97a36'}
      />
    )}
    {state !== 'empty' && <rect x="6" y="4" width="2" height="1" fill={colorBlind ? '#fef3c7' : '#f2ba7a'} />}
    <rect x="5" y="11" width="2" height="2" fill={state === 'empty' ? '#494542' : '#ebe4d3'} />
  </svg>
);

const BubbleIcon: React.FC<{ filled: boolean }> = ({ filled }) => (
  <svg viewBox="0 0 12 12" className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true">
    <circle cx="6" cy="6" r="5" fill={filled ? '#4db8ff' : '#1b2b3d'} stroke="#102033" strokeWidth="1.4" />
    {filled && <rect x="4" y="3" width="2" height="2" fill="#d9f4ff" />}
  </svg>
);

const ArmorIcon: React.FC<{ filled: boolean }> = ({ filled }) => (
  <svg viewBox="0 0 14 14" className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true">
    <path d="M2 2h10v5l-5 5-5-5V2z" fill={filled ? '#c5d0dc' : '#262b34'} stroke="#12151c" strokeWidth="1.5" />
    {filled && <rect x="4" y="4" width="2" height="3" fill="#ffffff" />}
  </svg>
);

export const Hud: React.FC<HudProps> = ({
  hud,
  inventory,
  settings,
  hasTouch,
  isFullscreen,
  isOnline,
  toast,
  debugOpen,
  chatOpen,
  chatInitialValue,
  chatMessages,
  getIconUrl,
  sampleMinimapColor,
  onSelectSlot,
  onSubmitChat,
  onOpenChat,
  onCloseChat,
  onOpenPause,
  onToggleMinimap,
  onToggleFullscreen,
  onOpenInventory,
  onToggleSneak,
  onToggleFly,
  onToggleCamera,
  onTapPlace,
  onBreakingChange,
  onMobileInput,
  onMobileLook,
  onFirstGesture,
}) => {
  const [chatText, setChatText] = useState(chatInitialValue);
  const [rotateHintDismissed, setRotateHintDismissed] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const chatInputRef = useRef<HTMLInputElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const hotbarSwipeRef = useRef<{ x: number; startSlot: number; swiped: boolean } | null>(null);

  useEffect(() => {
    const sync = () => {
      const vv = window.visualViewport;
      setViewport({
        w: Math.round(vv?.width ?? window.innerWidth),
        h: Math.round(vv?.height ?? window.innerHeight),
      });
    };
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    window.visualViewport?.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      window.visualViewport?.removeEventListener('resize', sync);
    };
  }, []);

  useEffect(() => {
    if (chatOpen) {
      setChatText(chatInitialValue);
      window.setTimeout(() => chatInputRef.current?.focus(), 10);
    }
  }, [chatOpen, chatInitialValue]);

  // Draw live minimap when toggled on
  useEffect(() => {
    if (!settings.showMinimap || !minimapRef.current) return;
    const ctx = minimapRef.current.getContext('2d');
    if (!ctx) return;
    const size = 64;
    const half = size / 2;
    const px = Math.floor(hud.pos.x);
    const pz = Math.floor(hud.pos.z);

    for (let dz = -half; dz < half; dz += 2) {
      for (let dx = -half; dx < half; dx += 2) {
        ctx.fillStyle = sampleMinimapColor(px + dx, pz + dz);
        ctx.fillRect(dx + half, dz + half, 2, 2);
      }
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(half - 2, half - 2, 4, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(half - 1, half - 1, 2, 2);
  }, [settings.showMinimap, hud.pos.x, hud.pos.z, sampleMinimapColor]);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (trimmed) {
      onSubmitChat(trimmed);
    }
    setChatText('');
    onCloseChat();
  };

  const now = Date.now();
  const isCompact = viewport.w < 640;
  const isShortLandscape = viewport.h < 460;
  const isPhonePortrait = viewport.w < viewport.h && viewport.w < 640;

  const visibleMessages = chatOpen
    ? chatMessages.slice(-6)
    : isCompact
      ? chatMessages.filter((m) => now - m.timestamp < 5000).slice(-2)
      : chatMessages.filter((m) => now - m.timestamp < 7500).slice(-5);

  const xpNeeded = 15 + hud.level * 8;
  const xpRatio = Math.min(1, hud.xp / Math.max(1, xpNeeded));

  const formatTimeLabel = (t: number) => {
    const hours = Math.floor((t * 24 + 6) % 24);
    const mins = Math.floor(((t * 24 + 6) % 1) * 60);
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  };

  const showTouchControls =
    (settings.touchMode === 'on' || (settings.touchMode === 'auto' && hasTouch)) &&
    hud.activeModal === 'none' &&
    !chatOpen;

  const showAttackCharge = hud.activeModal === 'none' && !chatOpen && hud.attackCharge < 0.99;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none overflow-hidden">
      {/* Damage red vignette */}
      {hud.damageFlash > 0.01 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 110px rgba(210, 28, 28, ${(hud.damageFlash * 0.72).toFixed(2)})`,
          }}
        />
      )}

      {/* Burning fire bottom overlay */}
      {hud.onFire && (
        <div
          className="fixed inset-x-0 bottom-0 h-24 pointer-events-none"
          style={{
            background:
              'linear-gradient(to top, rgba(235, 84, 18, 0.62) 0%, rgba(255, 168, 36, 0.28) 55%, rgba(255, 168, 36, 0) 100%)',
          }}
        />
      )}

      {/* Underwater subtle edge tint */}
      {hud.underwater && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{ backgroundColor: 'rgba(18, 72, 138, 0.28)' }}
        />
      )}

      {/* Touch controls layer (placed before top HUD overlays so hotbar/toasts sit cleanly) */}
      {showTouchControls && (
        <TouchControls
          settings={settings}
          mode={hud.mode}
          sneaking={hud.sneaking}
          flying={hud.flying}
          thirdPerson={hud.thirdPerson}
          miningProgress={hud.miningProgress}
          onMobileInput={onMobileInput}
          onLookDelta={onMobileLook}
          onTapPlace={onTapPlace}
          onBreakingChange={onBreakingChange}
          onToggleSneak={onToggleSneak}
          onToggleFly={onToggleFly}
          onToggleCamera={onToggleCamera}
          onOpenInventory={onOpenInventory}
          onOpenChat={onOpenChat}
          onOpenPause={onOpenPause}
          onFirstGesture={onFirstGesture}
        />
      )}

      {/* Non-blocking Pointer Lock fallback notice on desktop only */}
      {!hud.pointerLockSupported &&
        !hud.pointerLocked &&
        !hasTouch &&
        hud.activeModal === 'none' &&
        !chatOpen && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 px-3 py-1 bg-[#12151c]/88 border border-amber-500/60 text-[11px] text-amber-200 max-w-[90vw] text-center">
            Drag mouse to look around · Pointer Lock unavailable
          </div>
        )}

      {/* Dismissible Rotate-to-Landscape Hint on phone portrait */}
      {isPhonePortrait && !rotateHintDismissed && hud.activeModal === 'none' && !chatOpen && (
        <div
          data-testid="rotate-hint"
          className="fixed left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 bg-[#121620]/92 border border-amber-400/70 text-[11px] text-amber-100 pointer-events-auto max-w-[92vw]"
          style={{ top: 'max(84px, calc(var(--safe-top, 0px) + 78px))' }}
        >
          <span className="leading-tight">Rotate to landscape for the best experience</span>
          <button
            type="button"
            onClick={() => setRotateHintDismissed(true)}
            aria-label="Dismiss rotate hint"
            className="px-1.5 py-0.5 bg-stone-700/80 text-[10px] font-bold uppercase text-white cursor-pointer shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {/* Non-blocking Toast Banner (Battery saver / Storage / Benchmark) */}
      {toast && (
        <div
          role="status"
          className={`fixed left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 text-xs font-bold border max-w-[90vw] text-center ${
            toast.tone === 'warn'
              ? 'bg-amber-950/95 border-amber-400 text-amber-100'
              : 'bg-[#121824]/95 border-emerald-400 text-emerald-100'
          }`}
          style={{ top: isPhonePortrait && !rotateHintDismissed ? '126px' : 'max(64px, calc(var(--safe-top, 0px) + 58px))' }}
        >
          {toast.message}
        </div>
      )}

      {/* Center Crosshair + Attack Cooldown Bar */}
      {hud.activeModal === 'none' && !chatOpen && (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-none z-10">
          <svg viewBox="0 0 24 24" className={settings.highContrastCrosshair ? 'w-7 h-7' : 'w-6 h-6'} aria-hidden="true">
            {settings.highContrastCrosshair ? (
              <>
                <rect x="10.2" y="2.5" width="3.6" height="19" fill="#000000" />
                <rect x="2.5" y="10.2" width="19" height="3.6" fill="#000000" />
                <rect x="11" y="3.5" width="2" height="17" fill="#fef08a" />
                <rect x="3.5" y="11" width="17" height="2" fill="#fef08a" />
              </>
            ) : (
              <>
                <rect x="11" y="4" width="2" height="16" fill="#ffffff" stroke="#000000" strokeWidth="0.8" />
                <rect x="4" y="11" width="16" height="2" fill="#ffffff" stroke="#000000" strokeWidth="0.8" />
              </>
            )}
          </svg>
          {showAttackCharge && (
            <div className="mt-1.5 w-8 h-1 bg-black/75 border border-stone-500/70">
              <div
                className="h-full bg-amber-300"
                style={{ width: `${Math.round(Math.max(0, Math.min(1, hud.attackCharge)) * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Top-Left Compact Status / FPS / F3 Debug Overlay */}
      <div
        className="fixed z-20 flex flex-col gap-1"
        style={{
          top: 'max(10px, var(--sat))',
          left: 'max(10px, var(--sal))',
          maxWidth: showTouchControls ? '42vw' : '62vw',
        }}
      >
        {(settings.showFps || debugOpen || hud.batterySaverActive || !isOnline) && (
          <div
            data-testid="debug-overlay"
            className="px-2 py-1 bg-[#12151c]/88 border border-stone-600/80 text-[10px] sm:text-[11px] text-stone-100 tabular-nums leading-snug"
          >
            <div className="font-bold text-amber-300 truncate">
              {isCompact && !debugOpen
                ? `${hud.fps} FPS · ${hud.qualityTier}`
                : `BlockCraft · ${hud.fps} FPS · ${hud.qualityTier}`}
              {!isCompact && hud.mode === 'creative' ? ' · CREATIVE' : ''}
              {!isCompact && hud.flying ? ' · FLY' : ''}
              {!isOnline ? ' · OFFLINE' : ''}
            </div>
            {debugOpen && (
              <>
                <div>
                  XYZ: {hud.pos.x.toFixed(1)} / {hud.pos.y.toFixed(1)} / {hud.pos.z.toFixed(1)}
                </div>
                <div>
                  Chunk: {hud.chunk.cx}, {hud.chunk.cz} ({hud.loadedChunks} loaded)
                </div>
                <div className="capitalize">
                  Biome: {hud.biome} · Day {hud.dayCount} ({formatTimeLabel(hud.timeOfDay)}) · {hud.weather}
                </div>
                <div className="capitalize">
                  Light: {hud.lightLevel} · {hud.frameTimeMs.toFixed(1)}ms · Scale: {Math.round(settings.renderScale * 100)}%
                </div>
                <div>
                  Seed: {hud.seed} · Entities: {hud.entityCount}
                </div>
                {hud.targetBlockName && <div>Target: {hud.targetBlockName}</div>}
              </>
            )}
          </div>
        )}
      </div>

      {/* Top-Right Compact Utility Buttons (hidden when TouchControls owns top utility bar) + Optional Minimap */}
      <div
        className="fixed z-20 flex flex-col items-end gap-1.5"
        style={{
          top: 'max(10px, var(--sat))',
          right: 'max(10px, var(--sar))',
        }}
      >
        {!showTouchControls && (
          <div className="flex items-center gap-1.5 pointer-events-auto">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFullscreen();
              }}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title="Fullscreen"
              className="pixel-btn w-9 h-9 flex items-center justify-center text-xs text-stone-200 cursor-pointer"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMinimap();
              }}
              aria-label="Toggle Minimap"
              title="Toggle Minimap"
              className="pixel-btn w-9 h-9 flex items-center justify-center text-xs text-stone-200 cursor-pointer"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2 3l4-1 4 2 4-1v10l-4 1-4-2-4 1V3z" />
                <path d="M6 2v10M10 4v10" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenInventory();
              }}
              aria-label="Open Inventory"
              title="Inventory (E)"
              className="pixel-btn w-9 h-9 flex items-center justify-center text-xs text-stone-200 cursor-pointer"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="2" y="4" width="12" height="10" />
                <path d="M5 4V2h6v2M2 8h12" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenPause();
              }}
              aria-label="Pause Game"
              title="Pause (Esc)"
              className="pixel-btn w-9 h-9 flex items-center justify-center text-xs text-stone-200 cursor-pointer"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
                <rect x="3" y="2" width="3.5" height="12" />
                <rect x="9.5" y="2" width="3.5" height="12" />
              </svg>
            </button>
          </div>
        )}

        {settings.showMinimap && !isShortLandscape && (
          <div className="p-1 bg-[#14171f]/92 border-2 border-[#3c4454] shadow-lg mt-12 sm:mt-0">
            <canvas ref={minimapRef} width={64} height={64} className="w-20 h-20 sm:w-28 sm:h-28 block" />
            <div className="text-[10px] text-center text-stone-300 tabular-nums mt-0.5 capitalize">
              {hud.biome} · {Math.round(hud.pos.x)}, {Math.round(hud.pos.z)}
            </div>
          </div>
        )}
      </div>

      {/* Chat & Command Feed + Input */}
      <div
        className="fixed z-20 flex flex-col gap-1"
        style={{
          left: 'max(10px, var(--sal))',
          bottom: showTouchControls ? (isShortLandscape ? '84px' : '116px') : '96px',
          width: 'min(420px, 84vw)',
        }}
      >
        {visibleMessages.length > 0 && (
          <div className="flex flex-col gap-0.5 bg-[#101319]/82 px-2 py-1 border border-stone-700/70 text-[11px] sm:text-xs">
            {visibleMessages.map((m) => (
              <div
                key={m.id}
                className={
                  m.type === 'error'
                    ? 'text-red-300'
                    : m.type === 'system'
                      ? 'text-amber-200'
                      : 'text-stone-100'
                }
              >
                {m.text}
              </div>
            ))}
          </div>
        )}

        {chatOpen && (
          <form onSubmit={handleChatSubmit} className="pointer-events-auto flex gap-1">
            <input
              ref={chatInputRef}
              type="text"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCloseChat();
                }
              }}
              placeholder="Type chat or /help, /weather rain..."
              aria-label="Chat and command input"
              className="flex-1 min-w-0 px-2.5 py-2 bg-[#12151c]/95 border-2 border-amber-400/80 text-xs text-stone-100 focus:outline-none"
            />
            <button
              type="submit"
              className="pixel-btn pixel-btn-primary px-3 py-2 text-xs font-bold uppercase text-white cursor-pointer shrink-0"
            >
              Send
            </button>
          </form>
        )}
      </div>

      {/* Bottom Center Survival Vitals + XP Bar + Swipeable 9-Slot Hotbar */}
      <div
        className="fixed left-1/2 z-20 flex flex-col items-center gap-0.5 sm:gap-1"
        style={{
          bottom: 'max(8px, var(--safe-bottom, 0px))',
          transform: `translateX(-50%) scale(var(--ui-scale, 1))`,
          transformOrigin: 'bottom center',
        }}
      >
        {/* Selected Item Name Popup */}
        {hud.selectedItemPopupTimer > 0 && hud.selectedItemName && (
          <div className="px-2 py-0.5 bg-[#12151c]/82 text-[11px] sm:text-xs font-bold text-amber-200 text-shadow-sm mb-0.5">
            {hud.selectedItemName}
          </div>
        )}

        {/* Survival Bars (hidden in Creative) */}
        {hud.mode === 'survival' && (
          <div className="w-[min(396px,95vw)] flex flex-col gap-0.5 sm:gap-1">
            {/* Armor & Underwater Air Row */}
            {(hud.armor > 0 || hud.air < hud.maxAir) && (
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-0.5">
                  {hud.armor > 0 &&
                    Array.from({ length: 10 }, (_, i) => (
                      <ArmorIcon key={i} filled={hud.armor >= (i + 1) * 2 - 1} />
                    ))}
                </div>
                <div className="flex items-center gap-0.5">
                  {hud.air < hud.maxAir &&
                    Array.from({ length: 10 }, (_, i) => (
                      <BubbleIcon key={i} filled={hud.air >= (i + 1) * (hud.maxAir / 10) - 0.5} />
                    ))}
                </div>
              </div>
            )}

            {/* Health Hearts & Hunger Drumsticks */}
            <div className="flex items-center justify-between px-0.5">
              <div
                className="flex items-center gap-[1px] sm:gap-0.5"
                aria-label={`Health ${Math.ceil(hud.health)} of ${hud.maxHealth}`}
              >
                {Array.from({ length: 10 }, (_, i) => {
                  const thresh = (i + 1) * 2;
                  const state = hud.health >= thresh ? 'full' : hud.health >= thresh - 1 ? 'half' : 'empty';
                  return <HeartIcon key={i} state={state} colorBlind={settings.colorBlindUi} />;
                })}
              </div>
              <div
                className="flex items-center gap-[1px] sm:gap-0.5"
                aria-label={`Hunger ${Math.ceil(hud.hunger)} of 20`}
              >
                {Array.from({ length: 10 }, (_, i) => {
                  const thresh = (10 - i) * 2;
                  const state = hud.hunger >= thresh ? 'full' : hud.hunger >= thresh - 1 ? 'half' : 'empty';
                  return <HungerIcon key={i} state={state} colorBlind={settings.colorBlindUi} />;
                })}
              </div>
            </div>

            {/* XP Progress Bar */}
            <div className="relative h-1.5 sm:h-2 bg-[#14171f]/90 border border-[#2f3644]">
              <div
                className="h-full bg-emerald-400 transition-[width] duration-150"
                style={{ width: `${Math.round(xpRatio * 100)}%` }}
              />
              {hud.level > 0 && (
                <span className="absolute left-1/2 -top-2.5 -translate-x-1/2 text-[10px] sm:text-[11px] font-bold text-emerald-300 text-shadow-pixel tabular-nums">
                  {hud.level}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Swipeable + Tappable 9-Slot Hotbar */}
        <div
          className="flex items-center gap-[2px] sm:gap-1 p-[3px] sm:p-1 bg-[#14171f]/92 border-2 border-[#394152] pointer-events-auto touch-none max-w-[98vw]"
          role="toolbar"
          aria-label="Hotbar"
          onPointerDown={(e) => {
            hotbarSwipeRef.current = { x: e.clientX, startSlot: hud.selectedSlot, swiped: false };
          }}
          onPointerMove={(e) => {
            const sw = hotbarSwipeRef.current;
            if (!sw) return;
            const dx = e.clientX - sw.x;
            if (Math.abs(dx) >= 28) {
              sw.swiped = true;
              const delta = Math.round(dx / 36);
              const next = ((sw.startSlot + delta) % 9 + 9) % 9;
              if (next !== hud.selectedSlot) onSelectSlot(next);
            }
          }}
          onPointerUp={() => {
            hotbarSwipeRef.current = null;
          }}
          onPointerCancel={() => {
            hotbarSwipeRef.current = null;
          }}
        >
          {Array.from({ length: 9 }, (_, i) => {
            const slot = inventory[i];
            const active = hud.selectedSlot === i;
            const hasItem = !isSlotEmpty(slot);
            const durRatio =
              hasItem && slot.maxDurability
                ? Math.max(0, (slot.durability ?? slot.maxDurability) / slot.maxDurability)
                : null;
            return (
              <button
                key={i}
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onFirstGesture();
                  onSelectSlot(i);
                }}
                aria-label={`Hotbar slot ${i + 1}`}
                className={`relative w-[36px] h-[36px] min-[420px]:w-11 min-[420px]:h-11 flex items-center justify-center cursor-pointer transition-transform duration-100 ${
                  active ? 'pixel-slot pixel-slot-active scale-105 z-10' : 'pixel-slot'
                }`}
              >
                <span className="absolute top-0.5 left-1 text-[8px] sm:text-[9px] text-stone-400 tabular-nums">
                  {i + 1}
                </span>
                {hasItem && (
                  <>
                    <img
                      src={getIconUrl(slot.itemId)}
                      alt=""
                      className="w-6 h-6 min-[420px]:w-8 min-[420px]:h-8 pointer-events-none"
                      draggable={false}
                    />
                    {slot.count > 1 && (
                      <span className="absolute bottom-0.5 right-1 text-[10px] sm:text-[11px] font-bold text-white text-shadow-sm tabular-nums">
                        {slot.count}
                      </span>
                    )}
                    {durRatio !== null && durRatio < 1 && (
                      <div className="absolute bottom-0.5 left-1 right-1 h-1 bg-black/80">
                        <div
                          className="h-full"
                          style={{
                            width: `${Math.round(durRatio * 100)}%`,
                            backgroundColor: durRatio > 0.5 ? '#4ade80' : durRatio > 0.25 ? '#facc15' : '#ef4444',
                          }}
                        />
                      </div>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
