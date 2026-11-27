import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActiveModal, ChestState, FurnaceState, GameMode, InventorySlot } from '../types/game';
import {
  getAllCreativeItems,
  getBlockDef,
  getFuelTime,
  getItemDef,
  getItemName,
  getMaxStackSize,
  isBlockId,
} from '../world/blocks';
import {
  buildGridFromRecipe,
  consumeCraftingIngredients,
  CRAFTING_RECIPES,
  CraftingRecipe,
  getCraftableRecipeIds,
  matchCraftingRecipe,
  recipeFitsGrid,
} from '../systems/crafting';
import {
  addItemToInventory,
  ARMOR_SLOT_ORDER,
  canPlaceInArmorSlot,
  cloneSlot,
  createEmptySlots,
  createSlot,
  emptySlot,
  interactSlotWithCursor,
  isSlotEmpty,
  quickMoveSlot,
} from '../systems/inventory';

interface InventoryModalProps {
  modal: ActiveModal;
  mode: GameMode;
  inventory: InventorySlot[];
  armor: InventorySlot[];
  furnace: FurnaceState | null;
  chest: ChestState | null;
  getIconUrl: (itemId: number) => string;
  onUpdatePlayerInventory: (nextInv: InventorySlot[], nextArmor: InventorySlot[]) => void;
  onBlockEntityMutated: () => void;
  onClose: () => void;
}

type SlotTarget =
  | { container: 'player'; index: number }
  | { container: 'craft'; index: number }
  | { container: 'chest'; index: number }
  | { container: 'armor'; index: number }
  | { container: 'furnace'; field: 'input' | 'fuel' | 'output' };

type RecipeCategory = 'all' | 'craftable' | 'tools' | 'building' | 'combat' | 'food';

function getRecipeCategory(recipe: CraftingRecipe): Exclude<RecipeCategory, 'all' | 'craftable'> {
  const item = getItemDef(recipe.resultId);
  if (item) {
    if (item.foodRestore) return 'food';
    if (item.category === 'combat' || item.category === 'armor' || item.armorSlot) return 'combat';
    if (item.category === 'tools' || item.toolCategory) return 'tools';
  }
  return 'building';
}

function getTooltipDetails(slot: InventorySlot): { title: string; lines: string[] } | null {
  if (isSlotEmpty(slot)) return null;
  const title = getItemName(slot.itemId);
  const lines: string[] = [];
  const item = getItemDef(slot.itemId);
  if (item) {
    if (item.attackDamage) lines.push(`Attack Damage: ${item.attackDamage}`);
    if (item.miningSpeed && item.toolCategory) {
      lines.push(`${item.toolCategory[0].toUpperCase()}${item.toolCategory.slice(1)} Speed: ${item.miningSpeed}x`);
    }
    if (item.armorPoints) lines.push(`Armor: +${item.armorPoints}`);
    if (item.foodRestore) {
      lines.push(`Restores ${item.foodRestore} Hunger`);
    }
    if (slot.maxDurability) {
      lines.push(`Durability: ${slot.durability ?? slot.maxDurability} / ${slot.maxDurability}`);
    }
  } else if (isBlockId(slot.itemId)) {
    const def = getBlockDef(slot.itemId);
    if (def.lightLevel > 0) lines.push(`Light Level: ${def.lightLevel}`);
    if (def.hardness > 0) lines.push(`Hardness: ${def.hardness}`);
  }
  const fuel = getFuelTime(slot.itemId);
  if (fuel > 0) lines.push(`Fuel Time: ${fuel}s`);
  return { title, lines };
}

const SlotButton: React.FC<{
  slot: InventorySlot;
  label: string;
  placeholder?: string;
  getIconUrl: (id: number) => string;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onLongPressSplit?: () => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
}> = ({
  slot,
  label,
  placeholder,
  getIconUrl,
  onClick,
  onDoubleClick,
  onContextMenu,
  onLongPressSplit,
  onMouseDown,
  onMouseEnter,
  onMouseLeave,
}) => {
  const longPressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const has = !isSlotEmpty(slot);
  const name = has ? getItemName(slot.itemId) : placeholder ?? 'Empty';
  const durRatio =
    has && slot.maxDurability
      ? Math.max(0, (slot.durability ?? slot.maxDurability) / slot.maxDurability)
      : null;

  const clearTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          e.preventDefault();
          return;
        }
        onClick(e);
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onMouseDown={onMouseDown}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onTouchStart={() => {
        if (!onLongPressSplit) return;
        longPressedRef.current = false;
        clearTimer();
        longPressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          onLongPressSplit();
        }, 420);
      }}
      onTouchEnd={clearTimer}
      onTouchCancel={clearTimer}
      onTouchMove={clearTimer}
      aria-label={`${label}: ${name}`}
      className="pixel-slot relative w-[35px] h-[35px] min-[420px]:w-11 min-[420px]:h-11 flex items-center justify-center cursor-pointer"
    >
      {has ? (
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
      ) : (
        placeholder && <span className="text-[8px] sm:text-[9px] uppercase text-stone-500">{placeholder}</span>
      )}
    </button>
  );
};

export const InventoryModal: React.FC<InventoryModalProps> = ({
  modal,
  mode,
  inventory,
  armor,
  furnace,
  chest,
  getIconUrl,
  onUpdatePlayerInventory,
  onBlockEntityMutated,
  onClose,
}) => {
  const gridSize: 2 | 3 = modal === 'crafting_table' ? 3 : 2;
  const [craftGrid, setCraftGrid] = useState<InventorySlot[]>(() => createEmptySlots(gridSize * gridSize));
  const [cursor, setCursor] = useState<InventorySlot>(() => emptySlot());
  const [search, setSearch] = useState('');
  const [showRecipes, setShowRecipes] = useState(modal === 'crafting_table');
  const [quickMoveMode, setQuickMoveMode] = useState(false);
  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeCat, setRecipeCat] = useState<RecipeCategory>('all');
  const [hoverInfo, setHoverInfo] = useState<{ slot: InventorySlot; x: number; y: number } | null>(null);
  const hoveredTargetRef = useRef<SlotTarget | null>(null);

  // Right-click drag distribute state
  const rightDragActiveRef = useRef(false);
  const rightDragVisitedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setCraftGrid((prev) => (prev.length === gridSize * gridSize ? prev : createEmptySlots(gridSize * gridSize)));
  }, [gridSize]);

  useEffect(() => {
    const onUp = () => {
      rightDragActiveRef.current = false;
      rightDragVisitedRef.current.clear();
    };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  // Number keys 1..9 swap hovered slot with hotbar slot
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key < '1' || e.key > '9') return;
      const hotbarIdx = Number(e.key) - 1;
      const hovered = hoveredTargetRef.current;
      if (!hovered) return;
      e.preventDefault();

      if (hovered.container === 'player') {
        if (hovered.index === hotbarIdx) return;
        const nextInv = inventory.map(cloneSlot);
        const tmp = nextInv[hovered.index];
        nextInv[hovered.index] = nextInv[hotbarIdx];
        nextInv[hotbarIdx] = tmp;
        onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
      } else if (hovered.container === 'craft') {
        const nextInv = inventory.map(cloneSlot);
        const nextGrid = craftGrid.map(cloneSlot);
        const tmp = nextGrid[hovered.index];
        nextGrid[hovered.index] = nextInv[hotbarIdx];
        nextInv[hotbarIdx] = tmp;
        setCraftGrid(nextGrid);
        onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
      } else if (hovered.container === 'chest' && chest) {
        const nextInv = inventory.map(cloneSlot);
        const tmp = chest.slots[hovered.index];
        chest.slots[hovered.index] = nextInv[hotbarIdx];
        nextInv[hotbarIdx] = tmp;
        onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
        onBlockEntityMutated();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inventory, armor, craftGrid, chest, onUpdatePlayerInventory, onBlockEntityMutated]);

  const craftMatch = useMemo(() => {
    if (modal !== 'inventory' && modal !== 'crafting_table') return null;
    if (craftGrid.length !== gridSize * gridSize) return null;
    return matchCraftingRecipe(craftGrid, gridSize);
  }, [craftGrid, gridSize, modal]);

  const effectivePool = useMemo(() => {
    const pool = inventory.map(cloneSlot);
    for (const s of craftGrid) {
      if (!isSlotEmpty(s)) addItemToInventory(pool, s.itemId, s.count, s.durability);
    }
    return pool;
  }, [inventory, craftGrid]);

  const craftableIds = useMemo(
    () => getCraftableRecipeIds(effectivePool, gridSize),
    [effectivePool, gridSize],
  );

  const visibleRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    return CRAFTING_RECIPES.filter((r) => {
      if (r.hiddenFromBook) return false;
      if (!recipeFitsGrid(r, gridSize)) return false;
      if (recipeCat === 'craftable' && !craftableIds.has(r.id)) return false;
      if (recipeCat !== 'all' && recipeCat !== 'craftable' && getRecipeCategory(r) !== recipeCat) return false;
      if (q && !getItemName(r.resultId).toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      const ca = craftableIds.has(a.id) ? 0 : 1;
      const cb = craftableIds.has(b.id) ? 0 : 1;
      return ca - cb;
    });
  }, [gridSize, recipeCat, recipeSearch, craftableIds]);

  const creativeItems = useMemo(() => {
    const all = getAllCreativeItems();
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((id) => getItemName(id).toLowerCase().includes(q));
  }, [search]);

  const handleClose = () => {
    const nextInv = inventory.map(cloneSlot);
    let dirty = false;
    if (!isSlotEmpty(cursor)) {
      addItemToInventory(nextInv, cursor.itemId, cursor.count, cursor.durability);
      dirty = true;
    }
    for (const s of craftGrid) {
      if (!isSlotEmpty(s)) {
        addItemToInventory(nextInv, s.itemId, s.count, s.durability);
        dirty = true;
      }
    }
    if (dirty) {
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
    }
    setCursor(emptySlot());
    setCraftGrid(createEmptySlots(gridSize * gridSize));
    onClose();
  };

  const handleRecipeClick = (recipe: CraftingRecipe) => {
    const combinedInv = inventory.map(cloneSlot);
    for (const s of craftGrid) {
      if (!isSlotEmpty(s)) {
        addItemToInventory(combinedInv, s.itemId, s.count, s.durability);
      }
    }
    const built = buildGridFromRecipe(recipe, combinedInv, gridSize);
    if (!built) return;
    setCraftGrid(built.nextGrid);
    onUpdatePlayerInventory(built.nextInventory, armor.map(cloneSlot));
  };

  const handleDoubleClickGather = () => {
    if (isSlotEmpty(cursor)) return;
    const maxStack = getMaxStackSize(cursor.itemId);
    if (maxStack <= 1 || cursor.count >= maxStack) return;

    const nextInv = inventory.map(cloneSlot);
    let count = cursor.count;
    for (let i = 0; i < nextInv.length && count < maxStack; i++) {
      const s = nextInv[i];
      if (!isSlotEmpty(s) && s.itemId === cursor.itemId) {
        const take = Math.min(s.count, maxStack - count);
        count += take;
        s.count -= take;
        if (s.count <= 0) nextInv[i] = emptySlot();
      }
    }
    if (modal === 'chest' && chest) {
      for (let i = 0; i < chest.slots.length && count < maxStack; i++) {
        const s = chest.slots[i];
        if (!isSlotEmpty(s) && s.itemId === cursor.itemId) {
          const take = Math.min(s.count, maxStack - count);
          count += take;
          s.count -= take;
          if (s.count <= 0) chest.slots[i] = emptySlot();
        }
      }
      onBlockEntityMutated();
    }
    if (count !== cursor.count) {
      setCursor({ ...cursor, count });
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
    }
  };

  const tryRightDragPlace = (key: string, target: SlotTarget) => {
    if (!rightDragActiveRef.current || isSlotEmpty(cursor)) return;
    if (rightDragVisitedRef.current.has(key)) return;
    const maxStack = getMaxStackSize(cursor.itemId);

    if (target.container === 'player') {
      const nextInv = inventory.map(cloneSlot);
      const slot = nextInv[target.index];
      if (!isSlotEmpty(slot) && (slot.itemId !== cursor.itemId || slot.count >= maxStack)) return;
      rightDragVisitedRef.current.add(key);
      nextInv[target.index] = isSlotEmpty(slot)
        ? createSlot(cursor.itemId, 1, cursor.durability)
        : { ...slot, count: slot.count + 1 };
      setCursor(cursor.count > 1 ? { ...cursor, count: cursor.count - 1 } : emptySlot());
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
    } else if (target.container === 'craft') {
      const nextGrid = craftGrid.map(cloneSlot);
      const slot = nextGrid[target.index];
      if (!isSlotEmpty(slot) && (slot.itemId !== cursor.itemId || slot.count >= maxStack)) return;
      rightDragVisitedRef.current.add(key);
      nextGrid[target.index] = isSlotEmpty(slot)
        ? createSlot(cursor.itemId, 1, cursor.durability)
        : { ...slot, count: slot.count + 1 };
      setCraftGrid(nextGrid);
      setCursor(cursor.count > 1 ? { ...cursor, count: cursor.count - 1 } : emptySlot());
    } else if (target.container === 'chest' && chest) {
      const slot = chest.slots[target.index];
      if (!isSlotEmpty(slot) && (slot.itemId !== cursor.itemId || slot.count >= maxStack)) return;
      rightDragVisitedRef.current.add(key);
      chest.slots[target.index] = isSlotEmpty(slot)
        ? createSlot(cursor.itemId, 1, cursor.durability)
        : { ...slot, count: slot.count + 1 };
      setCursor(cursor.count > 1 ? { ...cursor, count: cursor.count - 1 } : emptySlot());
      onBlockEntityMutated();
    }
  };

  const handleSlotMouseDown = (key: string, target: SlotTarget, e: React.MouseEvent) => {
    if (e.button === 2 && !isSlotEmpty(cursor)) {
      rightDragActiveRef.current = true;
      rightDragVisitedRef.current.clear();
      rightDragVisitedRef.current.add(key);
    }
  };

  const handleSlotMouseEnter = (key: string, target: SlotTarget, slot: InventorySlot, e: React.MouseEvent) => {
    hoveredTargetRef.current = target;
    if (!isSlotEmpty(slot)) {
      setHoverInfo({ slot, x: e.clientX, y: e.clientY });
    } else {
      setHoverInfo(null);
    }
    tryRightDragPlace(key, target);
  };

  const handleSlotMouseLeave = () => {
    hoveredTargetRef.current = null;
    setHoverInfo(null);
  };

  const interactPlayerSlot = (idx: number, button: 'left' | 'right', shift: boolean) => {
    const nextInv = inventory.map(cloneSlot);
    const nextArmor = armor.map(cloneSlot);

    if ((shift || quickMoveMode) && button === 'left') {
      if (modal === 'chest' && chest) {
        quickMoveSlot(nextInv, idx, chest.slots, 0, chest.slots.length);
        onBlockEntityMutated();
      } else if (idx < 9) {
        quickMoveSlot(nextInv, idx, nextInv, 9, 36);
      } else {
        quickMoveSlot(nextInv, idx, nextInv, 0, 9);
      }
      onUpdatePlayerInventory(nextInv, nextArmor);
      return;
    }

    const res = interactSlotWithCursor(nextInv[idx], cursor, button);
    nextInv[idx] = res.slot;
    setCursor(res.cursor);
    onUpdatePlayerInventory(nextInv, nextArmor);
  };

  const interactArmorSlot = (idx: number, button: 'left' | 'right') => {
    const nextArmor = armor.map(cloneSlot);
    const res = interactSlotWithCursor(nextArmor[idx], cursor, button, (id) =>
      canPlaceInArmorSlot(id, idx),
    );
    nextArmor[idx] = res.slot;
    setCursor(res.cursor);
    onUpdatePlayerInventory(inventory.map(cloneSlot), nextArmor);
  };

  const interactCraftSlot = (idx: number, button: 'left' | 'right') => {
    const next = craftGrid.map(cloneSlot);
    const res = interactSlotWithCursor(next[idx], cursor, button);
    next[idx] = res.slot;
    setCraftGrid(next);
    setCursor(res.cursor);
  };

  const handleCraftOutputClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!craftMatch) return;
    const out = craftMatch.result;

    if (e.shiftKey || quickMoveMode) {
      let grid = craftGrid.map(cloneSlot);
      const nextInv = inventory.map(cloneSlot);
      let crafted = 0;
      while (crafted < 16) {
        const m = matchCraftingRecipe(grid, gridSize);
        if (!m || m.recipe.id !== craftMatch.recipe.id) break;
        const leftover = addItemToInventory(nextInv, m.result.itemId, m.result.count, m.result.durability);
        if (leftover > 0) break;
        grid = consumeCraftingIngredients(grid);
        crafted++;
      }
      setCraftGrid(grid);
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
      return;
    }

    if (isSlotEmpty(cursor)) {
      setCursor(cloneSlot(out));
      setCraftGrid(consumeCraftingIngredients(craftGrid));
    } else if (
      cursor.itemId === out.itemId &&
      cursor.count + out.count <= getMaxStackSize(out.itemId)
    ) {
      setCursor({ ...cursor, count: cursor.count + out.count });
      setCraftGrid(consumeCraftingIngredients(craftGrid));
    }
  };

  const interactFurnaceSlot = (field: 'input' | 'fuel' | 'output', button: 'left' | 'right', shift: boolean) => {
    if (!furnace) return;
    if (field === 'output') {
      if (isSlotEmpty(furnace.output)) return;
      if (shift || quickMoveMode) {
        const nextInv = inventory.map(cloneSlot);
        const leftover = addItemToInventory(nextInv, furnace.output.itemId, furnace.output.count);
        furnace.output = leftover > 0 ? { ...furnace.output, count: leftover } : emptySlot();
        onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
        onBlockEntityMutated();
        return;
      }
      if (isSlotEmpty(cursor)) {
        setCursor(cloneSlot(furnace.output));
        furnace.output = emptySlot();
        onBlockEntityMutated();
      } else if (
        cursor.itemId === furnace.output.itemId &&
        cursor.count + furnace.output.count <= getMaxStackSize(cursor.itemId)
      ) {
        setCursor({ ...cursor, count: cursor.count + furnace.output.count });
        furnace.output = emptySlot();
        onBlockEntityMutated();
      }
      return;
    }

    const res = interactSlotWithCursor(furnace[field], cursor, button);
    furnace[field] = res.slot;
    setCursor(res.cursor);
    onBlockEntityMutated();
  };

  const interactChestSlot = (idx: number, button: 'left' | 'right', shift: boolean) => {
    if (!chest) return;
    if ((shift || quickMoveMode) && button === 'left') {
      const nextInv = inventory.map(cloneSlot);
      quickMoveSlot(chest.slots, idx, nextInv, 0, 36);
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
      onBlockEntityMutated();
      return;
    }
    const res = interactSlotWithCursor(chest.slots[idx], cursor, button);
    chest.slots[idx] = res.slot;
    setCursor(res.cursor);
    onBlockEntityMutated();
  };

  const handleCreativePick = (itemId: number, e: React.MouseEvent) => {
    e.preventDefault();
    const amt = e.shiftKey || quickMoveMode ? getMaxStackSize(itemId) : Math.min(64, getMaxStackSize(itemId));
    if (e.shiftKey || quickMoveMode) {
      const nextInv = inventory.map(cloneSlot);
      addItemToInventory(nextInv, itemId, amt);
      onUpdatePlayerInventory(nextInv, armor.map(cloneSlot));
    } else {
      setCursor(createSlot(itemId, amt));
    }
  };

  const title =
    modal === 'crafting_table'
      ? 'Crafting Table'
      : modal === 'furnace'
        ? 'Furnace'
        : modal === 'chest'
          ? 'Chest'
          : modal === 'creative'
            ? 'Creative Catalog'
            : 'Inventory';

  const burnRatio = furnace && furnace.maxBurnTime > 0 ? Math.min(1, furnace.burnTime / furnace.maxBurnTime) : 0;
  const cookRatio = furnace && furnace.maxCookTime > 0 ? Math.min(1, furnace.cookTime / furnace.maxCookTime) : 0;
  const tooltip = hoverInfo ? getTooltipDetails(hoverInfo.slot) : null;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-1.5 sm:p-3"
      onMouseMove={(e) => {
        if (hoverInfo) setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
      }}
    >
      <div className="flex flex-col lg:flex-row items-stretch justify-center gap-2 sm:gap-3 w-full max-w-[98vw] max-h-[94dvh]">
        {/* Interactive Recipe Book Side Panel */}
        {showRecipes && (modal === 'inventory' || modal === 'crafting_table') && (
          <div className="pixel-panel w-full lg:w-76 p-2.5 sm:p-3.5 text-stone-100 flex flex-col max-h-[34dvh] lg:max-h-[88dvh]">
            <div className="flex items-center justify-between mb-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                Recipe Book ({craftableIds.size} Ready)
              </h3>
              <span className="text-[10px] text-stone-400">Tap to fill</span>
            </div>

            <input
              type="text"
              value={recipeSearch}
              onChange={(e) => setRecipeSearch(e.target.value)}
              placeholder="Search recipes..."
              aria-label="Search recipes"
              className="w-full px-2.5 py-1 mb-1.5 bg-[#14171d] border border-[#3a4252] text-xs text-stone-100 focus:outline-none focus:border-emerald-400"
            />

            <div className="flex flex-wrap gap-1 mb-1.5">
              {(
                [
                  ['all', 'All'],
                  ['craftable', 'Ready'],
                  ['tools', 'Tools'],
                  ['building', 'Build'],
                  ['combat', 'Gear'],
                  ['food', 'Food'],
                ] as Array<[RecipeCategory, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRecipeCat(id)}
                  className={`px-2 py-1 text-[10px] font-bold uppercase border cursor-pointer ${
                    recipeCat === id
                      ? 'bg-emerald-700/80 border-emerald-400 text-white'
                      : 'bg-[#171b24] border-stone-600 text-stone-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto space-y-1 pr-1 min-h-[88px]">
              {visibleRecipes.length === 0 ? (
                <div className="text-xs text-stone-400 text-center py-4">
                  No matching recipes for {gridSize}×{gridSize} grid.
                </div>
              ) : (
                visibleRecipes.map((r) => {
                  const canCraft = craftableIds.has(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleRecipeClick(r)}
                      disabled={!canCraft}
                      className={`w-full min-h-[40px] flex items-center gap-2 p-1.5 text-left border transition-colors ${
                        canCraft
                          ? 'bg-[#192b21] border-emerald-500/70 hover:bg-[#213a2c] cursor-pointer'
                          : 'bg-[#161922] border-stone-700/60 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <img src={getIconUrl(r.resultId)} alt="" className="w-6 h-6 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-bold text-stone-100 truncate">
                          {getItemName(r.resultId)} {r.resultCount > 1 ? `×${r.resultCount}` : ''}
                        </div>
                        <div className="text-[10px] text-stone-400 truncate">
                          {r.kind === 'shaped' ? r.pattern.join(' / ') : 'Shapeless'}
                        </div>
                      </div>
                      {canCraft && (
                        <span className="text-[9px] uppercase font-bold text-emerald-300 shrink-0">Fill</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Main Inventory / Station Panel */}
        <div className="pixel-panel w-fit max-w-full mx-auto lg:mx-0 p-2.5 sm:p-4 text-stone-100 max-h-[92dvh] overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2.5">
            <h2 className="text-sm sm:text-lg font-bold uppercase tracking-wider text-amber-300">
              {title}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setQuickMoveMode((v) => !v)}
                aria-pressed={quickMoveMode}
                className={`pixel-btn min-h-[34px] px-2 py-1 text-[10px] sm:text-xs font-bold uppercase cursor-pointer ${
                  quickMoveMode ? 'bg-[#355a3c] text-emerald-200 border-emerald-400' : 'text-stone-300'
                }`}
              >
                Quick Move: {quickMoveMode ? 'ON' : 'OFF'}
              </button>
              {(modal === 'inventory' || modal === 'crafting_table') && (
                <button
                  type="button"
                  onClick={() => setShowRecipes((v) => !v)}
                  className={`pixel-btn min-h-[34px] px-2 py-1 text-[10px] sm:text-xs font-bold uppercase cursor-pointer ${
                    showRecipes ? 'bg-[#2a4a35] text-emerald-200 border-emerald-500/70' : 'text-stone-200'
                  }`}
                >
                  {showRecipes ? 'Hide Book' : `Recipes (${craftableIds.size})`}
                </button>
              )}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close Inventory"
                className="pixel-btn min-h-[34px] px-2.5 py-1 text-[10px] sm:text-xs font-bold uppercase text-stone-200 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {/* Held Cursor Indicator */}
          {!isSlotEmpty(cursor) && (
            <div className="mb-2.5 px-2 py-1 bg-[#14171f] border border-amber-400/70 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <img src={getIconUrl(cursor.itemId)} alt="" className="w-5 h-5 shrink-0" />
                <span className="font-bold text-amber-200 truncate">
                  Holding: {getItemName(cursor.itemId)} × {cursor.count}
                </span>
              </div>
              <span className="text-[10px] text-stone-400 hidden sm:inline shrink-0">
                Long-press / Right-click splits
              </span>
            </div>
          )}

          {/* Top Modal-Specific Section */}
          {modal === 'creative' && (
            <div className="mb-3 space-y-2">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search blocks, tools, armor, food..."
                aria-label="Search creative catalog"
                className="w-full px-2.5 py-1.5 bg-[#14171d] border-2 border-[#3a4252] text-xs sm:text-sm text-stone-100 focus:outline-none focus:border-amber-400"
              />
              <div className="grid grid-cols-9 gap-[2px] sm:gap-1 max-h-40 overflow-y-auto p-1 bg-[#12151c] border border-stone-700 w-fit mx-auto">
                {creativeItems.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={(e) => handleCreativePick(id, e)}
                    onMouseEnter={(e) => setHoverInfo({ slot: createSlot(id, 1), x: e.clientX, y: e.clientY })}
                    onMouseLeave={() => setHoverInfo(null)}
                    aria-label={`Get ${getItemName(id)}`}
                    className="pixel-slot w-[35px] h-[35px] min-[420px]:w-11 min-[420px]:h-11 flex items-center justify-center cursor-pointer"
                  >
                    <img
                      src={getIconUrl(id)}
                      alt=""
                      className="w-6 h-6 min-[420px]:w-8 min-[420px]:h-8 pointer-events-none"
                      draggable={false}
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {(modal === 'inventory' || modal === 'crafting_table') && (
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3 p-2.5 bg-[#151820] border border-stone-700">
              {modal === 'inventory' && (
                <div className="flex flex-col gap-1">
                  <div className="text-[10px] uppercase tracking-wider text-stone-400">Armor</div>
                  <div className="flex gap-1">
                    {ARMOR_SLOT_ORDER.map((slotName, idx) => (
                      <SlotButton
                        key={slotName}
                        slot={armor[idx]}
                        label={`Armor ${slotName}`}
                        placeholder={slotName.slice(0, 4)}
                        getIconUrl={getIconUrl}
                        onClick={(e) => {
                          e.preventDefault();
                          interactArmorSlot(idx, 'left');
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          interactArmorSlot(idx, 'right');
                        }}
                        onLongPressSplit={() => interactArmorSlot(idx, 'right')}
                        onMouseEnter={(e) =>
                          handleSlotMouseEnter(`armor:${idx}`, { container: 'armor', index: idx }, armor[idx], e)
                        }
                        onMouseLeave={handleSlotMouseLeave}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 mx-auto">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-stone-400 mb-1">
                    Crafting ({gridSize}×{gridSize})
                  </div>
                  <div
                    className="grid gap-1"
                    style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                  >
                    {craftGrid.slice(0, gridSize * gridSize).map((s, idx) => (
                      <SlotButton
                        key={idx}
                        slot={s}
                        label={`Craft slot ${idx + 1}`}
                        getIconUrl={getIconUrl}
                        onClick={(e) => {
                          e.preventDefault();
                          interactCraftSlot(idx, 'left');
                        }}
                        onDoubleClick={handleDoubleClickGather}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          interactCraftSlot(idx, 'right');
                        }}
                        onLongPressSplit={() => interactCraftSlot(idx, 'right')}
                        onMouseDown={(e) => handleSlotMouseDown(`craft:${idx}`, { container: 'craft', index: idx }, e)}
                        onMouseEnter={(e) =>
                          handleSlotMouseEnter(`craft:${idx}`, { container: 'craft', index: idx }, s, e)
                        }
                        onMouseLeave={handleSlotMouseLeave}
                      />
                    ))}
                  </div>
                </div>

                <div className="text-lg font-bold text-stone-400">→</div>

                <div>
                  <div className="text-[10px] uppercase tracking-wider text-stone-400 mb-1">Output</div>
                  <SlotButton
                    slot={craftMatch ? craftMatch.result : emptySlot()}
                    label="Craft output"
                    getIconUrl={getIconUrl}
                    onClick={handleCraftOutputClick}
                    onContextMenu={handleCraftOutputClick}
                    onMouseEnter={(e) => {
                      if (craftMatch) setHoverInfo({ slot: craftMatch.result, x: e.clientX, y: e.clientY });
                    }}
                    onMouseLeave={handleSlotMouseLeave}
                  />
                </div>
              </div>
            </div>
          )}

          {modal === 'furnace' && furnace && (
            <div className="mb-3 p-3 bg-[#151820] border border-stone-700 flex items-center justify-center gap-5">
              <div className="flex flex-col items-center gap-1.5">
                <div className="text-[10px] uppercase text-stone-400">Smelt (10s)</div>
                <SlotButton
                  slot={furnace.input}
                  label="Furnace input"
                  placeholder="Ore"
                  getIconUrl={getIconUrl}
                  onClick={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('input', 'left', e.shiftKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('input', 'right', false);
                  }}
                  onLongPressSplit={() => interactFurnaceSlot('input', 'right', false)}
                  onMouseEnter={(e) =>
                    handleSlotMouseEnter('furnace:input', { container: 'furnace', field: 'input' }, furnace.input, e)
                  }
                  onMouseLeave={handleSlotMouseLeave}
                />
                <div className="w-10 h-2 bg-stone-800 border border-stone-600">
                  <div className="h-full bg-orange-500" style={{ width: `${Math.round(burnRatio * 100)}%` }} />
                </div>
                <SlotButton
                  slot={furnace.fuel}
                  label="Furnace fuel"
                  placeholder="Fuel"
                  getIconUrl={getIconUrl}
                  onClick={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('fuel', 'left', e.shiftKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('fuel', 'right', false);
                  }}
                  onLongPressSplit={() => interactFurnaceSlot('fuel', 'right', false)}
                  onMouseEnter={(e) =>
                    handleSlotMouseEnter('furnace:fuel', { container: 'furnace', field: 'fuel' }, furnace.fuel, e)
                  }
                  onMouseLeave={handleSlotMouseLeave}
                />
              </div>

              <div className="flex flex-col items-center gap-1">
                <div className="w-16 sm:w-20 h-3 bg-stone-800 border border-stone-600">
                  <div className="h-full bg-amber-400" style={{ width: `${Math.round(cookRatio * 100)}%` }} />
                </div>
                <span className="text-[10px] uppercase text-stone-400">
                  {furnace.burnTime > 0 ? 'Smelting...' : 'Add Fuel'}
                </span>
              </div>

              <div className="flex flex-col items-center gap-1">
                <div className="text-[10px] uppercase text-stone-400">Output</div>
                <SlotButton
                  slot={furnace.output}
                  label="Furnace output"
                  getIconUrl={getIconUrl}
                  onClick={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('output', 'left', e.shiftKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    interactFurnaceSlot('output', 'right', false);
                  }}
                  onMouseEnter={(e) =>
                    handleSlotMouseEnter('furnace:output', { container: 'furnace', field: 'output' }, furnace.output, e)
                  }
                  onMouseLeave={handleSlotMouseLeave}
                />
              </div>
            </div>
          )}

          {modal === 'chest' && chest && (
            <div className="mb-3 p-2 bg-[#151820] border border-stone-700 w-fit mx-auto">
              <div className="text-[10px] uppercase tracking-wider text-stone-400 mb-1">Chest Storage (27)</div>
              <div className="grid grid-cols-9 gap-[2px] sm:gap-1">
                {chest.slots.map((s, idx) => (
                  <SlotButton
                    key={idx}
                    slot={s}
                    label={`Chest slot ${idx + 1}`}
                    getIconUrl={getIconUrl}
                    onClick={(e) => {
                      e.preventDefault();
                      interactChestSlot(idx, 'left', e.shiftKey);
                    }}
                    onDoubleClick={handleDoubleClickGather}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      interactChestSlot(idx, 'right', false);
                    }}
                    onLongPressSplit={() => interactChestSlot(idx, 'right', false)}
                    onMouseDown={(e) => handleSlotMouseDown(`chest:${idx}`, { container: 'chest', index: idx }, e)}
                    onMouseEnter={(e) =>
                      handleSlotMouseEnter(`chest:${idx}`, { container: 'chest', index: idx }, s, e)
                    }
                    onMouseLeave={handleSlotMouseLeave}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Player Main Inventory (27 slots: indices 9..35) */}
          <div className="space-y-1.5 w-fit mx-auto">
            <div className="text-[10px] uppercase tracking-wider text-stone-400">
              Backpack · Long-press / Right-click Splits Stack
            </div>
            <div className="grid grid-cols-9 gap-[2px] sm:gap-1 w-fit">
              {inventory.slice(9, 36).map((s, i) => {
                const idx = i + 9;
                return (
                  <SlotButton
                    key={idx}
                    slot={s}
                    label={`Inventory slot ${i + 1}`}
                    getIconUrl={getIconUrl}
                    onClick={(e) => {
                      e.preventDefault();
                      interactPlayerSlot(idx, 'left', e.shiftKey);
                    }}
                    onDoubleClick={handleDoubleClickGather}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      interactPlayerSlot(idx, 'right', false);
                    }}
                    onLongPressSplit={() => interactPlayerSlot(idx, 'right', false)}
                    onMouseDown={(e) => handleSlotMouseDown(`player:${idx}`, { container: 'player', index: idx }, e)}
                    onMouseEnter={(e) =>
                      handleSlotMouseEnter(`player:${idx}`, { container: 'player', index: idx }, s, e)
                    }
                    onMouseLeave={handleSlotMouseLeave}
                  />
                );
              })}
            </div>

            {/* Hotbar (9 slots: indices 0..8) */}
            <div className="pt-1.5 border-t border-stone-700/80">
              <div className="text-[10px] uppercase tracking-wider text-stone-400 mb-1">
                Hotbar {mode === 'creative' ? '(Creative)' : ''}
              </div>
              <div className="grid grid-cols-9 gap-[2px] sm:gap-1 w-fit">
                {inventory.slice(0, 9).map((s, idx) => (
                  <SlotButton
                    key={idx}
                    slot={s}
                    label={`Hotbar slot ${idx + 1}`}
                    getIconUrl={getIconUrl}
                    onClick={(e) => {
                      e.preventDefault();
                      interactPlayerSlot(idx, 'left', e.shiftKey);
                    }}
                    onDoubleClick={handleDoubleClickGather}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      interactPlayerSlot(idx, 'right', false);
                    }}
                    onLongPressSplit={() => interactPlayerSlot(idx, 'right', false)}
                    onMouseDown={(e) => handleSlotMouseDown(`player:${idx}`, { container: 'player', index: idx }, e)}
                    onMouseEnter={(e) =>
                      handleSlotMouseEnter(`player:${idx}`, { container: 'player', index: idx }, s, e)
                    }
                    onMouseLeave={handleSlotMouseLeave}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Rich Item Tooltip */}
      {tooltip && hoverInfo && (
        <div
          className="fixed z-50 pointer-events-none px-2.5 py-1.5 bg-[#0f1219]/96 border-2 border-amber-400/70 text-xs shadow-xl max-w-[220px]"
          style={{
            left: Math.min(window.innerWidth - 230, hoverInfo.x + 14),
            top: Math.max(8, hoverInfo.y - 12),
          }}
        >
          <div className="font-bold text-amber-200">{tooltip.title}</div>
          {tooltip.lines.map((line) => (
            <div key={line} className="text-[11px] text-stone-300 mt-0.5 tabular-nums">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
