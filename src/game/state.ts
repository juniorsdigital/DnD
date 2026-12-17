import type { Character, ClassId } from "../rules/character";
import { CURRENT_GEN_VERSION, chunkKey, getChunk, getSpawn } from "../world/gen";
import { BIOMES } from "../world/tables";

export const SAVE_VERSION = 2;

export interface Stash { gold: number; rations: number; potions: number; items: string[]; keys: string[] }
export interface Enemy { id: string; kind: string; name: string; hp: number; maxHp: number; ac: number }
export interface Combat {
  enemies: Enemy[];
  order: { ref: string; init: number }[];
  turn: number;
  round: number;
  /** Delta to write when the fight is won, e.g. a dungeon room's monster group. */
  source: { chunk: string; entity: string } | null;
  /** Room to retreat to on a successful flee. */
  fleeTo: string | null;
  dodging: string[];
  sneakUsed: string[];
}
export type LogKind = "narr" | "roll" | "combat" | "sys" | "loot" | "error";
export interface LogEntry { tick: number; kind: LogKind; text: string }
export type Delta = Record<string, Record<string, unknown>>;

export interface GameState {
  saveVersion: number;
  genVersion: number;
  seed: string;
  /** Host-only secret for game-time dice. Stripped before sending state to guests. */
  rngSecret: string;
  rngCounter: number;
  tick: number;
  party: Character[];
  stash: Stash;
  position: { x: number; y: number };
  inside: { room: string } | null;
  visited: string[];
  seen: string[];
  deltas: Record<string, Delta>;
  combat: Combat | null;
  lastTown: { x: number; y: number };
  log: LogEntry[];
}

export type Dir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const DIR_VEC: Record<Dir, [number, number]> = {
  n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0], ne: [1, -1], nw: [-1, -1], se: [1, 1], sw: [-1, 1],
};

export type Action =
  | { type: "join"; actor: string; playerId: string; name: string; cls: ClassId }
  | { type: "move"; actor: string; dir: Dir }
  | { type: "look"; actor: string }
  | { type: "search"; actor: string }
  | { type: "enter"; actor: string }
  | { type: "leave"; actor: string }
  | { type: "go"; actor: string; exit: number }
  | { type: "open"; actor: string }
  | { type: "take"; actor: string }
  | { type: "talk"; actor: string; target: number }
  | { type: "buy"; actor: string; item: "ration" | "potion"; qty: number }
  | { type: "rest"; actor: string }
  | { type: "pray"; actor: string }
  | { type: "attack"; actor: string; target: number }
  | { type: "cast"; actor: string; spell: string; target: string }
  | { type: "use"; actor: string; item: string; target: string }
  | { type: "dodge"; actor: string }
  | { type: "flee"; actor: string }
  | { type: "secondwind"; actor: string };

export const START_TICK = 8 * 60; // day 1, 08:00
export const dayOf = (tick: number) => Math.floor(tick / 1440) + 1;
export const hourOf = (tick: number) => Math.floor((tick % 1440) / 60);
export const isNight = (tick: number) => {
  const h = hourOf(tick);
  return h < 6 || h >= 20;
};
export const clockText = (tick: number) => {
  const h = hourOf(tick), m = tick % 60;
  return `Day ${dayOf(tick)}, ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}${isNight(tick) ? " (night)" : ""}`;
};

/** Mark tiles around (x,y) as seen; radius from biome sight, 1 at night. */
export function reveal(s: GameState, x: number, y: number) {
  const c = getChunk(s.seed, x, y, s.genVersion);
  const r = isNight(s.tick) ? 1 : BIOMES[c.biome].sight;
  const seen = new Set(s.seen);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) seen.add(chunkKey(x + dx, y + dy));
  s.seen = [...seen];
  const k = chunkKey(x, y);
  if (!s.visited.includes(k)) s.visited.push(k);
}

export function createGame(seed: string, rngSecret: string, genVersion = CURRENT_GEN_VERSION): GameState {
  const spawn = getSpawn(seed, genVersion);
  const s: GameState = {
    saveVersion: SAVE_VERSION, genVersion, seed, rngSecret, rngCounter: 0, tick: START_TICK,
    party: [], stash: { gold: 25, rations: 10, potions: 1, items: [], keys: [] },
    position: { ...spawn }, inside: null, visited: [], seen: [], deltas: {}, combat: null,
    lastTown: { ...spawn }, log: [],
  };
  reveal(s, spawn.x, spawn.y);
  const town = getChunk(seed, spawn.x, spawn.y, genVersion).poi!;
  s.log.push({ tick: s.tick, kind: "sys", text: `World seed "${seed}" (generator v${genVersion}).` });
  s.log.push({ tick: s.tick, kind: "narr", text: `You stand outside the town of ${town.name}. Type 'help' for commands.` });
  return s;
}

/** Copy of state that is safe to send to guests (no dice secret). */
export function publicState(s: GameState): GameState {
  return { ...s, rngSecret: "" };
}
