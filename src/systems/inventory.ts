import { ArmorSlotType, getItemDef, getMaxDurability, getMaxStackSize } from '../world/blocks';
import { InventorySlot } from '../types/game';

export const HOTBAR_SIZE = 9;
export const INVENTORY_SIZE = 36;
export const ARMOR_SIZE = 4;

export const ARMOR_SLOT_ORDER: ArmorSlotType[] = ['helmet', 'chestplate', 'leggings', 'boots'];

export function emptySlot(): InventorySlot {
  return { itemId: 0, count: 0 };
}

export function createEmptySlots(count: number): InventorySlot[] {
  return Array.from({ length: count }, () => emptySlot());
}

export function cloneSlot(slot: InventorySlot): InventorySlot {
  return { ...slot };
}

export function isSlotEmpty(slot: InventorySlot | undefined): boolean {
  return !slot || slot.itemId === 0 || slot.count <= 0;
}

export function createSlot(itemId: number, count = 1, durability?: number): InventorySlot {
  if (itemId === 0 || count <= 0) return emptySlot();
  const maxDur = getMaxDurability(itemId);
  if (maxDur !== undefined) {
    return {
      itemId,
      count: 1,
      durability: durability ?? maxDur,
      maxDurability: maxDur,
    };
  }
  return { itemId, count: Math.min(count, getMaxStackSize(itemId)) };
}

/**
 * Adds items to an inventory array (mutating in-place) and returns leftover count.
 * Prioritizes merging into existing matching stacks first, then empty hotbar slots, then main slots.
 */
export function addItemToInventory(
  slots: InventorySlot[],
  itemId: number,
  count: number,
  durability?: number,
): number {
  if (itemId === 0 || count <= 0) return 0;
  const maxStack = getMaxStackSize(itemId);
  let remaining = count;

  if (maxStack > 1) {
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      const s = slots[i];
      if (s.itemId === itemId && s.count < maxStack) {
        const space = maxStack - s.count;
        const add = Math.min(space, remaining);
        s.count += add;
        remaining -= add;
      }
    }
  }

  for (let i = 0; i < slots.length && remaining > 0; i++) {
    const s = slots[i];
    if (isSlotEmpty(s)) {
      const add = Math.min(maxStack, remaining);
      slots[i] = createSlot(itemId, add, durability);
      remaining -= add;
    }
  }

  return remaining;
}

/**
 * Consumes 1 durability from a tool/armor slot. Returns true if the item broke.
 */
export function damageSlotDurability(slot: InventorySlot, amount = 1): boolean {
  if (isSlotEmpty(slot) || slot.maxDurability === undefined) return false;
  slot.durability = (slot.durability ?? slot.maxDurability) - amount;
  if (slot.durability <= 0) {
    slot.itemId = 0;
    slot.count = 0;
    delete slot.durability;
    delete slot.maxDurability;
    return true;
  }
  return false;
}

export function calculateArmorPoints(armor: InventorySlot[]): number {
  let total = 0;
  for (let i = 0; i < armor.length; i++) {
    const s = armor[i];
    if (isSlotEmpty(s)) continue;
    const def = getItemDef(s.itemId);
    if (def?.armorPoints) total += def.armorPoints;
  }
  return Math.min(20, total);
}

/**
 * Computes reduced damage after armor (up to 72% reduction at 20 armor points)
 * and wears down equipped armor durability slightly.
 */
export function applyArmorDamageReduction(rawDamage: number, armor: InventorySlot[]): number {
  const pts = calculateArmorPoints(armor);
  if (pts <= 0) return rawDamage;
  for (let i = 0; i < armor.length; i++) {
    if (!isSlotEmpty(armor[i])) {
      damageSlotDurability(armor[i], 1);
    }
  }
  const reduction = Math.min(0.72, pts * 0.036);
  return Math.max(0.5, rawDamage * (1 - reduction));
}

export function canPlaceInArmorSlot(itemId: number, armorIndex: number): boolean {
  if (itemId === 0) return true;
  const def = getItemDef(itemId);
  if (!def || !def.armorSlot) return false;
  return def.armorSlot === ARMOR_SLOT_ORDER[armorIndex];
}

/**
 * Handles standard left-click and right-click slot interaction with a held cursor stack.
 */
export function interactSlotWithCursor(
  slot: InventorySlot,
  cursor: InventorySlot,
  button: 'left' | 'right',
  allowedFilter?: (itemId: number) => boolean,
): { slot: InventorySlot; cursor: InventorySlot } {
  const s = cloneSlot(slot);
  const c = cloneSlot(cursor);

  if (button === 'left') {
    if (isSlotEmpty(c)) {
      // Pick up entire stack
      return { slot: emptySlot(), cursor: s };
    }
    if (allowedFilter && !allowedFilter(c.itemId)) {
      return { slot: s, cursor: c };
    }
    if (isSlotEmpty(s)) {
      // Place entire stack
      return { slot: c, cursor: emptySlot() };
    }
    if (s.itemId === c.itemId && getMaxStackSize(s.itemId) > 1) {
      const maxStack = getMaxStackSize(s.itemId);
      const space = maxStack - s.count;
      const move = Math.min(space, c.count);
      s.count += move;
      c.count -= move;
      return { slot: s, cursor: c.count > 0 ? c : emptySlot() };
    }
    // Swap
    return { slot: c, cursor: s };
  }

  // Right click: split stack or place single item
  if (isSlotEmpty(c)) {
    if (isSlotEmpty(s)) return { slot: s, cursor: c };
    const take = Math.ceil(s.count / 2);
    const remain = s.count - take;
    const picked = createSlot(s.itemId, take, s.durability);
    const left = remain > 0 ? createSlot(s.itemId, remain, s.durability) : emptySlot();
    return { slot: left, cursor: picked };
  } else {
    if (allowedFilter && !allowedFilter(c.itemId)) {
      return { slot: s, cursor: c };
    }
    const maxStack = getMaxStackSize(c.itemId);
    if (isSlotEmpty(s)) {
      const placed = createSlot(c.itemId, 1, c.durability);
      c.count -= 1;
      return { slot: placed, cursor: c.count > 0 ? c : emptySlot() };
    }
    if (s.itemId === c.itemId && s.count < maxStack) {
      s.count += 1;
      c.count -= 1;
      return { slot: s, cursor: c.count > 0 ? c : emptySlot() };
    }
    return { slot: s, cursor: c };
  }
}

/**
 * Shift-click quick move between hotbar (0..8) and main inventory (9..35)
 * or between an external container (chest) and player inventory.
 */
export function quickMoveSlot(
  sourceSlots: InventorySlot[],
  sourceIdx: number,
  targetSlots: InventorySlot[],
  targetStart = 0,
  targetEnd = targetSlots.length,
): void {
  const src = sourceSlots[sourceIdx];
  if (isSlotEmpty(src)) return;
  const maxStack = getMaxStackSize(src.itemId);

  if (maxStack > 1) {
    for (let i = targetStart; i < targetEnd && src.count > 0; i++) {
      const t = targetSlots[i];
      if (t.itemId === src.itemId && t.count < maxStack) {
        const move = Math.min(maxStack - t.count, src.count);
        t.count += move;
        src.count -= move;
      }
    }
  }
  for (let i = targetStart; i < targetEnd && src.count > 0; i++) {
    const t = targetSlots[i];
    if (isSlotEmpty(t)) {
      targetSlots[i] = cloneSlot(src);
      src.count = 0;
      break;
    }
  }
  if (src.count <= 0) {
    sourceSlots[sourceIdx] = emptySlot();
  }
}
