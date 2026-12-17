// Static content tables. Monster stat blocks are simplified from the
// System Reference Document 5.1 (CC-BY-4.0, Wizards of the Coast) — see README.

export type Biome = "ocean" | "coast" | "plains" | "forest" | "swamp" | "desert" | "hills" | "mountains";

export interface BiomeInfo {
  name: string;
  glyph: string;
  /** Hours to cross one tile. 0 = impassable. */
  travelHours: number;
  /** Base % chance of a random encounter per tile entered. */
  encounterPct: number;
  /** Fog-of-war sight radius when standing here. */
  sight: number;
  /** Weighted POI odds per 1000 tiles: [town, dungeon, ruin]. */
  poi: [number, number, number];
  lead: string[];
  features: string[];
}

export const BIOMES: Record<Biome, BiomeInfo> = {
  ocean: {
    name: "Open Sea", glyph: "~", travelHours: 0, encounterPct: 0, sight: 1, poi: [0, 0, 0],
    lead: ["Grey water stretches to the horizon."], features: ["Gulls wheel overhead."],
  },
  coast: {
    name: "Coast", glyph: ".", travelHours: 4, encounterPct: 10, sight: 2, poi: [40, 10, 30],
    lead: ["Wet sand gives way under your boots.", "A rocky shoreline curls along the sea.", "Dunes of pale sand rise from the surf."],
    features: ["a wrecked rowboat half-buried in sand", "a tide pool full of red crabs", "a driftwood cairn", "a cracked lighthouse stump", "nets drying on poles"],
  },
  plains: {
    name: "Plains", glyph: "\"", travelHours: 4, encounterPct: 14, sight: 2, poi: [40, 15, 30],
    lead: ["Tall grass ripples across open country.", "Rolling meadows spread out in every direction.", "A wide, wind-scoured heath opens before you."],
    features: ["a lone standing stone", "a burned-out farmstead", "an old drovers' road", "a ring of wildflowers", "a shepherd's abandoned hut", "a crooked waymarker"],
  },
  forest: {
    name: "Forest", glyph: "T", travelHours: 6, encounterPct: 22, sight: 1, poi: [15, 30, 35],
    lead: ["Old oaks crowd the path.", "Pines close in, their needles muffling every step.", "A tangled birchwood swallows the light."],
    features: ["a woodcutter's stump with an axe still in it", "a hollow tree strung with charms", "a moss-covered shrine", "a clearing of trampled ferns", "a deer trail", "a hunter's blind"],
  },
  swamp: {
    name: "Swamp", glyph: "%", travelHours: 8, encounterPct: 28, sight: 1, poi: [5, 30, 40],
    lead: ["Black water sucks at your ankles.", "Reeds hiss in a fetid breeze.", "A drowned forest rises from the mire."],
    features: ["a sunken cart", "a rotting boardwalk", "bubbles rising from deep mud", "a heron's nest of bones", "a half-drowned statue"],
  },
  desert: {
    name: "Badlands", glyph: ":", travelHours: 6, encounterPct: 18, sight: 3, poi: [10, 20, 45],
    lead: ["Cracked earth bakes under the sky.", "Red rock spires stand over dry gullies.", "Wind carves ripples in the dust."],
    features: ["a bleached ox skull", "a dry well", "a wind-carved arch", "a caravan's broken axle", "faded glyphs on a boulder"],
  },
  hills: {
    name: "Hills", glyph: "n", travelHours: 6, encounterPct: 18, sight: 3, poi: [20, 35, 30],
    lead: ["Grassy hills roll like a frozen sea.", "Steep downs climb toward the high country.", "Barrow-mounds dot the slopes."],
    features: ["a barrow entrance sealed with stones", "a collapsed watchtower", "a shepherd's cairn", "a spring under a rock ledge", "an old quarry"],
  },
  mountains: {
    name: "Mountains", glyph: "^", travelHours: 10, encounterPct: 24, sight: 4, poi: [5, 45, 20],
    lead: ["Bare stone and scree climb into cloud.", "A narrow pass threads between cliffs.", "Snow clings to the high ridges."],
    features: ["a frozen waterfall", "a goat track over a ledge", "a cave mouth breathing cold air", "an avalanche scar", "carved steps leading nowhere"],
  },
};

export const MOODS = [
  "Something about this place feels watched.", "It is peaceful here.", "The silence is unnerving.",
  "Birdsong carries on the wind.", "You feel oddly at ease.", "Your skin prickles.", "An old sadness hangs in the air.",
];

export const WEATHER: (readonly [string, number])[] = [
  ["clear skies", 30], ["high thin clouds", 20], ["a grey overcast", 18], ["light rain", 12],
  ["a steady downpour", 6], ["fog", 8], ["a cold wind", 6],
];

export interface Discoverable { skill: "perception" | "investigation"; dc: number; text: string; gold: number; item?: string }

export const DISCOVERABLES: (readonly [Omit<Discoverable, "dc" | "gold">, number])[] = [
  [{ skill: "perception", text: "a glint of coin wedged between rocks" }, 5],
  [{ skill: "perception", text: "fresh tracks leading off the path — and a dropped pouch" }, 4],
  [{ skill: "investigation", text: "a loose stone hiding a traveller's cache" }, 4],
  [{ skill: "investigation", text: "a false bottom in an abandoned crate", item: "Potion of Healing" }, 2],
  [{ skill: "perception", text: "a corpse under the brush, still wearing a purse" }, 2],
  [{ skill: "investigation", text: "a faded map scrap pointing to a buried tin", item: "Potion of Healing" }, 1],
];

// ---- Monsters (SRD 5.1, simplified to one attack) ----
export interface MonsterDef {
  name: string; ac: number; hp: string; toHit: number; dmg: string; dex: number; xp: number; tier: number;
}

export const MONSTERS: Record<string, MonsterDef> = {
  rat: { name: "Giant Rat", ac: 12, hp: "2d6", toHit: 4, dmg: "1d4+2", dex: 2, xp: 25, tier: 0 },
  bandit: { name: "Bandit", ac: 12, hp: "2d8+2", toHit: 3, dmg: "1d6+1", dex: 1, xp: 25, tier: 0 },
  goblin: { name: "Goblin", ac: 15, hp: "2d6", toHit: 4, dmg: "1d6+2", dex: 2, xp: 50, tier: 0 },
  wolf: { name: "Wolf", ac: 13, hp: "2d8+2", toHit: 4, dmg: "2d4+2", dex: 2, xp: 50, tier: 0 },
  skeleton: { name: "Skeleton", ac: 13, hp: "2d8+4", toHit: 4, dmg: "1d6+2", dex: 2, xp: 50, tier: 1 },
  zombie: { name: "Zombie", ac: 8, hp: "3d8+9", toHit: 3, dmg: "1d6+1", dex: -2, xp: 50, tier: 1 },
  orc: { name: "Orc", ac: 13, hp: "2d8+6", toHit: 5, dmg: "1d12+3", dex: 1, xp: 100, tier: 1 },
  spider: { name: "Giant Spider", ac: 14, hp: "4d10+4", toHit: 5, dmg: "1d8+3", dex: 3, xp: 200, tier: 2 },
  ghoul: { name: "Ghoul", ac: 12, hp: "5d8", toHit: 4, dmg: "2d6+2", dex: 2, xp: 200, tier: 2 },
  bugbear: { name: "Bugbear", ac: 16, hp: "5d8+5", toHit: 4, dmg: "2d8+2", dex: 2, xp: 200, tier: 2 },
  direwolf: { name: "Dire Wolf", ac: 14, hp: "5d10+10", toHit: 5, dmg: "2d6+3", dex: 2, xp: 200, tier: 2 },
  ogre: { name: "Ogre", ac: 11, hp: "7d10+21", toHit: 6, dmg: "2d8+4", dex: -1, xp: 450, tier: 3 },
};

export const BIOME_MONSTERS: Record<Biome, string[]> = {
  ocean: [],
  coast: ["bandit", "rat", "orc", "ghoul", "ogre"],
  plains: ["bandit", "wolf", "goblin", "orc", "bugbear", "ogre"],
  forest: ["wolf", "goblin", "spider", "direwolf", "bugbear"],
  swamp: ["rat", "zombie", "ghoul", "spider", "ogre"],
  desert: ["bandit", "goblin", "skeleton", "ghoul", "ogre"],
  hills: ["goblin", "orc", "wolf", "bugbear", "ogre"],
  mountains: ["goblin", "orc", "direwolf", "bugbear", "ogre"],
};

export const DUNGEON_MONSTERS = ["rat", "goblin", "skeleton", "zombie", "orc", "spider", "ghoul", "bugbear", "ogre"];

// ---- Names ----
export const NAME_A = ["Ash", "Bel", "Cor", "Dun", "El", "Fen", "Gal", "Hal", "Ir", "Kel", "Lor", "Mor", "Nor", "Os", "Pel", "Quel", "Ran", "Sil", "Tor", "Ul", "Var", "Wyn", "Yr", "Zan"];
export const NAME_B = ["brook", "ford", "holm", "mere", "wick", "stead", "vale", "gate", "haven", "moor", "crest", "barrow", "fell", "march", "watch", "reach"];
export const DUNGEON_NOUN = ["Crypt", "Warren", "Delve", "Vault", "Catacombs", "Den", "Halls", "Pit", "Sanctum", "Tomb"];
export const DUNGEON_ADJ = ["Drowned", "Hollow", "Sunken", "Weeping", "Black", "Forgotten", "Howling", "Bleak", "Ashen", "Silent"];
export const RUIN_NOUN = ["Keep", "Abbey", "Tower", "Manor", "Chapel", "Fort", "Mill", "Watchpost"];
export const FIRST_NAMES = ["Aldric", "Bryn", "Cassia", "Doran", "Elspeth", "Fenwick", "Gwen", "Hollis", "Isolde", "Jory", "Kestrel", "Liora", "Marek", "Nessa", "Orin", "Pell", "Rowan", "Sabine", "Tamsin", "Ulric", "Vesna", "Wren"];
export const NPC_ROLES = ["innkeeper", "blacksmith", "priest", "merchant", "guard captain", "herbalist", "old soldier", "farmer", "bard", "scholar"];
export const NPC_TRAITS = ["gruff", "cheerful", "nervous", "suspicious", "kindly", "boastful", "weary", "sharp-eyed"];

export const ROOM_KINDS = [
  "a damp antechamber", "a collapsed guardroom", "a pillared hall", "a flooded cistern", "an ossuary lined with skulls",
  "a narrow gallery", "a smoke-blackened kitchen", "a chapel with a toppled altar", "a storeroom of rotten barrels",
  "a cell block with rusted doors", "a natural cavern", "a library of mouldering books", "a trophy hall", "a well chamber",
];

export const LOOT_ITEMS: (readonly [string, number])[] = [
  ["Potion of Healing", 12], ["+1 Weapon", 3], ["+1 Armor", 2], ["Ring of Protection", 2], ["Rations", 8],
];
