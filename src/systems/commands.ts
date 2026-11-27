import { Difficulty, GameMode, WeatherType } from '../types/game';
import { findItemIdByKey, getItemName, isBlockId } from '../world/blocks';

export interface CommandContext {
  setGamemode: (mode: GameMode) => void;
  setTimeOfDay: (t: number) => void;
  teleport: (x: number, y: number, z: number) => void;
  giveItem: (itemId: number, amount: number) => boolean;
  getSeed: () => number;
  getSpawn: () => { x: number; y: number; z: number };
  setWeather?: (weather: WeatherType) => void;
  killPlayer?: () => void;
  setBlock?: (x: number, y: number, z: number, blockId: number) => boolean;
  setDifficulty?: (diff: Difficulty) => void;
  setKeepInventory?: (keep: boolean) => void;
  getPlayerPos?: () => { x: number; y: number; z: number };
}

export interface CommandResult {
  ok: boolean;
  message: string;
}

function parseCoord(token: string | undefined, relBase: number): number {
  if (!token) return NaN;
  if (token.startsWith('~')) {
    const rest = token.slice(1);
    const offset = rest.length === 0 ? 0 : Number(rest);
    return Number.isNaN(offset) ? NaN : Math.floor(relBase) + offset;
  }
  return Number(token);
}

export function executeSlashCommand(rawInput: string, ctx: CommandContext): CommandResult {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('/')) {
    return { ok: true, message: trimmed };
  }
  const parts = trimmed.slice(1).split(/\s+/).filter(Boolean);
  const cmd = (parts[0] ?? '').toLowerCase();
  const basePos = ctx.getPlayerPos ? ctx.getPlayerPos() : ctx.getSpawn();

  switch (cmd) {
    case 'help':
      return {
        ok: true,
        message:
          'Commands: /gamemode, /time set, /weather clear|rain|thunder, /tp, /give, /setblock, /fill, /difficulty, /keepinventory, /kill, /seed, /spawn',
      };

    case 'gamemode':
    case 'gm': {
      const arg = (parts[1] ?? '').toLowerCase();
      if (arg === 'survival' || arg === 's' || arg === '0') {
        ctx.setGamemode('survival');
        return { ok: true, message: 'Game mode set to Survival.' };
      }
      if (arg === 'creative' || arg === 'c' || arg === '1') {
        ctx.setGamemode('creative');
        return { ok: true, message: 'Game mode set to Creative.' };
      }
      return { ok: false, message: 'Usage: /gamemode survival|creative' };
    }

    case 'time': {
      const sub = (parts[1] ?? '').toLowerCase();
      const val = (parts[2] ?? '').toLowerCase();
      if (sub !== 'set') return { ok: false, message: 'Usage: /time set day|night|noon|sunset|midnight|<0..1>' };
      if (val === 'day' || val === 'morning') {
        ctx.setTimeOfDay(0.12);
        return { ok: true, message: 'Time set to morning.' };
      }
      if (val === 'noon') {
        ctx.setTimeOfDay(0.25);
        return { ok: true, message: 'Time set to noon.' };
      }
      if (val === 'sunset') {
        ctx.setTimeOfDay(0.5);
        return { ok: true, message: 'Time set to sunset.' };
      }
      if (val === 'night' || val === 'midnight') {
        ctx.setTimeOfDay(0.75);
        return { ok: true, message: 'Time set to night.' };
      }
      const num = Number(val);
      if (!Number.isNaN(num)) {
        const normalized = num > 1 ? (num % 24000) / 24000 : ((num % 1) + 1) % 1;
        ctx.setTimeOfDay(normalized);
        return { ok: true, message: `Time set to ${Math.round(normalized * 100)}%.` };
      }
      return { ok: false, message: 'Invalid time value. Use day, night, noon, sunset, or 0..1.' };
    }

    case 'weather': {
      const arg = (parts[1] ?? '').toLowerCase();
      if (arg === 'clear' || arg === 'sun' || arg === 'rain' || arg === 'thunder' || arg === 'storm') {
        const w: WeatherType = arg === 'sun' ? 'clear' : arg === 'storm' ? 'thunder' : (arg as WeatherType);
        ctx.setWeather?.(w);
        return { ok: true, message: `Weather set to ${w}.` };
      }
      return { ok: false, message: 'Usage: /weather clear|rain|thunder' };
    }

    case 'difficulty': {
      const arg = (parts[1] ?? '').toLowerCase();
      if (arg === 'peaceful' || arg === 'easy' || arg === 'normal' || arg === 'hard') {
        ctx.setDifficulty?.(arg);
        return { ok: true, message: `Difficulty set to ${arg}.` };
      }
      return { ok: false, message: 'Usage: /difficulty peaceful|easy|normal|hard' };
    }

    case 'keepinventory': {
      const arg = (parts[1] ?? '').toLowerCase();
      if (arg === 'true' || arg === 'on' || arg === '1') {
        ctx.setKeepInventory?.(true);
        return { ok: true, message: 'Keep inventory enabled.' };
      }
      if (arg === 'false' || arg === 'off' || arg === '0') {
        ctx.setKeepInventory?.(false);
        return { ok: true, message: 'Keep inventory disabled.' };
      }
      return { ok: false, message: 'Usage: /keepinventory true|false' };
    }

    case 'kill': {
      if (!ctx.killPlayer) return { ok: false, message: 'Command /kill unavailable.' };
      ctx.killPlayer();
      return { ok: true, message: 'Player eliminated.' };
    }

    case 'tp':
    case 'teleport': {
      const x = parseCoord(parts[1], basePos.x);
      const y = parseCoord(parts[2], basePos.y);
      const z = parseCoord(parts[3], basePos.z);
      if ([x, y, z].some((n) => Number.isNaN(n))) {
        return { ok: false, message: 'Usage: /tp <x> <y> <z>' };
      }
      const clampedY = Math.max(2, Math.min(125, y));
      ctx.teleport(x, clampedY, z);
      return { ok: true, message: `Teleported to ${x.toFixed(1)}, ${clampedY.toFixed(1)}, ${z.toFixed(1)}.` };
    }

    case 'give': {
      const itemQuery = parts[1];
      if (!itemQuery) return { ok: false, message: 'Usage: /give <item_key> [amount]' };
      const itemId = findItemIdByKey(itemQuery);
      if (itemId === null) {
        return { ok: false, message: `Unknown item "${itemQuery}". Example: /give oak_log 16` };
      }
      const amount = Math.max(1, Math.min(64, Math.floor(Number(parts[2] ?? 1) || 1)));
      ctx.giveItem(itemId, amount);
      return { ok: true, message: `Gave ${amount}x ${getItemName(itemId)}.` };
    }

    case 'setblock': {
      if (!ctx.setBlock) return { ok: false, message: 'Command /setblock unavailable.' };
      const x = Math.floor(parseCoord(parts[1], basePos.x));
      const y = Math.floor(parseCoord(parts[2], basePos.y));
      const z = Math.floor(parseCoord(parts[3], basePos.z));
      const blockKey = parts[4];
      if ([x, y, z].some((n) => Number.isNaN(n)) || !blockKey) {
        return { ok: false, message: 'Usage: /setblock <x> <y> <z> <block>' };
      }
      const id = blockKey.toLowerCase() === 'air' ? 0 : findItemIdByKey(blockKey);
      if (id === null || (id !== 0 && !isBlockId(id))) {
        return { ok: false, message: `Unknown block "${blockKey}".` };
      }
      if (y < 1 || y >= 127) return { ok: false, message: 'Y coordinate must be between 1 and 126.' };
      ctx.setBlock(x, y, z, id);
      return { ok: true, message: `Set (${x}, ${y}, ${z}) to ${id === 0 ? 'Air' : getItemName(id)}.` };
    }

    case 'fill': {
      if (!ctx.setBlock) return { ok: false, message: 'Command /fill unavailable.' };
      const x1 = Math.floor(parseCoord(parts[1], basePos.x));
      const y1 = Math.floor(parseCoord(parts[2], basePos.y));
      const z1 = Math.floor(parseCoord(parts[3], basePos.z));
      const x2 = Math.floor(parseCoord(parts[4], basePos.x));
      const y2 = Math.floor(parseCoord(parts[5], basePos.y));
      const z2 = Math.floor(parseCoord(parts[6], basePos.z));
      const blockKey = parts[7];
      if ([x1, y1, z1, x2, y2, z2].some((n) => Number.isNaN(n)) || !blockKey) {
        return { ok: false, message: 'Usage: /fill <x1> <y1> <z1> <x2> <y2> <z2> <block>' };
      }
      const id = blockKey.toLowerCase() === 'air' ? 0 : findItemIdByKey(blockKey);
      if (id === null || (id !== 0 && !isBlockId(id))) {
        return { ok: false, message: `Unknown block "${blockKey}".` };
      }
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.max(1, Math.min(y1, y2));
      const maxY = Math.min(126, Math.max(y1, y2));
      const minZ = Math.min(z1, z2);
      const maxZ = Math.max(z1, z2);
      const vol = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
      if (vol > 4096) {
        return { ok: false, message: `Fill volume too large (${vol} blocks, max 4096).` };
      }
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            ctx.setBlock(x, y, z, id);
          }
        }
      }
      return { ok: true, message: `Filled ${vol} blocks with ${id === 0 ? 'Air' : getItemName(id)}.` };
    }

    case 'seed':
      return { ok: true, message: `World Seed: ${ctx.getSeed()}` };

    case 'spawn': {
      const sp = ctx.getSpawn();
      ctx.teleport(sp.x, sp.y, sp.z);
      return { ok: true, message: `Returned to spawn (${sp.x.toFixed(1)}, ${sp.y.toFixed(1)}, ${sp.z.toFixed(1)}).` };
    }

    default:
      return { ok: false, message: `Unknown command "/${cmd}". Type /help for commands.` };
  }
}
