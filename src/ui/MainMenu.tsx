import React, { useEffect } from 'react';
import { ScreenMode } from '../types/game';

interface MainMenuProps {
  hasSavedWorlds: boolean;
  isOnline: boolean;
  isFullscreen: boolean;
  canInstallPwa: boolean;
  showIosInstallHint: boolean;
  isInstalled: boolean;
  hasTouch: boolean;
  onQuickPlay: () => void;
  onNavigate: (mode: ScreenMode) => void;
  onInstallPwa: () => void;
  onOpenIosGuide: () => void;
  onToggleFullscreen: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  hasSavedWorlds,
  isOnline,
  isFullscreen,
  canInstallPwa,
  showIosInstallHint,
  isInstalled,
  hasTouch,
  onQuickPlay,
  onNavigate,
  onInstallPwa,
  onOpenIosGuide,
  onToggleFullscreen,
}) => {
  // Bind Enter / Space on title screen to trigger quick start
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onQuickPlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onQuickPlay]);

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col items-center justify-between px-4 pointer-events-none"
      style={{
        paddingTop: 'max(14px, var(--safe-top, 0px))',
        paddingBottom: 'max(12px, var(--safe-bottom, 0px))',
        paddingLeft: 'max(16px, var(--safe-left, 0px))',
        paddingRight: 'max(16px, var(--safe-right, 0px))',
      }}
    >
      {/* Top utility bar: Offline indicator + Install PWA + Fullscreen */}
      <div className="w-full flex items-center justify-between gap-2 pointer-events-auto">
        <div className="flex items-center gap-2 min-w-0">
          {!isOnline && (
            <span className="px-2.5 py-1 bg-amber-950/90 border border-amber-400/70 text-[11px] font-bold uppercase text-amber-200 whitespace-nowrap">
              Offline Ready
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isInstalled && canInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="pixel-btn pixel-btn-primary min-h-[40px] px-3 py-1.5 text-xs font-bold uppercase text-white cursor-pointer"
            >
              Install App
            </button>
          )}
          {!isInstalled && !canInstallPwa && showIosInstallHint && (
            <button
              type="button"
              onClick={onOpenIosGuide}
              className="pixel-btn min-h-[40px] px-3 py-1.5 text-xs font-bold uppercase text-amber-200 cursor-pointer"
            >
              Add to Home
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className="pixel-btn min-h-[40px] px-3 py-1.5 text-xs font-bold uppercase text-stone-100 cursor-pointer"
          >
            {isFullscreen ? 'Exit Full' : 'Fullscreen'}
          </button>
        </div>
      </div>

      {/* Upper calm sky negative space: Bespoke inline SVG voxel Title Lockup */}
      <div className="flex flex-col items-center select-none my-auto">
        <svg
          viewBox="0 0 640 124"
          className="w-[min(560px,88vw)] max-h-[16dvh] h-auto drop-shadow-[0_6px_0_rgba(0,0,0,0.68)]"
          role="img"
          aria-label="BlockCraft"
        >
          {/* Decorative isometric voxel grass cube emblem */}
          <g transform="translate(18, 22)">
            <polygon points="36,4 68,20 36,36 4,20" fill="#63b541" stroke="#182218" strokeWidth="3" />
            <polygon points="4,20 36,36 36,74 4,58" fill="#8b6342" stroke="#182218" strokeWidth="3" />
            <polygon points="68,20 36,36 36,74 68,58" fill="#694a30" stroke="#182218" strokeWidth="3" />
            <polygon points="4,20 36,36 36,46 4,30" fill="#4f9632" />
            <polygon points="68,20 36,36 36,46 68,30" fill="#3f7a27" />
          </g>

          <text
            x="104"
            y="84"
            fontFamily="ui-monospace, Consolas, Menlo, monospace"
            fontWeight="900"
            fontSize="74"
            letterSpacing="4"
            fill="#1b212a"
            stroke="#11151b"
            strokeWidth="12"
            strokeLinejoin="round"
            paintOrder="stroke fill"
            transform="translate(0, 7)"
          >
            BLOCKCRAFT
          </text>
          <text
            x="104"
            y="84"
            fontFamily="ui-monospace, Consolas, Menlo, monospace"
            fontWeight="900"
            fontSize="74"
            letterSpacing="4"
            fill="#e8edf2"
            stroke="#242b36"
            strokeWidth="6"
            strokeLinejoin="round"
            paintOrder="stroke fill"
          >
            BLOCKCRAFT
          </text>
          <rect x="108" y="96" width="496" height="5" fill="#5da83c" stroke="#182218" strokeWidth="2" />
        </svg>
        <p className="mt-1 text-[clamp(10px,1.8vw,14px)] tracking-[0.2em] uppercase text-stone-100 text-shadow-pixel font-bold text-center">
          Procedural Voxel Sandbox Survival
        </p>

        {/* Center-lower Menu Stack */}
        <nav
          aria-label="Main menu"
          className="w-full max-w-sm flex flex-col gap-2 sm:gap-2.5 mt-4 sm:mt-6 pointer-events-auto"
        >
          <button
            type="button"
            data-start="true"
            onClick={onQuickPlay}
            className="pixel-btn pixel-btn-primary w-full min-h-[48px] py-2.5 sm:py-3.5 px-5 text-base sm:text-lg font-bold tracking-wider uppercase text-white text-shadow-pixel cursor-pointer leading-snug"
          >
            {hasSavedWorlds ? 'Play Last World' : 'Play'}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('new_world')}
              className="pixel-btn min-h-[44px] py-2 px-3 text-xs sm:text-sm font-bold tracking-wide uppercase text-stone-100 text-shadow-sm cursor-pointer leading-tight"
            >
              New World
            </button>
            <button
              type="button"
              onClick={() => onNavigate('load_world')}
              className="pixel-btn min-h-[44px] py-2 px-3 text-xs sm:text-sm font-bold tracking-wide uppercase text-stone-100 text-shadow-sm cursor-pointer leading-tight"
            >
              Load World
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="pixel-btn min-h-[44px] py-2 px-2 text-xs font-bold tracking-wide uppercase text-stone-200 text-shadow-sm cursor-pointer leading-tight"
            >
              Settings
            </button>
            <button
              type="button"
              onClick={() => onNavigate('controls')}
              className="pixel-btn min-h-[44px] py-2 px-2 text-xs font-bold tracking-wide uppercase text-stone-200 text-shadow-sm cursor-pointer leading-tight"
            >
              Controls
            </button>
            <button
              type="button"
              onClick={() => onNavigate('about')}
              className="pixel-btn min-h-[44px] py-2 px-2 text-xs font-bold tracking-wide uppercase text-stone-200 text-shadow-sm cursor-pointer leading-tight"
            >
              About
            </button>
          </div>
        </nav>
      </div>

      {/* Single responsive control hint line */}
      <div className="px-3 py-1 bg-[#10141c]/75 text-[10px] sm:text-xs text-stone-100 tracking-wide text-shadow-sm text-center max-w-[94vw]">
        {hasTouch
          ? 'Left Drag Move · Right Drag Look · Tap Place · Hold Break · Swipe Hotbar'
          : 'WASD Move · Space Jump · Left Break · Right Place · E Inventory · Esc Pause'}
      </div>
    </div>
  );
};
