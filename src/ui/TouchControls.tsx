import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GameMode, GameSettings, MobileInputState, TouchButtonId } from '../types/game';
import { classifyTouchGesture, computeJoystickOutput } from '../systems/inputMapping';

interface TouchControlsProps {
  settings: GameSettings;
  mode: GameMode;
  sneaking: boolean;
  flying: boolean;
  thirdPerson: boolean;
  miningProgress: number;
  onMobileInput: (partial: Partial<MobileInputState>) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onTapPlace: () => void;
  onBreakingChange: (active: boolean) => void;
  onToggleSneak: () => void;
  onToggleFly: () => void;
  onToggleCamera: () => void;
  onOpenInventory: () => void;
  onOpenChat: () => void;
  onOpenPause: () => void;
  onFirstGesture: () => void;
}

interface FloatingStickVisual {
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  sprint: boolean;
}

interface HoldRingVisual {
  x: number;
  y: number;
}

const JOYSTICK_RADIUS = 48;

export const TouchControls: React.FC<TouchControlsProps> = ({
  settings,
  mode,
  sneaking,
  flying,
  thirdPerson,
  miningProgress,
  onMobileInput,
  onLookDelta,
  onTapPlace,
  onBreakingChange,
  onToggleSneak,
  onToggleFly,
  onToggleCamera,
  onOpenInventory,
  onOpenChat,
  onOpenPause,
  onFirstGesture,
}) => {
  const [stickVisual, setStickVisual] = useState<FloatingStickVisual | null>(null);
  const [holdRing, setHoldRing] = useState<HoldRingVisual | null>(null);

  const joyRef = useRef<{ pointerId: number; ox: number; oy: number } | null>(null);
  const lookRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    maxMoved: number;
    startTime: number;
    mode: 'pending' | 'look' | 'break';
    timer: number | null;
  } | null>(null);

  // Clean up any active pointers/timers if unmounted while held
  useEffect(() => {
    return () => {
      if (lookRef.current?.timer) window.clearTimeout(lookRef.current.timer);
      onMobileInput({ moveX: 0, moveY: 0, sprint: false, jump: false, breaking: false, placing: false });
      onBreakingChange(false);
    };
  }, [onMobileInput, onBreakingChange]);

  const cancelLookTimer = () => {
    if (lookRef.current?.timer) {
      window.clearTimeout(lookRef.current.timer);
      lookRef.current.timer = null;
    }
  };

  // Left-half floating virtual joystick
  const handleJoyDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (joyRef.current !== null) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      onFirstGesture();
      joyRef.current = { pointerId: e.pointerId, ox: e.clientX, oy: e.clientY };
      setStickVisual({ ox: e.clientX, oy: e.clientY, dx: 0, dy: 0, sprint: false });
    },
    [onFirstGesture],
  );

  const handleJoyMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const j = joyRef.current;
      if (!j || j.pointerId !== e.pointerId) return;
      e.preventDefault();
      const out = computeJoystickOutput(j.ox, j.oy, e.clientX, e.clientY, JOYSTICK_RADIUS);
      setStickVisual({ ox: j.ox, oy: j.oy, dx: out.dx, dy: out.dy, sprint: out.sprint });
      onMobileInput({ moveX: out.moveX, moveY: out.moveY, sprint: out.sprint });
    },
    [onMobileInput],
  );

  const handleJoyUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const j = joyRef.current;
      if (!j || j.pointerId !== e.pointerId) return;
      e.preventDefault();
      joyRef.current = null;
      setStickVisual(null);
      onMobileInput({ moveX: 0, moveY: 0, sprint: false });
    },
    [onMobileInput],
  );

  // Right-half inertia-free look + tap-to-place + long-press-to-break
  const handleLookDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (lookRef.current !== null) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      onFirstGesture();

      const gestureEnabled = settings.touchActionMode === 'gesture';
      const state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        maxMoved: 0,
        startTime: performance.now(),
        mode: (gestureEnabled ? 'pending' : 'look') as 'pending' | 'look' | 'break',
        timer: null as number | null,
      };

      if (gestureEnabled) {
        state.timer = window.setTimeout(() => {
          const cur = lookRef.current;
          if (!cur || cur.pointerId !== e.pointerId) return;
          const res = classifyTouchGesture(cur.maxMoved, performance.now() - cur.startTime, false);
          if (res === 'hold_break') {
            cur.mode = 'break';
            setHoldRing({ x: cur.lastX, y: cur.lastY });
            onBreakingChange(true);
          }
        }, 280);
      }

      lookRef.current = state;
    },
    [onFirstGesture, settings.touchActionMode, onBreakingChange],
  );

  const handleLookMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const l = lookRef.current;
      if (!l || l.pointerId !== e.pointerId) return;
      e.preventDefault();
      const dx = e.clientX - l.lastX;
      const dy = e.clientY - l.lastY;
      l.lastX = e.clientX;
      l.lastY = e.clientY;
      l.maxMoved = Math.max(l.maxMoved, Math.hypot(e.clientX - l.startX, e.clientY - l.startY));

      if (l.mode === 'pending') {
        const res = classifyTouchGesture(l.maxMoved, performance.now() - l.startTime, false);
        if (res === 'look') {
          cancelLookTimer();
          l.mode = 'look';
        }
      }

      if (l.mode === 'look') {
        onLookDelta(dx, dy);
      } else if (l.mode === 'break') {
        // Allow gentle aim adjustments while mining without cancelling break
        onLookDelta(dx * 0.65, dy * 0.65);
        setHoldRing({ x: e.clientX, y: e.clientY });
      }
    },
    [onLookDelta],
  );

  const handleLookUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const l = lookRef.current;
      if (!l || l.pointerId !== e.pointerId) return;
      e.preventDefault();
      cancelLookTimer();

      if (l.mode === 'break') {
        onBreakingChange(false);
        setHoldRing(null);
      } else if (l.mode === 'pending' && settings.touchActionMode === 'gesture') {
        const res = classifyTouchGesture(l.maxMoved, performance.now() - l.startTime, true);
        if (res === 'tap_place') {
          onTapPlace();
        }
      }

      lookRef.current = null;
    },
    [onBreakingChange, onTapPlace, settings.touchActionMode],
  );

  const anchorStyle = (id: TouchButtonId): React.CSSProperties => {
    const a = settings.touchLayout[id];
    return {
      left: `clamp(26px, ${a.xPct}%, calc(100% - 26px))`,
      top: `clamp(26px, ${a.yPct}%, calc(100% - 96px))`,
      transform: `translate(-50%, -50%) scale(${a.scale})`,
    };
  };

  const holdRadius = 28;
  const holdCircumference = 2 * Math.PI * holdRadius;
  const holdOffset = holdCircumference * (1 - Math.max(0.05, Math.min(1, miningProgress)));

  return (
    <div
      data-testid="touch-controls"
      className="fixed inset-0 z-10 pointer-events-none select-none touch-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Left half: floating virtual joystick capture surface */}
      <div
        aria-label="Movement joystick area"
        className="fixed left-0 top-14 bottom-20 w-[46%] pointer-events-auto touch-none"
        onPointerDown={handleJoyDown}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyUp}
        onPointerCancel={handleJoyUp}
      />

      {/* Right half: inertia-free look + gesture action surface */}
      <div
        aria-label="Camera look area"
        className="fixed right-0 top-14 bottom-20 w-[54%] pointer-events-auto touch-none"
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookUp}
        onPointerCancel={handleLookUp}
      />

      {/* Subtle resting joystick cue when thumb is lifted */}
      {!stickVisual && (
        <div
          className="fixed left-6 bottom-24 w-20 h-20 rounded-full border-2 border-stone-300/35 bg-[#121620]/30 flex items-center justify-center pointer-events-none"
          aria-hidden="true"
        >
          <div className="w-7 h-7 rounded-full bg-stone-200/35 border border-stone-100/40" />
        </div>
      )}

      {/* Active floating joystick ring + knob + forward sprint badge */}
      {stickVisual && (
        <div
          className="fixed pointer-events-none"
          style={{
            left: stickVisual.ox,
            top: stickVisual.oy,
            transform: 'translate(-50%, -50%)',
          }}
        >
          {stickVisual.sprint && (
            <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-amber-500/90 text-[#12151c] text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">
              Sprint
            </div>
          )}
          <div
            className={`w-24 h-24 rounded-full border-2 flex items-center justify-center ${
              stickVisual.sprint
                ? 'border-amber-300/90 bg-amber-500/20'
                : 'border-stone-200/70 bg-[#121620]/50'
            }`}
          >
            <div
              className="w-10 h-10 rounded-full bg-stone-100/80 border-2 border-stone-800/70"
              style={{
                transform: `translate(${stickVisual.dx}px, ${stickVisual.dy}px)`,
              }}
            />
          </div>
        </div>
      )}

      {/* Long-press break progress ring around touch point */}
      {holdRing && (
        <svg
          viewBox="0 0 68 68"
          className="fixed w-16 h-16 pointer-events-none"
          style={{
            left: holdRing.x,
            top: holdRing.y,
            transform: 'translate(-50%, -50%)',
          }}
          aria-hidden="true"
        >
          <circle cx="34" cy="34" r={holdRadius} fill="rgba(16,20,28,0.35)" stroke="rgba(255,255,255,0.28)" strokeWidth="4" />
          <circle
            cx="34"
            cy="34"
            r={holdRadius}
            fill="none"
            stroke="#fbbf24"
            strokeWidth="4.5"
            strokeDasharray={holdCircumference}
            strokeDashoffset={holdOffset}
            strokeLinecap="square"
            transform="rotate(-90 34 34)"
          />
        </svg>
      )}

      {/* Repositionable Action & Utility Touch Buttons (all >= 44x44 CSS px) */}
      <button
        type="button"
        aria-label="Jump"
        style={anchorStyle('jump')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onMobileInput({ jump: true });
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onMobileInput({ jump: false });
        }}
        onPointerCancel={() => onMobileInput({ jump: false })}
        className="touch-btn fixed w-13 h-13 rounded-full flex items-center justify-center text-[11px] font-bold uppercase text-white pointer-events-auto cursor-pointer"
      >
        Jump
      </button>

      <button
        type="button"
        aria-label="Toggle Sneak"
        aria-pressed={sneaking}
        style={anchorStyle('sneak')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onToggleSneak();
        }}
        className={`touch-btn fixed w-12 h-12 rounded-full flex items-center justify-center text-[10px] font-bold uppercase pointer-events-auto cursor-pointer ${
          sneaking ? 'touch-btn-active text-emerald-200' : 'text-stone-100'
        }`}
      >
        Sneak
      </button>

      {mode === 'creative' && (
        <button
          type="button"
          aria-label="Toggle Fly"
          aria-pressed={flying}
          style={anchorStyle('fly')}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onFirstGesture();
            onToggleFly();
          }}
          className={`touch-btn fixed w-12 h-12 rounded-full flex items-center justify-center text-[10px] font-bold uppercase pointer-events-auto cursor-pointer ${
            flying ? 'border-sky-400 bg-sky-700/80 text-white' : 'text-stone-100'
          }`}
        >
          Fly
        </button>
      )}

      {settings.touchActionMode === 'buttons' && (
        <>
          <button
            type="button"
            aria-label="Break Block"
            style={anchorStyle('breakBtn')}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onFirstGesture();
              onBreakingChange(true);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBreakingChange(false);
            }}
            onPointerCancel={() => onBreakingChange(false)}
            className="touch-btn fixed w-13 h-13 rounded-full border-red-400/80 bg-red-900/65 flex items-center justify-center text-[10px] font-bold uppercase text-white pointer-events-auto cursor-pointer"
          >
            Break
          </button>

          <button
            type="button"
            aria-label="Place or Interact"
            style={anchorStyle('placeBtn')}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onFirstGesture();
              onTapPlace();
              onMobileInput({ placing: true });
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onMobileInput({ placing: false });
            }}
            onPointerCancel={() => onMobileInput({ placing: false })}
            className="touch-btn fixed w-13 h-13 rounded-full border-emerald-400/80 bg-emerald-900/65 flex items-center justify-center text-[10px] font-bold uppercase text-white pointer-events-auto cursor-pointer"
          >
            Place
          </button>
        </>
      )}

      {/* Top utility buttons (Inventory, Chat, Camera F5, Pause) */}
      <button
        type="button"
        aria-label="Toggle Camera View"
        aria-pressed={thirdPerson}
        style={anchorStyle('camera')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onToggleCamera();
        }}
        className={`touch-btn fixed w-11 h-11 flex items-center justify-center text-[10px] font-bold uppercase pointer-events-auto cursor-pointer ${
          thirdPerson ? 'touch-btn-active text-emerald-200' : 'text-stone-100'
        }`}
      >
        Cam
      </button>

      <button
        type="button"
        aria-label="Open Chat"
        style={anchorStyle('chat')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onOpenChat();
        }}
        className="touch-btn fixed w-11 h-11 flex items-center justify-center text-[10px] font-bold uppercase text-stone-100 pointer-events-auto cursor-pointer"
      >
        Chat
      </button>

      <button
        type="button"
        aria-label="Open Inventory"
        style={anchorStyle('inventory')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onOpenInventory();
        }}
        className="touch-btn fixed w-11 h-11 flex items-center justify-center text-[10px] font-bold uppercase text-stone-100 pointer-events-auto cursor-pointer"
      >
        Bag
      </button>

      <button
        type="button"
        aria-label="Pause Game"
        style={anchorStyle('pause')}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstGesture();
          onOpenPause();
        }}
        className="touch-btn fixed w-11 h-11 flex items-center justify-center text-stone-100 pointer-events-auto cursor-pointer"
      >
        <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor" aria-hidden="true">
          <rect x="3" y="2" width="3.5" height="12" />
          <rect x="9.5" y="2" width="3.5" height="12" />
        </svg>
      </button>
    </div>
  );
};
