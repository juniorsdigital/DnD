import { SAVE_VERSION, type GameState } from "../game/state";
import { availableGenVersions } from "../world/gen";

// Saves are the seed plus deltas, never the generated world.
// saveVersion tracks the save *format*; genVersion tracks the world generator.

type Migration = (s: Record<string, unknown>) => Record<string, unknown>;

/** MIGRATIONS[n] upgrades a save from format n to n+1. */
const MIGRATIONS: Record<number, Migration> = {
  // v1 -> v2: v1 stored visited/seen as one "fog" object and had no lastTown.
  1: (s) => {
    const fog = (s.fog ?? {}) as { visited?: string[]; seen?: string[] };
    const { fog: _drop, ...rest } = s;
    void _drop;
    return { ...rest, visited: fog.visited ?? [], seen: fog.seen ?? [], lastTown: rest.position, saveVersion: 2 };
  },
};

export function migrate(raw: unknown): GameState {
  if (!raw || typeof raw !== "object") throw new Error("Not a save file.");
  let s = raw as Record<string, unknown>;
  if (typeof s.seed !== "string") throw new Error("Save has no seed.");
  let v = typeof s.saveVersion === "number" ? s.saveVersion : 1;
  if (v > SAVE_VERSION) throw new Error(`Save is from a newer version (format ${v}). Update the game.`);
  while (v < SAVE_VERSION) {
    s = MIGRATIONS[v](s);
    v++;
  }
  const g = s.genVersion as number;
  if (!availableGenVersions().includes(g)) throw new Error(`Save needs world generator v${g}, which this build does not include.`);
  return s as unknown as GameState;
}

export const serialize = (s: GameState) => JSON.stringify(s);
export const deserialize = (json: string) => migrate(JSON.parse(json));

// ---- localStorage slots ----
const PREFIX = "dnd-seedworld.save.";

export interface SlotInfo { slot: string; seed: string; tick: number; party: string; savedAt: number }

export function saveSlot(slot: string, s: GameState) {
  localStorage.setItem(PREFIX + slot, serialize(s));
  localStorage.setItem(PREFIX + slot + ".meta", JSON.stringify({
    slot, seed: s.seed, tick: s.tick, party: s.party.map((c) => c.name).join(", "), savedAt: Date.now(),
  } satisfies SlotInfo));
}

export function loadSlot(slot: string): GameState | null {
  const raw = localStorage.getItem(PREFIX + slot);
  return raw ? deserialize(raw) : null;
}

export function listSlots(): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(PREFIX) && k.endsWith(".meta")) {
      try {
        out.push(JSON.parse(localStorage.getItem(k)!));
      } catch { /* ignore corrupt meta */ }
    }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function exportFile(s: GameState) {
  const blob = new Blob([JSON.stringify(s, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${s.seed.replace(/[^\w-]+/g, "_")}-day${Math.floor(s.tick / 1440) + 1}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function importFile(): Promise<GameState> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return reject(new Error("No file chosen."));
      try {
        resolve(deserialize(await f.text()));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}
