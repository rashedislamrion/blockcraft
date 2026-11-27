import React, { useEffect, useState } from 'react';

const LOADING_TIPS = [
  'Tip: On touch screens, drag the left half to move (push far forward to sprint) and tap the right half to place blocks.',
  'Tip: Long-press on the right half to mine blocks, or switch to Action Buttons in Settings → Controls.',
  'Tip: Press E (or tap Bag) to open the Recipe Book — craft a Workbench for 3×3 tools, furnaces, and beds.',
  'Tip: Craft a Bed and interact with it at night to skip to morning and set your respawn point.',
  'Tip: You can export your saved worlds as .json backups anytime from Load World.',
  'Tip: Hold Sneak near cliff edges to place blocks safely without falling off.',
];

export const LoadingOverlay: React.FC<{ progress: number; label: string }> = ({ progress, label }) => {
  const [tipIndex, setTipIndex] = useState(() => Math.floor(Math.random() * LOADING_TIPS.length));

  useEffect(() => {
    const id = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % LOADING_TIPS.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#141820] p-4 sm:p-6 text-stone-100">
      <div className="pixel-panel w-full max-w-md p-5 sm:p-6 text-center space-y-4">
        <div className="flex items-center justify-center gap-2.5">
          <svg viewBox="0 0 64 64" className="w-8 h-8 shrink-0" aria-hidden="true">
            <polygon points="32,6 58,18 32,30 6,18" fill="#63b541" stroke="#182218" strokeWidth="3" />
            <polygon points="6,18 32,30 32,58 6,46" fill="#8b6342" stroke="#182218" strokeWidth="3" />
            <polygon points="58,18 32,30 32,58 58,46" fill="#694a30" stroke="#182218" strokeWidth="3" />
          </svg>
          <h2 className="text-lg sm:text-xl font-bold uppercase tracking-widest text-amber-300 text-shadow-sm">
            Generating World
          </h2>
        </div>

        <div className="w-full h-5 bg-[#0e1117] border-2 border-[#3a4252] p-0.5">
          <div
            className="h-full bg-emerald-500 transition-[width] duration-150"
            style={{ width: `${Math.max(8, Math.min(100, Math.round(progress * 100)))}%` }}
          />
        </div>

        <div className="text-xs text-stone-300 uppercase tracking-wider tabular-nums">
          {label} ({Math.round(progress * 100)}%)
        </div>

        <p className="text-[11px] text-stone-400 leading-relaxed pt-2 border-t border-stone-700/80">
          {LOADING_TIPS[tipIndex]}
        </p>
      </div>
    </div>
  );
};

export const ContextLostOverlay: React.FC = () => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10141c]/92 p-4 text-stone-100">
    <div className="pixel-panel w-full max-w-sm p-6 text-center space-y-3">
      <div className="w-8 h-8 mx-auto border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
      <h2 className="text-lg font-bold uppercase tracking-wider text-amber-300">
        Reconnecting Graphics...
      </h2>
      <p className="text-xs text-stone-300 leading-relaxed">
        Your browser paused the 3D graphics context. Restoring shaders and terrain automatically without losing your world.
      </p>
    </div>
  </div>
);

export const IosFullscreenModal: React.FC<{ onClose: () => void; mode?: 'install' | 'fullscreen' }> = ({
  onClose,
  mode = 'fullscreen',
}) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 text-stone-100">
    <div className="pixel-panel w-full max-w-sm p-5 space-y-3">
      <h2 className="text-lg font-bold uppercase tracking-wider text-amber-300">
        {mode === 'install' ? 'Install BlockCraft on iOS' : 'Fullscreen on Safari / iOS'}
      </h2>
      <p className="text-xs text-stone-300 leading-relaxed">
        Safari hides browser fullscreen mode in web tabs. Install BlockCraft to your Home Screen for edge-to-edge fullscreen and offline play:
      </p>
      <ol className="text-xs text-stone-200 space-y-1.5 list-decimal list-inside bg-[#141821] p-3 border border-stone-700">
        <li>Tap the <strong className="text-white">Share</strong> button in Safari&apos;s toolbar.</li>
        <li>Scroll down and tap <strong className="text-emerald-300">Add to Home Screen</strong>.</li>
        <li>Launch <strong className="text-amber-200">BlockCraft</strong> from your Home Screen.</li>
      </ol>
      <button
        type="button"
        onClick={onClose}
        className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2 text-sm font-bold uppercase text-white cursor-pointer"
      >
        Got It
      </button>
    </div>
  </div>
);

interface PauseModalProps {
  worldName: string;
  saveStatus: string;
  isFullscreen: boolean;
  onResume: () => void;
  onSave: () => void;
  onSettings: () => void;
  onToggleFullscreen: () => void;
  onHowToPlay: () => void;
  onSaveAndQuit: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  worldName,
  saveStatus,
  isFullscreen,
  onResume,
  onSave,
  onSettings,
  onToggleFullscreen,
  onHowToPlay,
  onSaveAndQuit,
}) => (
  <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-4">
    <div className="pixel-panel w-full max-w-sm p-5 sm:p-6 text-stone-100 text-center space-y-2.5 max-h-[92dvh] overflow-y-auto">
      <h2 className="text-xl sm:text-2xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm">
        Game Paused
      </h2>
      <p className="text-xs text-stone-400 truncate">{worldName}</p>
      {saveStatus && <p className="text-xs text-emerald-300 font-bold">{saveStatus}</p>}

      <div className="flex flex-col gap-2 pt-1">
        <button
          type="button"
          onClick={onResume}
          className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2.5 px-3 text-sm font-bold uppercase text-white cursor-pointer"
        >
          Resume Game
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onSave}
            className="pixel-btn min-h-[44px] py-2 px-2 text-xs sm:text-sm font-bold uppercase text-stone-100 cursor-pointer"
          >
            Save World
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="pixel-btn min-h-[44px] py-2 px-2 text-xs sm:text-sm font-bold uppercase text-stone-100 cursor-pointer"
          >
            {isFullscreen ? 'Exit Full' : 'Fullscreen'}
          </button>
        </div>
        <button
          type="button"
          onClick={onSettings}
          className="pixel-btn w-full min-h-[44px] py-2.5 px-3 text-sm font-bold uppercase text-stone-100 cursor-pointer"
        >
          Settings
        </button>
        <button
          type="button"
          onClick={onHowToPlay}
          className="pixel-btn w-full min-h-[44px] py-2 px-3 text-xs font-bold uppercase text-amber-200 cursor-pointer"
        >
          How to Play
        </button>
        <button
          type="button"
          onClick={onSaveAndQuit}
          className="pixel-btn pixel-btn-danger w-full min-h-[44px] py-2.5 px-3 text-sm font-bold uppercase text-white cursor-pointer"
        >
          Save &amp; Quit to Menu
        </button>
      </div>
    </div>
  </div>
);

interface HowToPlayModalProps {
  hasTouch: boolean;
  onDismiss: () => void;
}

export const HowToPlayModal: React.FC<HowToPlayModalProps> = ({ hasTouch, onDismiss }) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-3 sm:p-4">
    <div className="pixel-panel w-full max-w-lg p-5 sm:p-6 text-stone-100 space-y-3.5 max-h-[92dvh] overflow-y-auto">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg sm:text-xl font-bold uppercase tracking-wider text-amber-300 text-shadow-sm">
          Welcome to BlockCraft
        </h2>
        <span className="text-[10px] uppercase px-2 py-0.5 bg-emerald-900/80 border border-emerald-500/60 text-emerald-200 shrink-0">
          Quick Guide
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className="p-2.5 bg-[#151821] border border-stone-700 space-y-1">
          <div className="font-bold text-amber-200 uppercase">
            {hasTouch ? 'Touch Movement' : 'Explore & Move'}
          </div>
          <p className="text-stone-300">
            {hasTouch ? (
              <>
                Drag the <strong className="text-white">left half</strong> to move (push far up to sprint). Drag the{' '}
                <strong className="text-white">right half</strong> to look around.
              </>
            ) : (
              <>
                <strong className="text-white">WASD</strong> move, <strong className="text-white">Space</strong> jump,{' '}
                <strong className="text-white">Ctrl</strong> sprint, <strong className="text-white">Shift</strong> edge-safe sneak.
              </>
            )}
          </p>
        </div>
        <div className="p-2.5 bg-[#151821] border border-stone-700 space-y-1">
          <div className="font-bold text-amber-200 uppercase">Mine &amp; Build</div>
          <p className="text-stone-300">
            {hasTouch ? (
              <>
                <strong className="text-white">Long-press</strong> to mine blocks &amp; attack.{' '}
                <strong className="text-white">Tap</strong> to place blocks, open stations, or eat food.
              </>
            ) : (
              <>
                <strong className="text-white">Left-Click</strong> mines blocks &amp; attacks mobs.{' '}
                <strong className="text-white">Right-Click</strong> places blocks, opens stations, eats food &amp; uses buckets.
              </>
            )}
          </p>
        </div>
        <div className="p-2.5 bg-[#151821] border border-stone-700 space-y-1">
          <div className="font-bold text-amber-200 uppercase">Craft &amp; Smelt</div>
          <p className="text-stone-300">
            Open Inventory (<strong className="text-white">E</strong> / <strong className="text-white">Bag</strong>) for the{' '}
            <strong className="text-emerald-300">Recipe Book</strong>. Craft a Workbench for 3×3 tools, furnaces &amp; beds.
          </p>
        </div>
        <div className="p-2.5 bg-[#151821] border border-stone-700 space-y-1">
          <div className="font-bold text-amber-200 uppercase">Customize Anywhere</div>
          <p className="text-stone-300">
            Customize touch button positions, key bindings, quality presets, and accessibility options in{' '}
            <strong className="text-white">Settings</strong>.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2.5 text-sm font-bold uppercase text-white cursor-pointer"
      >
        Start Playing
      </button>
    </div>
  </div>
);

interface DeathModalProps {
  reason: string;
  dayCount: number;
  level: number;
  keepInventory: boolean;
  onRespawn: () => void;
  onQuit: () => void;
}

export const DeathModal: React.FC<DeathModalProps> = ({
  reason,
  dayCount,
  level,
  keepInventory,
  onRespawn,
  onQuit,
}) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#3a0d0d]/75 p-4">
    <div className="pixel-panel w-full max-w-sm p-5 sm:p-6 text-center text-stone-100 space-y-3.5 max-h-[92dvh] overflow-y-auto">
      <h2 className="text-2xl sm:text-3xl font-bold uppercase tracking-wider text-red-400 text-shadow-pixel">
        You Died
      </h2>
      <p className="text-sm text-stone-200">{reason}</p>
      <p className="text-[11px] text-stone-400">
        {keepInventory
          ? 'Keep Inventory is enabled — your items are safe.'
          : 'Your items were dropped where you fell.'}
      </p>
      <div className="grid grid-cols-2 gap-2 text-xs bg-[#14171f] p-2.5 border border-stone-700 tabular-nums">
        <div>
          <div className="text-stone-400 uppercase text-[10px]">Days Survived</div>
          <div className="text-base font-bold text-amber-300">{dayCount}</div>
        </div>
        <div>
          <div className="text-stone-400 uppercase text-[10px]">XP Level</div>
          <div className="text-base font-bold text-emerald-300">{level}</div>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          data-start="true"
          onClick={onRespawn}
          className="pixel-btn pixel-btn-primary w-full min-h-[44px] py-2.5 text-sm font-bold uppercase text-white cursor-pointer"
        >
          Respawn
        </button>
        <button
          type="button"
          onClick={onQuit}
          className="pixel-btn w-full min-h-[44px] py-2.5 text-sm font-bold uppercase text-stone-200 cursor-pointer"
        >
          Quit to Menu
        </button>
      </div>
    </div>
  </div>
);

export const WebGLErrorScreen: React.FC = () => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#141820] p-6 text-stone-100">
    <div className="pixel-panel max-w-md p-6 text-center space-y-3">
      <h1 className="text-2xl font-bold uppercase text-red-400">WebGL Unavailable</h1>
      <p className="text-sm text-stone-300">
        BlockCraft requires WebGL to render its 3D voxel world. Please enable hardware acceleration or try a modern browser.
      </p>
    </div>
  </div>
);
