import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId, getBlockDrops, ItemId } from '../world/blocks';
import {
  buildGridFromRecipe,
  consumeCraftingIngredients,
  CRAFTING_RECIPES,
  createEmptyFurnace,
  matchCraftingRecipe,
  tickFurnace,
} from './crafting';
import {
  addItemToInventory,
  applyArmorDamageReduction,
  createEmptySlots,
  createSlot,
  emptySlot,
} from './inventory';
import { executeSlashCommand } from './commands';

test('crafting engine has >= 120 recipes and matches shaped, shapeless, and tool repair', () => {
  assert.ok(CRAFTING_RECIPES.length >= 120, `expected >= 120 recipes, found ${CRAFTING_RECIPES.length}`);

  // Shapeless: 1 Oak Log -> 4 Oak Planks in 2x2 grid
  const grid2 = [createSlot(BlockId.OAK_LOG, 1), emptySlot(), emptySlot(), emptySlot()];
  const planksMatch = matchCraftingRecipe(grid2, 2);
  assert.ok(planksMatch !== null);
  assert.equal(planksMatch.result.itemId, BlockId.OAK_PLANKS);
  assert.equal(planksMatch.result.count, 4);

  // Shaped: 2x2 Oak Planks -> Crafting Table
  const tableGrid = [
    createSlot(BlockId.OAK_PLANKS, 1),
    createSlot(BlockId.OAK_PLANKS, 1),
    createSlot(BlockId.OAK_PLANKS, 1),
    createSlot(BlockId.OAK_PLANKS, 1),
  ];
  const tableMatch = matchCraftingRecipe(tableGrid, 2);
  assert.ok(tableMatch !== null);
  assert.equal(tableMatch.result.itemId, BlockId.CRAFTING_TABLE);

  // Shaped 3x3: Stone Pickaxe
  const pickGrid = [
    createSlot(BlockId.COBBLESTONE, 1), createSlot(BlockId.COBBLESTONE, 1), createSlot(BlockId.COBBLESTONE, 1),
    emptySlot(), createSlot(ItemId.STICK, 1), emptySlot(),
    emptySlot(), createSlot(ItemId.STICK, 1), emptySlot(),
  ];
  const pickMatch = matchCraftingRecipe(pickGrid, 3);
  assert.ok(pickMatch !== null);
  assert.equal(pickMatch.result.itemId, ItemId.STONE_PICKAXE);

  const afterConsume = consumeCraftingIngredients(pickGrid);
  assert.equal(afterConsume.filter((s) => s.itemId !== 0).length, 0);

  // Tool durability repair: combining two damaged Iron Pickaxes
  const p1 = createSlot(ItemId.IRON_PICKAXE, 1, 80);
  const p2 = createSlot(ItemId.IRON_PICKAXE, 1, 90);
  const repairMatch = matchCraftingRecipe([p1, p2, emptySlot(), emptySlot()], 2);
  assert.ok(repairMatch !== null, 'combining two damaged tools should repair them');
  assert.equal(repairMatch.result.itemId, ItemId.IRON_PICKAXE);
  assert.ok((repairMatch.result.durability ?? 0) > 170, 'repaired durability should include 5% bonus');

  // Recipe Book auto-fill helper
  const inv = createEmptySlots(9);
  addItemToInventory(inv, BlockId.OAK_PLANKS, 8);
  const tableRecipe = CRAFTING_RECIPES.find((r) => r.resultId === BlockId.CRAFTING_TABLE)!;
  const built = buildGridFromRecipe(tableRecipe, inv, 2);
  assert.ok(built !== null);
  assert.equal(built.nextInventory[0].count, 4);
  assert.equal(matchCraftingRecipe(built.nextGrid, 2)?.result.itemId, BlockId.CRAFTING_TABLE);
});

test('furnace smelts in 10s and lava bucket returns an empty bucket', () => {
  const furnace = createEmptyFurnace();
  furnace.input = createSlot(BlockId.IRON_ORE, 2);
  furnace.fuel = createSlot(ItemId.LAVA_BUCKET, 1);

  for (let i = 0; i < 20; i++) {
    tickFurnace(furnace, 0.5); // 10 seconds total
  }
  assert.equal(furnace.output.itemId, ItemId.IRON_INGOT);
  assert.equal(furnace.output.count, 1);
  assert.equal(furnace.input.count, 1);
  assert.equal(furnace.fuel.itemId, ItemId.BUCKET, 'lava bucket fuel must leave behind an empty bucket');
});

test('authentic block drops, inventory stacking, armor reduction, and slash commands work', () => {
  // Shears harvest leaves directly; glass shatters with no drop
  assert.equal(getBlockDrops(BlockId.OAK_LEAVES, 0, ItemId.SHEARS)[0]?.itemId, BlockId.OAK_LEAVES);
  assert.equal(getBlockDrops(BlockId.GLASS, 0, ItemId.DIAMOND_PICKAXE).length, 0);
  assert.equal(getBlockDrops(BlockId.DIAMOND_ORE, 0, ItemId.WOOD_PICKAXE).length, 0);
  assert.equal(getBlockDrops(BlockId.DIAMOND_ORE, 0, ItemId.IRON_PICKAXE)[0]?.itemId, ItemId.DIAMOND);

  const inv = createEmptySlots(9);
  assert.equal(addItemToInventory(inv, BlockId.DIRT, 50), 0);
  assert.equal(addItemToInventory(inv, BlockId.DIRT, 30), 0);
  assert.equal(inv[0].count, 64);
  assert.equal(inv[1].count, 16);

  const armor = [
    createSlot(ItemId.IRON_HELMET, 1),
    createSlot(ItemId.IRON_CHESTPLATE, 1),
    createSlot(ItemId.IRON_LEGGINGS, 1),
    createSlot(ItemId.IRON_BOOTS, 1),
  ];
  const reduced = applyArmorDamageReduction(10, armor);
  assert.ok(reduced < 6, `expected iron armor to strongly reduce 10 dmg, got ${reduced}`);

  let givenId = 0;
  let givenAmt = 0;
  let weatherSet = '';
  let diffSet = '';
  let placedBlock = 0;

  const ctx = {
    setGamemode: () => {},
    setTimeOfDay: () => {},
    setWeather: (w: 'clear' | 'rain' | 'thunder') => {
      weatherSet = w;
    },
    setDifficulty: (d: 'peaceful' | 'easy' | 'normal' | 'hard') => {
      diffSet = d;
    },
    setBlock: (_x: number, _y: number, _z: number, id: number) => {
      placedBlock = id;
      return true;
    },
    teleport: () => {},
    giveItem: (id: number, amt: number) => {
      givenId = id;
      givenAmt = amt;
      return true;
    },
    getSeed: () => 42077,
    getSpawn: () => ({ x: 0, y: 50, z: 0 }),
    getPlayerPos: () => ({ x: 10, y: 50, z: 10 }),
  };

  assert.equal(executeSlashCommand('/give diamond_pickaxe 1', ctx).ok, true);
  assert.equal(givenId, ItemId.DIAMOND_PICKAXE);
  assert.equal(givenAmt, 1);

  assert.equal(executeSlashCommand('/weather thunder', ctx).ok, true);
  assert.equal(weatherSet, 'thunder');

  assert.equal(executeSlashCommand('/difficulty hard', ctx).ok, true);
  assert.equal(diffSet, 'hard');

  assert.equal(executeSlashCommand('/setblock ~ ~1 ~ stone', ctx).ok, true);
  assert.equal(placedBlock, BlockId.STONE);
});
