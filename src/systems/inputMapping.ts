import {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_TOUCH_LAYOUT,
  KeyAction,
  KeyBindings,
  TouchButtonId,
  TouchControlLayout,
} from '../types/game';

export interface JoystickOutput {
  moveX: number; // -1..1
  moveY: number; // -1..1 (forward positive)
  sprint: boolean;
  dx: number;
  dy: number;
}

/**
 * Pure virtual joystick math:
 * - Clamps thumb vector inside `radius`
 * - Applies a 12% deadzone for crisp neutral stance
 * - Activates sprint zone when pushed >= 88% forward within ±35° cone
 */
export function computeJoystickOutput(
  originX: number,
  originY: number,
  curX: number,
  curY: number,
  radius = 48,
): JoystickOutput {
  const rawDx = curX - originX;
  const rawDy = curY - originY;
  const dist = Math.hypot(rawDx, rawDy);
  const clampedDist = Math.min(dist, radius);
  const scale = dist > 0.001 ? clampedDist / dist : 0;
  const dx = rawDx * scale;
  const dy = rawDy * scale;

  const norm = clampedDist / Math.max(1, radius);
  if (norm < 0.12) {
    return { moveX: 0, moveY: 0, sprint: false, dx, dy };
  }

  const moveX = Math.max(-1, Math.min(1, dx / radius)) || 0;
  const moveY = Math.max(-1, Math.min(1, -dy / radius)) || 0; // up on screen is forward (+1)
  const sprint = moveY >= 0.86 && Math.abs(moveX) <= 0.48;
  return { moveX, moveY, sprint, dx, dy };
}

export type TouchGestureResult = 'pending' | 'look' | 'tap_place' | 'hold_break';

/**
 * Classifies right-side touch interaction:
 * - Movement > 10px => 'look' (drag camera)
 * - Held >= 280ms without moving > 10px => 'hold_break' (mining)
 * - Released before 280ms without moving > 10px => 'tap_place' (place/interact)
 */
export function classifyTouchGesture(
  maxMovedPx: number,
  elapsedMs: number,
  released: boolean,
  moveThresholdPx = 10,
  longPressMs = 280,
): TouchGestureResult {
  if (maxMovedPx > moveThresholdPx) return 'look';
  if (elapsedMs >= longPressMs) return 'hold_break';
  if (released) return 'tap_place';
  return 'pending';
}

export function clampTouchLayout(layout: Partial<TouchControlLayout> | undefined): TouchControlLayout {
  const result: TouchControlLayout = { ...DEFAULT_TOUCH_LAYOUT };
  if (!layout) return result;
  const keys = Object.keys(DEFAULT_TOUCH_LAYOUT) as TouchButtonId[];
  for (const k of keys) {
    const item = layout[k];
    if (item && typeof item.xPct === 'number' && typeof item.yPct === 'number') {
      result[k] = {
        xPct: Math.max(6, Math.min(94, item.xPct)),
        yPct: Math.max(6, Math.min(90, item.yPct)),
        scale: Math.max(0.8, Math.min(1.5, Number(item.scale) || 1.0)),
      };
    }
  }
  return result;
}

export function sanitizeKeyBindings(partial: Partial<KeyBindings> | undefined): KeyBindings {
  const result: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  if (!partial) return result;
  for (const action of Object.keys(DEFAULT_KEY_BINDINGS) as KeyAction[]) {
    const val = partial[action];
    if (typeof val === 'string' && val.length > 0 && val.length <= 24) {
      result[action] = val;
    }
  }
  return result;
}

export function formatKeyCodeLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return 'Space';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  return code;
}

export interface GamepadFrameInput {
  connected: boolean;
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
  breaking: boolean;
  placing: boolean;
  inventoryPressed: boolean;
  pausePressed: boolean;
  cameraPressed: boolean;
  hotbarDelta: number; // -1, 0, +1
}

export function applyRadialDeadzone(x: number, y: number, deadzone = 0.16): [number, number] {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone) return [0, 0];
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  return [(x / mag) * scaled, (y / mag) * scaled];
}

export interface GamepadPrevButtons {
  inventory: boolean;
  pause: boolean;
  camera: boolean;
  lb: boolean;
  rb: boolean;
}

export function createGamepadPrevButtons(): GamepadPrevButtons {
  return { inventory: false, pause: false, camera: false, lb: false, rb: false };
}

/**
 * Pure standard-layout Gamepad API reader (Xbox / PlayStation / Switch Pro).
 */
export function pollGamepadInput(
  gamepads: ReadonlyArray<Gamepad | null> | null,
  prev: GamepadPrevButtons,
): GamepadFrameInput {
  const empty: GamepadFrameInput = {
    connected: false,
    moveX: 0,
    moveY: 0,
    lookX: 0,
    lookY: 0,
    jump: false,
    sneak: false,
    sprint: false,
    breaking: false,
    placing: false,
    inventoryPressed: false,
    pausePressed: false,
    cameraPressed: false,
    hotbarDelta: 0,
  };
  if (!gamepads) return empty;
  let pad: Gamepad | null = null;
  for (let i = 0; i < gamepads.length; i++) {
    const g = gamepads[i];
    if (g && g.connected) {
      pad = g;
      break;
    }
  }
  if (!pad) return empty;

  const [mx, myRaw] = applyRadialDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, 0.16);
  const [lx, ly] = applyRadialDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, 0.16);

  const btn = (idx: number) => Boolean(pad!.buttons[idx]?.pressed);
  const trig = (idx: number) => (pad!.buttons[idx]?.value ?? 0) > 0.35 || btn(idx);

  const invNow = btn(3); // Y / Triangle
  const pauseNow = btn(9); // Start / Options
  const camNow = btn(2); // X / Square
  const lbNow = btn(4); // LB / L1
  const rbNow = btn(5); // RB / R1

  const inventoryPressed = invNow && !prev.inventory;
  const pausePressed = pauseNow && !prev.pause;
  const cameraPressed = camNow && !prev.camera;
  const hotbarDelta = (rbNow && !prev.rb ? 1 : 0) - (lbNow && !prev.lb ? 1 : 0);

  prev.inventory = invNow;
  prev.pause = pauseNow;
  prev.camera = camNow;
  prev.lb = lbNow;
  prev.rb = rbNow;

  return {
    connected: true,
    moveX: mx,
    moveY: -myRaw, // stick up (-1) is forward (+1)
    lookX: lx,
    lookY: ly,
    jump: btn(0), // A / Cross
    sneak: btn(1) || btn(11), // B / Circle or R3
    sprint: btn(10) || -myRaw > 0.9, // L3 or full forward
    breaking: trig(7), // RT / R2
    placing: trig(6), // LT / L2
    inventoryPressed,
    pausePressed,
    cameraPressed,
    hotbarDelta,
  };
}
