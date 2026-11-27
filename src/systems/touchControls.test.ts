import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRadialDeadzone,
  clampTouchLayout,
  classifyTouchGesture,
  computeJoystickOutput,
  createGamepadPrevButtons,
  formatKeyCodeLabel,
  pollGamepadInput,
  sanitizeKeyBindings,
} from './inputMapping';

describe('Touch Joystick & Gesture Classifier', () => {
  it('applies deadzone near center and clamps outside radius', () => {
    const dead = computeJoystickOutput(100, 100, 103, 98, 48);
    assert.equal(dead.moveX, 0);
    assert.equal(dead.moveY, 0);
    assert.equal(dead.sprint, false);

    const clamped = computeJoystickOutput(100, 100, 260, 100, 48);
    assert.equal(clamped.moveX, 1);
    assert.equal(clamped.moveY, 0);
    assert.ok(Math.hypot(clamped.dx, clamped.dy) <= 48.01);
  });

  it('activates forward sprint zone only when pushed far forward within cone', () => {
    const sprintFwd = computeJoystickOutput(100, 100, 104, 48, 48);
    assert.ok(sprintFwd.moveY >= 0.9);
    assert.equal(sprintFwd.sprint, true);

    const walkFwd = computeJoystickOutput(100, 100, 100, 72, 48);
    assert.ok(walkFwd.moveY > 0.4 && walkFwd.moveY < 0.8);
    assert.equal(walkFwd.sprint, false);

    const backward = computeJoystickOutput(100, 100, 100, 160, 48);
    assert.equal(backward.moveY, -1);
    assert.equal(backward.sprint, false);
  });

  it('distinguishes tap_place, look drag, and hold_break accurately', () => {
    assert.equal(classifyTouchGesture(4, 140, true), 'tap_place');
    assert.equal(classifyTouchGesture(14, 90, false), 'look');
    assert.equal(classifyTouchGesture(5, 300, false), 'hold_break');
    assert.equal(classifyTouchGesture(3, 120, false), 'pending');
  });

  it('clamps custom touch layouts safely inside viewport bounds', () => {
    const clamped = clampTouchLayout({
      jump: { xPct: 120, yPct: -10, scale: 3.0 },
    });
    assert.equal(clamped.jump.xPct, 94);
    assert.equal(clamped.jump.yPct, 6);
    assert.equal(clamped.jump.scale, 1.5);
  });

  it('sanitizes key bindings and formats readable labels', () => {
    const kb = sanitizeKeyBindings({ forward: 'ArrowUp', jump: '' });
    assert.equal(kb.forward, 'ArrowUp');
    assert.equal(kb.jump, 'Space');
    assert.equal(formatKeyCodeLabel('KeyW'), 'W');
    assert.equal(formatKeyCodeLabel('ShiftLeft'), 'Shift');
  });
});

describe('Gamepad Input Mapping', () => {
  it('applies radial deadzones and edge-triggers discrete buttons', () => {
    assert.deepEqual(applyRadialDeadzone(0.05, -0.05, 0.16), [0, 0]);

    const prev = createGamepadPrevButtons();
    const makePad = (btnIdx: number[]): Gamepad =>
      ({
        connected: true,
        axes: [0.8, -0.95, 0.5, 0],
        buttons: Array.from({ length: 12 }, (_, i) => ({
          pressed: btnIdx.includes(i),
          value: btnIdx.includes(i) ? 1 : 0,
        })),
      }) as unknown as Gamepad;

    const frame1 = pollGamepadInput([makePad([0, 3, 5, 7])], prev);
    assert.equal(frame1.connected, true);
    assert.equal(frame1.jump, true);
    assert.equal(frame1.breaking, true);
    assert.equal(frame1.inventoryPressed, true);
    assert.equal(frame1.hotbarDelta, 1);
    assert.ok(frame1.moveY > 0.7);

    // Holding the same button on frame 2 should NOT re-fire edge-triggered actions
    const frame2 = pollGamepadInput([makePad([0, 3, 5, 7])], prev);
    assert.equal(frame2.inventoryPressed, false);
    assert.equal(frame2.hotbarDelta, 0);
    assert.equal(frame2.jump, true);
  });
});
