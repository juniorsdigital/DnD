import { fbm } from "../core/noise";
import { rngFor, seedWord, type Rng } from "../core/rng";
import {
  BIOMES, BIOME_MONSTERS, DISCOVERABLES, DUNGEON_ADJ, DUNGEON_MONSTERS, DUNGEON_NOUN, FIRST_NAMES, LOOT_ITEMS,
  MONSTERS, MOODS, NAME_A, NAME_B, NPC_ROLES, NPC_TRAITS, ROOM_KINDS, RUIN_NOUN, WEATHER,
  type Biome, type Discoverable,
} from "./tables";

// ---------------------------------------------------------------------------
// Versioned world generator.
//
// Every location is generated from its own PRNG: rngFor(seed, <subsystem>, x, y).
// Nothing reads a global stream, so chunks come out identical in any visit order.
// Each subsystem ("terrain", "poi", "disc", ...) has its own stream so adding a
// new subsystem never reshuffles existing ones.
//
// If you change ANY output of an existing generator, add a new version instead
// and register it below. Saves store genVersion and keep using their generator.
// ---------------------------------------------------------------------------

export type PoiKind = "town" | "dungeon" | "ruin";

export interface Chunk {
  key: string;
  x: number;
  y: number;
  biome: Biome;
  travelHours: number;
  lead: string;
  feature: string;
  mood: string;
  danger: number;
  discoverables: (Discoverable & { id: string })[];
  poi: { kind: PoiKind; name: string; subSeed: string } | null;
}

export interface Exit { to: string; label: string; edge: string; lock?: string; secretDc?: number }
export interface Mob { monsters: string[] }
export interface Chest { gold: number; items: string[] }
export interface Room {
  id: string;
  name: string;
  desc: string;
  exits: Exit[];
  mob?: Mob;
  chest?: Chest;
  keyItem?: string;
  npcs: string[];
  service?: "inn" | "market" | "temple";
}
export interface Npc { id: string; name: string; role: string; trait: string; line: string }
export interface Poi {
  key: string;
  kind: PoiKind;
  name: string;
  entry: string;
  rooms: Record<string, Room>;
  npcs: Record<string, Npc>;
  prices: { ration: number; potion: number; inn: number; temple: number };
  danger: number;
}

export interface Generator {
  chunk(seed: string, x: number, y: number): Chunk;
  poi(seed: string, x: number, y: number): Poi | null;
  spawn(seed: string): { x: number; y: number };
}

export const chunkKey = (x: number, y: number) => `${x},${y}`;
export const parseKey = (k: string) => {
  const [x, y] = k.split(",").map(Number);
  return { x, y };
};

// ------------------------------- v1 ----------------------------------------

function biomeAtV1(seed: string, x: number, y: number): Biome {
  const e = fbm(seedWord(seed, "elevation"), 0, x, y);
  const m = fbm(seedWord(seed, "moisture"), 10, x, y);
  if (e < 23000) return "ocean";
  if (e < 25000) return "coast";
  if (e > 43000) return "mountains";
  if (e > 39000) return "hills";
  if (m < 27000) return "desert";
  if (m > 39000 && e < 32000) return "swamp";
  if (m > 35000) return "forest";
  return "plains";
}

const spawnCache = new Map<string, { x: number; y: number }>();
function spawnV1(seed: string): { x: number; y: number } {
  const hit = spawnCache.get(seed);
  if (hit) return hit;
  const ok: Biome[] = ["plains", "forest", "hills", "coast"];
  let found = { x: 0, y: 0 };
  search: for (let r = 0; r <= 64; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (ok.includes(biomeAtV1(seed, dx, dy))) {
          found = { x: dx, y: dy };
          break search;
        }
      }
    }
  }
  spawnCache.set(seed, found);
  return found;
}

function dangerV1(seed: string, x: number, y: number): number {
  const s = spawnV1(seed);
  const d = Math.max(Math.abs(x - s.x), Math.abs(y - s.y));
  return Math.min(3, Math.floor(d / 6));
}

function poiNameV1(subSeed: string, kind: PoiKind): string {
  const r = rngFor(subSeed, "name");
  const place = r.pick(NAME_A) + r.pick(NAME_B);
  if (kind === "town") return place;
  if (kind === "ruin") return `the Ruined ${r.pick(RUIN_NOUN)} of ${place}`;
  return `the ${r.pick(DUNGEON_ADJ)} ${r.pick(DUNGEON_NOUN)}`;
}

function chunkV1(seed: string, x: number, y: number): Chunk {
  const biome = biomeAtV1(seed, x, y);
  const info = BIOMES[biome];
  const key = chunkKey(x, y);
  const danger = dangerV1(seed, x, y);

  const terrain = rngFor(seed, "terrain", x, y);
  const lead = terrain.pick(info.lead);
  const feature = terrain.pick(info.features);
  const mood = terrain.pick(MOODS);

  const discoverables: Chunk["discoverables"] = [];
  if (biome !== "ocean") {
    const disc = rngFor(seed, "disc", x, y);
    if (disc.chance(30)) {
      const d = disc.weighted(DISCOVERABLES);
      discoverables.push({ ...d, id: "disc_0", dc: disc.int(10, 15), gold: disc.int(2, 12) * (danger + 1) });
    }
  }

  let poi: Chunk["poi"] = null;
  const spawn = spawnV1(seed);
  const pr = rngFor(seed, "poi", x, y);
  const subSeed = `${seed}/poi/${x},${y}/${pr.u32().toString(36)}`;
  if (spawn.x === x && spawn.y === y) {
    poi = { kind: "town", name: poiNameV1(subSeed, "town"), subSeed };
  } else if (biome !== "ocean") {
    const [t, d, r] = info.poi;
    const roll = pr.int(1, 1000);
    const kind: PoiKind | null = roll <= t ? "town" : roll <= t + d ? "dungeon" : roll <= t + d + r ? "ruin" : null;
    if (kind) poi = { kind, name: poiNameV1(subSeed, kind), subSeed };
  }

  return { key, x, y, biome, travelHours: info.travelHours, lead, feature, mood, danger, discoverables, poi };
}

function pickMonsters(r: Rng, tier: number, boss: boolean): string[] {
  const pool = DUNGEON_MONSTERS.filter((m) => {
    const t = MONSTERS[m].tier;
    return boss ? t === Math.min(3, tier + 1) : t <= tier && t >= tier - 1;
  });
  const main = r.pick(pool.length ? pool : DUNGEON_MONSTERS);
  const count = boss ? 1 : MONSTERS[main].tier >= 2 ? r.int(1, 2) : r.int(1, 3);
  const out = Array<string>(count).fill(main);
  if (boss) {
    const minions = DUNGEON_MONSTERS.filter((m) => MONSTERS[m].tier <= Math.max(0, tier - 1));
    const n = r.int(0, 2);
    for (let i = 0; i < n; i++) out.push(r.pick(minions));
  }
  return out;
}

function rollLoot(r: Rng, tier: number, rich: boolean): Chest {
  const gold = r.int(5, 20) * (tier + 1) * (rich ? 3 : 1);
  const items: string[] = [];
  if (rich || r.chance(30)) items.push(r.weighted(LOOT_ITEMS));
  if (rich && r.chance(40)) items.push(r.weighted(LOOT_ITEMS));
  return { gold, items };
}

function shuffle<T>(r: Rng, arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function link(rooms: Record<string, Room>, a: string, b: string, extra: Partial<Exit> = {}) {
  const edge = a < b ? `${a}-${b}` : `${b}-${a}`;
  rooms[a].exits.push({ to: b, label: rooms[b].name, edge, ...extra });
  rooms[b].exits.push({ to: a, label: rooms[a].name, edge, ...extra });
}

function dungeonV1(subSeed: string, kind: PoiKind, danger: number): Pick<Poi, "rooms" | "entry"> {
  const layout = rngFor(subSeed, "rooms");
  const mobs = rngFor(subSeed, "mobs");
  const loot = rngFor(subSeed, "loot");
  const n = kind === "dungeon" ? layout.int(6, 10) : layout.int(3, 5);
  const names = shuffle(layout, ROOM_KINDS);
  const rooms: Record<string, Room> = {};
  const id = (i: number) => `r${i}`;
  for (let i = 0; i < n; i++) {
    const name = names[i % names.length];
    rooms[id(i)] = { id: id(i), name, desc: `You stand in ${name}.`, exits: [], npcs: [] };
  }
  rooms.r0.desc += " Daylight spills in from the way you came.";

  const parent: number[] = [-1];
  const depth: number[] = [0];
  for (let i = 1; i < n; i++) {
    parent[i] = layout.int(Math.max(0, i - 3), i - 1);
    depth[i] = depth[parent[i]] + 1;
  }
  let boss = 1;
  for (let i = 1; i < n; i++) if (depth[i] > depth[boss]) boss = i;
  const hasChild = (i: number) => parent.some((p) => p === i);
  const leaves = [];
  for (let i = 1; i < n; i++) if (i !== boss && !hasChild(i)) leaves.push(i);
  const secret = leaves.length ? layout.pick(leaves) : -1;
  const keyRooms = [];
  for (let i = 1; i < n; i++) if (i !== boss && i !== secret) keyRooms.push(i);
  const keyRoom = keyRooms.length ? layout.pick(keyRooms) : 0;
  const keyId = "key_" + id(boss);
  const lockBoss = kind === "dungeon" && n > 3;

  for (let i = 1; i < n; i++) {
    const extra: Partial<Exit> = {};
    if (i === secret) extra.secretDc = layout.int(12, 15);
    if (i === boss && lockBoss) extra.lock = keyId;
    link(rooms, id(parent[i]), id(i), extra);
  }
  if (n > 5) {
    const a = layout.int(0, n - 1), b = layout.int(0, n - 1);
    const bad = (k: number) => k === boss || k === secret;
    if (a !== b && !bad(a) && !bad(b) && parent[a] !== b && parent[b] !== a) link(rooms, id(a), id(b));
  }
  if (lockBoss) rooms[id(keyRoom)].keyItem = keyId;

  for (let i = 1; i < n; i++) {
    const r = rooms[id(i)];
    if (i === boss) r.mob = { monsters: pickMonsters(mobs, danger, true) };
    else if (mobs.chance(50)) r.mob = { monsters: pickMonsters(mobs, danger, false) };
    if (i === boss || i === secret) r.chest = rollLoot(loot, danger, true);
    else if (loot.chance(35)) r.chest = rollLoot(loot, danger, false);
  }
  return { rooms, entry: "r0" };
}

const DIRS: [number, number, string][] = [
  [0, -1, "north"], [1, -1, "northeast"], [1, 0, "east"], [1, 1, "southeast"],
  [0, 1, "south"], [-1, 1, "southwest"], [-1, 0, "west"], [-1, -1, "northwest"],
];

function directionTo(dx: number, dy: number): string {
  let best = DIRS[0];
  let bestScore = -Infinity;
  for (const d of DIRS) {
    const score = d[0] * dx + d[1] * dy - (d[0] !== 0 && d[1] !== 0 ? 0.3 * Math.max(Math.abs(dx), Math.abs(dy)) : 0);
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best[2];
}

function townV1(seed: string, x: number, y: number, subSeed: string): Pick<Poi, "rooms" | "entry" | "npcs" | "prices"> {
  const r = rngFor(subSeed, "town");
  const rooms: Record<string, Room> = {};
  const mk = (id: string, name: string, desc: string, service?: Room["service"]) =>
    (rooms[id] = { id, name, desc, exits: [], npcs: [], service });
  mk("square", "the town square", "Market stalls and a well crowd the cobbled square.");
  mk("inn", `the ${r.pick(["Gilded", "Rusty", "Drunken", "Sleeping", "Prancing"])} ${r.pick(["Stag", "Kettle", "Goose", "Lantern", "Boar"])}`, "A warm common room smelling of ale and smoke. (rest here: 'rest')", "inn");
  mk("market", "the market row", "Traders hawk supplies. (try 'buy ration' or 'buy potion')", "market");
  mk("temple", `the shrine of ${r.pick(["the Dawn", "the Hearth", "the Wanderer", "the Silent Lady"])}`, "Candles gutter before a worn altar. (try 'heal')", "temple");
  for (const k of ["inn", "market", "temple"]) link(rooms, "square", k);

  // Rumour: nearest dungeon or ruin within 8 tiles.
  let rumour = "Nothing exciting ever happens around here.";
  let best = Infinity;
  for (let dy = -8; dy <= 8; dy++) {
    for (let dx = -8; dx <= 8; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      if (d === 0 || d >= best) continue;
      const c = chunkV1(seed, x + dx, y + dy);
      if (c.poi && c.poi.kind !== "town") {
        best = d;
        rumour = `They say ${c.poi.name} lies about ${d} days' walk to the ${directionTo(dx, dy)}.`;
      }
    }
  }

  const npcs: Record<string, Npc> = {};
  const n = r.int(3, 5);
  const places = ["square", "inn", "market", "temple"];
  for (let i = 0; i < n; i++) {
    const id = `npc_${i}`;
    const role = i === 0 ? "innkeeper" : r.pick(NPC_ROLES);
    const npc: Npc = {
      id, name: r.pick(FIRST_NAMES), role, trait: r.pick(NPC_TRAITS),
      line: i === 1 ? rumour : r.pick([
        "Roads aren't safe after dark. Buy rations before you head out.",
        "The farther you go from town, the nastier things get.",
        "Keep your eyes open — the old places hide secret doors.",
        rumour,
      ]),
    };
    npcs[id] = npc;
    rooms[i === 0 ? "inn" : r.pick(places)].npcs.push(id);
  }
  const prices = { ration: 1, potion: r.int(40, 60), inn: r.int(3, 8), temple: r.int(8, 15) };
  return { rooms, entry: "square", npcs, prices };
}

function poiV1(seed: string, x: number, y: number): Poi | null {
  const c = chunkV1(seed, x, y);
  if (!c.poi) return null;
  const { kind, name, subSeed } = c.poi;
  if (kind === "town") return { key: c.key, kind, name, danger: c.danger, ...townV1(seed, x, y, subSeed) };
  return {
    key: c.key, kind, name, danger: c.danger, npcs: {},
    prices: { ration: 0, potion: 0, inn: 0, temple: 0 },
    ...dungeonV1(subSeed, kind, c.danger),
  };
}

// ------------------------------ registry -----------------------------------

export const CURRENT_GEN_VERSION = 1;

const GENERATORS: Record<number, Generator> = {
  1: { chunk: chunkV1, poi: poiV1, spawn: spawnV1 },
};

export const availableGenVersions = () => Object.keys(GENERATORS).map(Number);

function gen(v: number): Generator {
  const g = GENERATORS[v];
  if (!g) throw new Error(`Unknown world generator version ${v}`);
  return g;
}

const chunkCache = new Map<string, Chunk>();
const poiCache = new Map<string, Poi | null>();
const CACHE_MAX = 4096;

function memo<T>(cache: Map<string, T>, k: string, f: () => T): T {
  if (cache.has(k)) return cache.get(k)!;
  const v = f();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(k, v);
  return v;
}

/** Base generation for one location. Pure: same (seed, x, y, version) -> same chunk. */
export function getChunk(seed: string, x: number, y: number, version = CURRENT_GEN_VERSION): Chunk {
  return memo(chunkCache, `${version}|${seed}|${x},${y}`, () => gen(version).chunk(seed, x, y));
}

export function getPoi(seed: string, x: number, y: number, version = CURRENT_GEN_VERSION): Poi | null {
  return memo(poiCache, `${version}|${seed}|${x},${y}`, () => gen(version).poi(seed, x, y));
}

export function getSpawn(seed: string, version = CURRENT_GEN_VERSION) {
  return gen(version).spawn(seed);
}

/** Weather is regional (8x8 tiles) and changes daily. */
export function weatherAt(seed: string, x: number, y: number, day: number): string {
  const r = rngFor(seed, "weather", Math.floor(x / 8), Math.floor(y / 8), day);
  return r.weighted(WEATHER);
}

/** Random overworld encounter group for a biome/danger tier. */
export function encounterGroup(r: Rng, biome: Biome, danger: number, partyLevel: number): string[] {
  const tier = Math.min(3, Math.max(danger, Math.floor((partyLevel - 1) / 2)));
  const pool = BIOME_MONSTERS[biome].filter((m) => MONSTERS[m].tier <= tier && MONSTERS[m].tier >= tier - 1);
  const list = pool.length ? pool : BIOME_MONSTERS[biome].slice(0, 1);
  if (!list.length) return [];
  const m = r.pick(list);
  const n = MONSTERS[m].tier >= 2 ? 1 : r.int(1, 3);
  return Array<string>(n).fill(m);
}
