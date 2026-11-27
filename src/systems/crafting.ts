import { FurnaceState, InventorySlot } from '../types/game';
import { BlockId, getFuelTime, getMaxDurability, getMaxStackSize, ItemId } from '../world/blocks';
import { createSlot, emptySlot, isSlotEmpty } from './inventory';

export type IngredientMatcher = number | number[]; // single id or tag list (e.g. any planks)

export const ANY_PLANKS: number[] = [
  BlockId.OAK_PLANKS,
  BlockId.BIRCH_PLANKS,
  BlockId.SPRUCE_PLANKS,
];

export const ANY_LOG: number[] = [
  BlockId.OAK_LOG,
  BlockId.BIRCH_LOG,
  BlockId.SPRUCE_LOG,
];

export const ANY_COAL: number[] = [
  ItemId.COAL,
  ItemId.CHARCOAL,
];

export const ANY_WOOL: number[] = [
  BlockId.WOOL_WHITE,
  BlockId.WOOL_RED,
  BlockId.WOOL_ORANGE,
  BlockId.WOOL_YELLOW,
  BlockId.WOOL_GREEN,
  BlockId.WOOL_CYAN,
  BlockId.WOOL_BLUE,
  BlockId.WOOL_PURPLE,
];

export type RecipeCategory = 'essentials' | 'tools' | 'combat' | 'building' | 'functional' | 'food' | 'decor';

export interface ShapedRecipe {
  kind: 'shaped';
  id: string;
  pattern: string[]; // 1..3 rows, each 1..3 chars, space = empty
  key: Record<string, IngredientMatcher>;
  resultId: number;
  resultCount: number;
  category?: RecipeCategory;
  hiddenFromBook?: boolean; // hide mirrored duplicates from Recipe Book UI
}

export interface ShapelessRecipe {
  kind: 'shapeless';
  id: string;
  ingredients: IngredientMatcher[];
  resultId: number;
  resultCount: number;
  category?: RecipeCategory;
  hiddenFromBook?: boolean;
}

export type CraftingRecipe = ShapedRecipe | ShapelessRecipe;

function matchesIngredient(itemId: number, matcher: IngredientMatcher): boolean {
  if (Array.isArray(matcher)) return matcher.includes(itemId);
  return itemId === matcher;
}

function toolSetRecipes(
  prefix: string,
  mat: IngredientMatcher,
  pickId: number,
  axeId: number,
  shovelId: number,
  swordId: number,
  hoeId: number,
): ShapedRecipe[] {
  return [
    {
      kind: 'shaped',
      id: `${prefix}_pickaxe`,
      pattern: ['MMM', ' S ', ' S '],
      key: { M: mat, S: ItemId.STICK },
      resultId: pickId,
      resultCount: 1,
      category: 'tools',
    },
    {
      kind: 'shaped',
      id: `${prefix}_axe`,
      pattern: ['MM', 'MS', ' S'],
      key: { M: mat, S: ItemId.STICK },
      resultId: axeId,
      resultCount: 1,
      category: 'tools',
    },
    {
      kind: 'shaped',
      id: `${prefix}_axe_mirror`,
      pattern: ['MM', 'SM', 'S '],
      key: { M: mat, S: ItemId.STICK },
      resultId: axeId,
      resultCount: 1,
      category: 'tools',
      hiddenFromBook: true,
    },
    {
      kind: 'shaped',
      id: `${prefix}_shovel`,
      pattern: ['M', 'S', 'S'],
      key: { M: mat, S: ItemId.STICK },
      resultId: shovelId,
      resultCount: 1,
      category: 'tools',
    },
    {
      kind: 'shaped',
      id: `${prefix}_hoe`,
      pattern: ['MM', ' S', ' S'],
      key: { M: mat, S: ItemId.STICK },
      resultId: hoeId,
      resultCount: 1,
      category: 'tools',
    },
    {
      kind: 'shaped',
      id: `${prefix}_hoe_mirror`,
      pattern: ['MM', 'S ', 'S '],
      key: { M: mat, S: ItemId.STICK },
      resultId: hoeId,
      resultCount: 1,
      category: 'tools',
      hiddenFromBook: true,
    },
    {
      kind: 'shaped',
      id: `${prefix}_sword`,
      pattern: ['M', 'M', 'S'],
      key: { M: mat, S: ItemId.STICK },
      resultId: swordId,
      resultCount: 1,
      category: 'combat',
    },
  ];
}

function armorSetRecipes(
  prefix: string,
  mat: IngredientMatcher,
  helmId: number,
  chestId: number,
  legsId: number,
  bootsId: number,
): ShapedRecipe[] {
  return [
    {
      kind: 'shaped',
      id: `${prefix}_helmet`,
      pattern: ['MMM', 'M M'],
      key: { M: mat },
      resultId: helmId,
      resultCount: 1,
      category: 'combat',
    },
    {
      kind: 'shaped',
      id: `${prefix}_chestplate`,
      pattern: ['M M', 'MMM', 'MMM'],
      key: { M: mat },
      resultId: chestId,
      resultCount: 1,
      category: 'combat',
    },
    {
      kind: 'shaped',
      id: `${prefix}_leggings`,
      pattern: ['MMM', 'M M', 'M M'],
      key: { M: mat },
      resultId: legsId,
      resultCount: 1,
      category: 'combat',
    },
    {
      kind: 'shaped',
      id: `${prefix}_boots`,
      pattern: ['M M', 'M M'],
      key: { M: mat },
      resultId: bootsId,
      resultCount: 1,
      category: 'combat',
    },
  ];
}

function stairRecipes(id: string, mat: IngredientMatcher, resultId: number): ShapedRecipe[] {
  return [
    {
      kind: 'shaped',
      id,
      pattern: ['M  ', 'MM ', 'MMM'],
      key: { M: mat },
      resultId,
      resultCount: 4,
      category: 'building',
    },
    {
      kind: 'shaped',
      id: `${id}_mirror`,
      pattern: ['  M', ' MM', 'MMM'],
      key: { M: mat },
      resultId,
      resultCount: 4,
      category: 'building',
      hiddenFromBook: true,
    },
  ];
}

function slabRecipe(id: string, mat: IngredientMatcher, resultId: number): ShapedRecipe {
  return {
    kind: 'shaped',
    id,
    pattern: ['MMM'],
    key: { M: mat },
    resultId,
    resultCount: 6,
    category: 'building',
  };
}

function storageBlockRecipes(prefix: string, ingotId: number, blockId: number): CraftingRecipe[] {
  return [
    {
      kind: 'shaped',
      id: `${prefix}_block`,
      pattern: ['MMM', 'MMM', 'MMM'],
      key: { M: ingotId },
      resultId: blockId,
      resultCount: 1,
      category: 'building',
    },
    {
      kind: 'shapeless',
      id: `${prefix}_from_block`,
      ingredients: [blockId],
      resultId: ingotId,
      resultCount: 9,
      category: 'essentials',
    },
  ];
}

// 125+ authentic crafting recipes covering full progression, building, farming, combat, armor, and decor
export const CRAFTING_RECIPES: CraftingRecipe[] = [
  // Planks from logs (shapeless)
  { kind: 'shapeless', id: 'oak_planks', ingredients: [BlockId.OAK_LOG], resultId: BlockId.OAK_PLANKS, resultCount: 4, category: 'essentials' },
  { kind: 'shapeless', id: 'birch_planks', ingredients: [BlockId.BIRCH_LOG], resultId: BlockId.BIRCH_PLANKS, resultCount: 4, category: 'essentials' },
  { kind: 'shapeless', id: 'spruce_planks', ingredients: [BlockId.SPRUCE_LOG], resultId: BlockId.SPRUCE_PLANKS, resultCount: 4, category: 'essentials' },

  // Essentials & Tools
  { kind: 'shaped', id: 'sticks', pattern: ['P', 'P'], key: { P: ANY_PLANKS }, resultId: ItemId.STICK, resultCount: 4, category: 'essentials' },
  { kind: 'shaped', id: 'crafting_table', pattern: ['PP', 'PP'], key: { P: ANY_PLANKS }, resultId: BlockId.CRAFTING_TABLE, resultCount: 1, category: 'essentials' },
  { kind: 'shaped', id: 'torch', pattern: ['C', 'S'], key: { C: ANY_COAL, S: ItemId.STICK }, resultId: BlockId.TORCH, resultCount: 4, category: 'essentials' },
  { kind: 'shaped', id: 'furnace', pattern: ['CCC', 'C C', 'CCC'], key: { C: BlockId.COBBLESTONE }, resultId: BlockId.FURNACE, resultCount: 1, category: 'functional' },
  { kind: 'shaped', id: 'chest', pattern: ['PPP', 'P P', 'PPP'], key: { P: ANY_PLANKS }, resultId: BlockId.CHEST, resultCount: 1, category: 'functional' },
  { kind: 'shaped', id: 'bucket', pattern: ['I I', ' I '], key: { I: ItemId.IRON_INGOT }, resultId: ItemId.BUCKET, resultCount: 1, category: 'tools' },
  { kind: 'shaped', id: 'shears', pattern: [' I', 'I '], key: { I: ItemId.IRON_INGOT }, resultId: ItemId.SHEARS, resultCount: 1, category: 'tools' },
  { kind: 'shaped', id: 'shears_mirror', pattern: ['I ', ' I'], key: { I: ItemId.IRON_INGOT }, resultId: ItemId.SHEARS, resultCount: 1, category: 'tools', hiddenFromBook: true },
  { kind: 'shapeless', id: 'flint_and_steel', ingredients: [ItemId.IRON_INGOT, ItemId.FLINT], resultId: ItemId.FLINT_AND_STEEL, resultCount: 1, category: 'tools' },
  { kind: 'shaped', id: 'bed', pattern: ['WWW', 'PPP'], key: { W: ANY_WOOL, P: ANY_PLANKS }, resultId: BlockId.BED, resultCount: 1, category: 'functional' },
  { kind: 'shaped', id: 'sign', pattern: ['PPP', 'PPP', ' S '], key: { P: ANY_PLANKS, S: ItemId.STICK }, resultId: BlockId.SIGN, resultCount: 3, category: 'decor' },

  // Building & Functional blocks
  { kind: 'shaped', id: 'sandstone', pattern: ['SS', 'SS'], key: { S: BlockId.SAND }, resultId: BlockId.SANDSTONE, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'stone_bricks', pattern: ['SS', 'SS'], key: { S: BlockId.STONE }, resultId: BlockId.STONE_BRICKS, resultCount: 4, category: 'building' },
  { kind: 'shaped', id: 'mossy_cobblestone', pattern: ['CT'], key: { C: BlockId.COBBLESTONE, T: BlockId.TALL_GRASS }, resultId: BlockId.MOSSY_COBBLESTONE, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'bricks', pattern: ['BB', 'BB'], key: { B: ItemId.BRICK_ITEM }, resultId: BlockId.BRICKS, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'clay_block', pattern: ['CC', 'CC'], key: { C: ItemId.CLAY_BALL }, resultId: BlockId.CLAY, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'snow_block', pattern: ['SS', 'SS'], key: { S: BlockId.SNOW_LAYER }, resultId: BlockId.SNOW, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'snow_layer_from_snow', pattern: ['SSS'], key: { S: BlockId.SNOW }, resultId: BlockId.SNOW_LAYER, resultCount: 6, category: 'decor' },
  { kind: 'shaped', id: 'glass_pane', pattern: ['GGG', 'GGG'], key: { G: BlockId.GLASS }, resultId: BlockId.GLASS_PANE, resultCount: 16, category: 'building' },
  { kind: 'shaped', id: 'ladder', pattern: ['S S', 'SSS', 'S S'], key: { S: ItemId.STICK }, resultId: BlockId.LADDER, resultCount: 3, category: 'functional' },
  { kind: 'shaped', id: 'oak_door', pattern: ['PP', 'PP', 'PP'], key: { P: ANY_PLANKS }, resultId: BlockId.OAK_DOOR_CLOSED, resultCount: 3, category: 'functional' },
  { kind: 'shaped', id: 'oak_fence', pattern: ['PSP', 'PSP'], key: { P: ANY_PLANKS, S: ItemId.STICK }, resultId: BlockId.OAK_FENCE, resultCount: 3, category: 'building' },
  { kind: 'shaped', id: 'oak_fence_gate', pattern: ['SPS', 'SPS'], key: { P: ANY_PLANKS, S: ItemId.STICK }, resultId: BlockId.OAK_FENCE_GATE, resultCount: 1, category: 'functional' },
  { kind: 'shaped', id: 'paper', pattern: ['RRR'], key: { R: BlockId.SUGAR_CANE }, resultId: ItemId.PAPER, resultCount: 3, category: 'essentials' },
  { kind: 'shapeless', id: 'book', ingredients: [ItemId.PAPER, ItemId.PAPER, ItemId.PAPER, ItemId.LEATHER], resultId: ItemId.BOOK, resultCount: 1, category: 'essentials' },
  { kind: 'shaped', id: 'bookshelf', pattern: ['PPP', 'BBB', 'PPP'], key: { P: ANY_PLANKS, B: ItemId.BOOK }, resultId: BlockId.BOOKSHELF, resultCount: 1, category: 'decor' },
  { kind: 'shaped', id: 'tnt', pattern: ['GSG', 'SGS', 'GSG'], key: { G: ItemId.GUNPOWDER, S: BlockId.SAND }, resultId: BlockId.TNT, resultCount: 1, category: 'functional' },
  { kind: 'shaped', id: 'glowstone', pattern: ['GTG', 'TGT', 'GTG'], key: { G: BlockId.GLASS, T: BlockId.TORCH }, resultId: BlockId.GLOWSTONE, resultCount: 1, category: 'functional' },

  // Stairs (5 materials x 2 orientations = 10 recipes)
  ...stairRecipes('oak_stairs', BlockId.OAK_PLANKS, BlockId.OAK_STAIRS),
  ...stairRecipes('birch_stairs', BlockId.BIRCH_PLANKS, BlockId.BIRCH_STAIRS),
  ...stairRecipes('spruce_stairs', BlockId.SPRUCE_PLANKS, BlockId.SPRUCE_STAIRS),
  ...stairRecipes('cobblestone_stairs', BlockId.COBBLESTONE, BlockId.COBBLESTONE_STAIRS),
  ...stairRecipes('brick_stairs', BlockId.BRICKS, BlockId.BRICK_STAIRS),

  // Slabs (6 materials)
  slabRecipe('oak_slab', BlockId.OAK_PLANKS, BlockId.OAK_SLAB),
  slabRecipe('birch_slab', BlockId.BIRCH_PLANKS, BlockId.BIRCH_SLAB),
  slabRecipe('spruce_slab', BlockId.SPRUCE_PLANKS, BlockId.SPRUCE_SLAB),
  slabRecipe('cobblestone_slab', BlockId.COBBLESTONE, BlockId.COBBLESTONE_SLAB),
  slabRecipe('stone_slab', BlockId.STONE, BlockId.STONE_SLAB),
  slabRecipe('brick_slab', BlockId.BRICKS, BlockId.BRICK_SLAB),

  // Recombine slabs into full blocks
  { kind: 'shaped', id: 'oak_planks_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.OAK_SLAB }, resultId: BlockId.OAK_PLANKS, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'birch_planks_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.BIRCH_SLAB }, resultId: BlockId.BIRCH_PLANKS, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'spruce_planks_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.SPRUCE_SLAB }, resultId: BlockId.SPRUCE_PLANKS, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'cobble_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.COBBLESTONE_SLAB }, resultId: BlockId.COBBLESTONE, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'stone_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.STONE_SLAB }, resultId: BlockId.STONE, resultCount: 1, category: 'building' },
  { kind: 'shaped', id: 'bricks_from_slabs', pattern: ['S', 'S'], key: { S: BlockId.BRICK_SLAB }, resultId: BlockId.BRICKS, resultCount: 1, category: 'building' },

  // Mineral & Hay Storage Blocks (10 recipes)
  ...storageBlockRecipes('coal', ItemId.COAL, BlockId.COAL_BLOCK),
  ...storageBlockRecipes('iron', ItemId.IRON_INGOT, BlockId.IRON_BLOCK),
  ...storageBlockRecipes('gold', ItemId.GOLD_INGOT, BlockId.GOLD_BLOCK),
  ...storageBlockRecipes('diamond', ItemId.DIAMOND, BlockId.DIAMOND_BLOCK),
  ...storageBlockRecipes('hay', ItemId.WHEAT, BlockId.HAY_BALE),

  // Wool & Dyed wool
  { kind: 'shaped', id: 'wool_from_string', pattern: ['SS', 'SS'], key: { S: ItemId.STRING }, resultId: BlockId.WOOL_WHITE, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_red', ingredients: [BlockId.WOOL_WHITE, BlockId.FLOWER_RED], resultId: BlockId.WOOL_RED, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_yellow', ingredients: [BlockId.WOOL_WHITE, BlockId.FLOWER_YELLOW], resultId: BlockId.WOOL_YELLOW, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_orange', ingredients: [BlockId.WOOL_WHITE, BlockId.FLOWER_RED, BlockId.FLOWER_YELLOW], resultId: BlockId.WOOL_ORANGE, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_green', ingredients: [BlockId.WOOL_WHITE, BlockId.CACTUS], resultId: BlockId.WOOL_GREEN, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_cyan', ingredients: [BlockId.WOOL_WHITE, ItemId.DIAMOND], resultId: BlockId.WOOL_CYAN, resultCount: 2, category: 'decor' },
  { kind: 'shapeless', id: 'wool_blue', ingredients: [BlockId.WOOL_WHITE, BlockId.ICE], resultId: BlockId.WOOL_BLUE, resultCount: 1, category: 'decor' },
  { kind: 'shapeless', id: 'wool_purple', ingredients: [BlockId.WOOL_RED, BlockId.WOOL_BLUE], resultId: BlockId.WOOL_PURPLE, resultCount: 2, category: 'decor' },
  { kind: 'shapeless', id: 'wool_white_bleach', ingredients: [ANY_WOOL, ItemId.BONE_MEAL], resultId: BlockId.WOOL_WHITE, resultCount: 1, category: 'decor' },

  // Food, Farming & Utility
  { kind: 'shaped', id: 'bread', pattern: ['WWW'], key: { W: ItemId.WHEAT }, resultId: ItemId.BREAD, resultCount: 1, category: 'food' },
  { kind: 'shaped', id: 'golden_apple', pattern: ['GGG', 'GAG', 'GGG'], key: { G: ItemId.GOLD_INGOT, A: ItemId.APPLE }, resultId: ItemId.GOLDEN_APPLE, resultCount: 1, category: 'food' },
  { kind: 'shaped', id: 'bowl', pattern: ['P P', ' P '], key: { P: ANY_PLANKS }, resultId: ItemId.BOWL, resultCount: 4, category: 'food' },
  { kind: 'shapeless', id: 'mushroom_stew', ingredients: [ItemId.BOWL, BlockId.MUSHROOM_RED, BlockId.MUSHROOM_BROWN], resultId: ItemId.MUSHROOM_STEW, resultCount: 1, category: 'food' },
  { kind: 'shapeless', id: 'sugar', ingredients: [BlockId.SUGAR_CANE], resultId: ItemId.SUGAR, resultCount: 1, category: 'food' },
  { kind: 'shapeless', id: 'bone_meal', ingredients: [ItemId.BONE], resultId: ItemId.BONE_MEAL, resultCount: 3, category: 'essentials' },
  { kind: 'shapeless', id: 'flint_from_gravel', ingredients: [BlockId.GRAVEL, BlockId.GRAVEL, BlockId.GRAVEL], resultId: ItemId.FLINT, resultCount: 1, category: 'essentials' },

  // Combat (Bow & Arrows)
  { kind: 'shaped', id: 'bow', pattern: [' ST', 'S T', ' ST'], key: { S: ItemId.STICK, T: ItemId.STRING }, resultId: ItemId.BOW, resultCount: 1, category: 'combat' },
  { kind: 'shaped', id: 'bow_mirror', pattern: ['TS ', 'T S', 'TS '], key: { S: ItemId.STICK, T: ItemId.STRING }, resultId: ItemId.BOW, resultCount: 1, category: 'combat', hiddenFromBook: true },
  { kind: 'shaped', id: 'arrow_flint', pattern: ['F', 'S', 'E'], key: { F: ItemId.FLINT, S: ItemId.STICK, E: ItemId.FEATHER }, resultId: ItemId.ARROW, resultCount: 4, category: 'combat' },
  { kind: 'shaped', id: 'arrow', pattern: ['I', 'S', 'S'], key: { I: BlockId.GRAVEL, S: ItemId.STICK }, resultId: ItemId.ARROW, resultCount: 4, category: 'combat' },

  // Tool sets (5 tiers x 7 recipes = 35 recipes)
  ...toolSetRecipes('wood', ANY_PLANKS, ItemId.WOOD_PICKAXE, ItemId.WOOD_AXE, ItemId.WOOD_SHOVEL, ItemId.WOOD_SWORD, ItemId.WOOD_HOE),
  ...toolSetRecipes('stone', BlockId.COBBLESTONE, ItemId.STONE_PICKAXE, ItemId.STONE_AXE, ItemId.STONE_SHOVEL, ItemId.STONE_SWORD, ItemId.STONE_HOE),
  ...toolSetRecipes('iron', ItemId.IRON_INGOT, ItemId.IRON_PICKAXE, ItemId.IRON_AXE, ItemId.IRON_SHOVEL, ItemId.IRON_SWORD, ItemId.IRON_HOE),
  ...toolSetRecipes('gold', ItemId.GOLD_INGOT, ItemId.GOLD_PICKAXE, ItemId.GOLD_AXE, ItemId.GOLD_SHOVEL, ItemId.GOLD_SWORD, ItemId.GOLD_HOE),
  ...toolSetRecipes('diamond', ItemId.DIAMOND, ItemId.DIAMOND_PICKAXE, ItemId.DIAMOND_AXE, ItemId.DIAMOND_SHOVEL, ItemId.DIAMOND_SWORD, ItemId.DIAMOND_HOE),

  // Armor sets (4 tiers x 4 recipes = 16 recipes)
  ...armorSetRecipes('leather', ItemId.LEATHER, ItemId.LEATHER_HELMET, ItemId.LEATHER_CHESTPLATE, ItemId.LEATHER_LEGGINGS, ItemId.LEATHER_BOOTS),
  ...armorSetRecipes('iron', ItemId.IRON_INGOT, ItemId.IRON_HELMET, ItemId.IRON_CHESTPLATE, ItemId.IRON_LEGGINGS, ItemId.IRON_BOOTS),
  ...armorSetRecipes('gold', ItemId.GOLD_INGOT, ItemId.GOLD_HELMET, ItemId.GOLD_CHESTPLATE, ItemId.GOLD_LEGGINGS, ItemId.GOLD_BOOTS),
  ...armorSetRecipes('diamond', ItemId.DIAMOND, ItemId.DIAMOND_HELMET, ItemId.DIAMOND_CHESTPLATE, ItemId.DIAMOND_LEGGINGS, ItemId.DIAMOND_BOOTS),
];

/**
 * Matches a 2x2 (gridSize=2) or 3x3 (gridSize=3) crafting grid against all recipes,
 * including authentic tool/armor durability repair when 2 matching damaged items are placed together.
 */
export function matchCraftingRecipe(
  grid: InventorySlot[],
  gridSize: 2 | 3,
): { recipe: CraftingRecipe; result: InventorySlot } | null {
  let minR: number = gridSize;
  let maxR = -1;
  let minC: number = gridSize;
  let maxC = -1;
  const presentSlots: InventorySlot[] = [];
  const presentIds: number[] = [];

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const s = grid[r * gridSize + c];
      if (s && !isSlotEmpty(s)) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        presentSlots.push(s);
        presentIds.push(s.itemId);
      }
    }
  }

  if (presentIds.length === 0) return null;

  // Authentic Tool/Armor Repair: 2 identical durable items combine durability + 5% bonus
  if (presentSlots.length === 2 && presentSlots[0].itemId === presentSlots[1].itemId) {
    const maxDur = getMaxDurability(presentSlots[0].itemId);
    if (maxDur !== undefined) {
      const d0 = presentSlots[0].durability ?? maxDur;
      const d1 = presentSlots[1].durability ?? maxDur;
      const repaired = Math.min(maxDur, d0 + d1 + Math.max(1, Math.floor(maxDur * 0.05)));
      const repairRecipe: ShapelessRecipe = {
        kind: 'shapeless',
        id: `repair_${presentSlots[0].itemId}`,
        ingredients: [presentSlots[0].itemId, presentSlots[0].itemId],
        resultId: presentSlots[0].itemId,
        resultCount: 1,
      };
      return {
        recipe: repairRecipe,
        result: createSlot(presentSlots[0].itemId, 1, repaired),
      };
    }
  }

  const boxH = maxR - minR + 1;
  const boxW = maxC - minC + 1;

  for (const recipe of CRAFTING_RECIPES) {
    if (recipe.kind === 'shapeless') {
      if (presentIds.length !== recipe.ingredients.length) continue;
      const used = new Array<boolean>(presentIds.length).fill(false);
      let ok = true;
      for (const ing of recipe.ingredients) {
        let found = false;
        for (let i = 0; i < presentIds.length; i++) {
          if (!used[i] && matchesIngredient(presentIds[i], ing)) {
            used[i] = true;
            found = true;
            break;
          }
        }
        if (!found) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return { recipe, result: createSlot(recipe.resultId, recipe.resultCount) };
      }
    } else {
      const pH = recipe.pattern.length;
      const pW = recipe.pattern[0].length;
      if (boxH !== pH || boxW !== pW) continue;

      let match = true;
      for (let r = 0; r < pH && match; r++) {
        for (let c = 0; c < pW; c++) {
          const ch = recipe.pattern[r][c];
          const slot = grid[(minR + r) * gridSize + (minC + c)];
          const id = slot && !isSlotEmpty(slot) ? slot.itemId : 0;
          if (ch === ' ') {
            if (id !== 0) {
              match = false;
              break;
            }
          } else {
            const matcher = recipe.key[ch];
            if (!matcher || id === 0 || !matchesIngredient(id, matcher)) {
              match = false;
              break;
            }
          }
        }
      }
      if (match) {
        return { recipe, result: createSlot(recipe.resultId, recipe.resultCount) };
      }
    }
  }

  return null;
}

export function consumeCraftingIngredients(grid: InventorySlot[]): InventorySlot[] {
  return grid.map((s) => {
    if (isSlotEmpty(s)) return emptySlot();
    const nextCount = s.count - 1;
    return nextCount > 0 ? { ...s, count: nextCount } : emptySlot();
  });
}

// ─── Recipe Book Helpers ──────────────────────────────────────────────────────

export function recipeFitsGrid(recipe: CraftingRecipe, gridSize: 2 | 3): boolean {
  if (recipe.kind === 'shapeless') {
    return recipe.ingredients.length <= gridSize * gridSize;
  }
  return recipe.pattern.length <= gridSize && recipe.pattern[0].length <= gridSize;
}

export function getRecipeRequiredMatchers(recipe: CraftingRecipe): IngredientMatcher[] {
  if (recipe.kind === 'shapeless') return recipe.ingredients;
  const reqs: IngredientMatcher[] = [];
  for (const row of recipe.pattern) {
    for (const ch of row) {
      if (ch !== ' ') {
        const m = recipe.key[ch];
        if (m) reqs.push(m);
      }
    }
  }
  return reqs;
}

export function canCraftRecipeFromInventory(
  recipe: CraftingRecipe,
  inventory: InventorySlot[],
  gridSize: 2 | 3,
): boolean {
  if (!recipeFitsGrid(recipe, gridSize)) return false;
  const reqs = getRecipeRequiredMatchers(recipe);
  const avail = inventory.map((s) => (isSlotEmpty(s) ? 0 : s.count));

  for (const req of reqs) {
    let found = false;
    for (let i = 0; i < inventory.length; i++) {
      if (avail[i] > 0 && matchesIngredient(inventory[i].itemId, req)) {
        avail[i] -= 1;
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

export function getCraftableRecipeIds(inventory: InventorySlot[], gridSize: 2 | 3): Set<string> {
  const out = new Set<string>();
  for (const r of CRAFTING_RECIPES) {
    if (r.hiddenFromBook) continue;
    if (canCraftRecipeFromInventory(r, inventory, gridSize)) {
      out.add(r.id);
    }
  }
  return out;
}

/**
 * Attempts to pull 1 set of ingredients for `recipe` from `inventory` into a fresh `gridSize x gridSize` grid.
 * Returns null if the player lacks ingredients or the recipe does not fit in the grid.
 */
export function buildGridFromRecipe(
  recipe: CraftingRecipe,
  inventory: InventorySlot[],
  gridSize: 2 | 3,
): { nextGrid: InventorySlot[]; nextInventory: InventorySlot[] } | null {
  if (!canCraftRecipeFromInventory(recipe, inventory, gridSize)) return null;

  const nextInv = inventory.map((s) => ({ ...s }));
  const nextGrid: InventorySlot[] = Array.from({ length: gridSize * gridSize }, () => emptySlot());

  const takeOne = (matcher: IngredientMatcher): InventorySlot | null => {
    for (let i = 0; i < nextInv.length; i++) {
      const s = nextInv[i];
      if (!isSlotEmpty(s) && matchesIngredient(s.itemId, matcher)) {
        const taken = createSlot(s.itemId, 1, s.durability);
        s.count -= 1;
        if (s.count <= 0) nextInv[i] = emptySlot();
        return taken;
      }
    }
    return null;
  };

  if (recipe.kind === 'shapeless') {
    for (let i = 0; i < recipe.ingredients.length; i++) {
      const taken = takeOne(recipe.ingredients[i]);
      if (!taken) return null;
      nextGrid[i] = taken;
    }
  } else {
    for (let r = 0; r < recipe.pattern.length; r++) {
      const row = recipe.pattern[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === ' ') continue;
        const m = recipe.key[ch];
        if (!m) return null;
        const taken = takeOne(m);
        if (!taken) return null;
        nextGrid[r * gridSize + c] = taken;
      }
    }
  }

  return { nextGrid, nextInventory: nextInv };
}

// ─── Furnace Smelting Table ──────────────────────────────────────────────────

export const SMELTING_RECIPES: Record<number, number> = {
  [BlockId.IRON_ORE]: ItemId.IRON_INGOT,
  [BlockId.GOLD_ORE]: ItemId.GOLD_INGOT,
  [BlockId.SAND]: BlockId.GLASS,
  [BlockId.COBBLESTONE]: BlockId.STONE,
  [ItemId.CLAY_BALL]: ItemId.BRICK_ITEM,
  [ItemId.RAW_PORK]: ItemId.COOKED_PORK,
  [ItemId.RAW_BEEF]: ItemId.COOKED_BEEF,
  [ItemId.RAW_CHICKEN]: ItemId.COOKED_CHICKEN,
  [ItemId.POTATO]: ItemId.BAKED_POTATO,
  [BlockId.OAK_LOG]: ItemId.CHARCOAL,
  [BlockId.BIRCH_LOG]: ItemId.CHARCOAL,
  [BlockId.SPRUCE_LOG]: ItemId.CHARCOAL,
};

export function createEmptyFurnace(): FurnaceState {
  return {
    input: emptySlot(),
    fuel: emptySlot(),
    output: emptySlot(),
    burnTime: 0,
    maxBurnTime: 0,
    cookTime: 0,
    maxCookTime: 10.0, // Authentic 10s per smelted item
  };
}

export function tickFurnace(state: FurnaceState, dt: number): boolean {
  let changed = false;
  const outputId = !isSlotEmpty(state.input) ? SMELTING_RECIPES[state.input.itemId] ?? 0 : 0;
  const canSmelt =
    outputId !== 0 &&
    (isSlotEmpty(state.output) ||
      (state.output.itemId === outputId && state.output.count < getMaxStackSize(outputId)));

  if (state.burnTime > 0) {
    state.burnTime = Math.max(0, state.burnTime - dt);
    changed = true;
  }

  if (state.burnTime <= 0 && canSmelt && !isSlotEmpty(state.fuel)) {
    const ft = getFuelTime(state.fuel.itemId);
    if (ft > 0) {
      state.burnTime = ft;
      state.maxBurnTime = ft;
      // Lava bucket leaves behind an empty bucket!
      if (state.fuel.itemId === ItemId.LAVA_BUCKET) {
        state.fuel = createSlot(ItemId.BUCKET, 1);
      } else {
        state.fuel.count -= 1;
        if (state.fuel.count <= 0) state.fuel = emptySlot();
      }
      changed = true;
    }
  }

  if (state.burnTime > 0 && canSmelt) {
    state.cookTime += dt;
    changed = true;
    if (state.cookTime >= state.maxCookTime - 1e-6) {
      state.cookTime = 0;
      state.input.count -= 1;
      if (state.input.count <= 0) state.input = emptySlot();
      if (isSlotEmpty(state.output)) {
        state.output = createSlot(outputId, 1);
      } else {
        state.output.count += 1;
      }
    }
  } else if (state.cookTime > 0) {
    state.cookTime = Math.max(0, state.cookTime - dt * 2);
    changed = true;
  }

  return changed;
}
