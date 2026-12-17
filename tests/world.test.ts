import { describe, expect, test } from "vitest";
import { digest } from "../src/core/rng";
import { getChunk, getPoi, getSpawn } from "../src/world/gen";

const SEED = "wolf-ember-42";

function region(seed: string, order: "row" | "spiral" | "reverse") {
  const coords: [number, number][] = [];
  for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) coords.push([x, y]);
  if (order === "reverse") coords.reverse();
  if (order === "spiral") coords.sort((a, b) => Math.max(Math.abs(a[0]), Math.abs(a[1])) - Math.max(Math.abs(b[0]), Math.abs(b[1])));
  const out: Record<string, string> = {};
  for (const [x, y] of coords) out[`${x},${y}`] = JSON.stringify([getChunk(seed, x, y), getPoi(seed, x, y)]);
  return out;
}

describe("world generation", () => {
  test("two runs match exactly", () => {
    expect(JSON.stringify(getChunk(SEED, 12, -4))).toBe(JSON.stringify(getChunk(SEED, 12, -4)));
  });
  test("generation order does not matter", () => {
    const a = region(SEED, "row"), b = region(SEED + "", "spiral"), c = region(SEED, "reverse");
    for (const k of Object.keys(a)) {
      expect(b[k]).toBe(a[k]);
      expect(c[k]).toBe(a[k]);
    }
  });
  test("spawn is on land with a town", () => {
    const s = getSpawn(SEED);
    const c = getChunk(SEED, s.x, s.y);
    expect(c.biome).not.toBe("ocean");
    expect(c.poi?.kind).toBe("town");
  });
  test("dungeons are connected graphs with a reachable key", () => {
    let checked = 0;
    for (let y = -20; y <= 20 && checked < 15; y++) for (let x = -20; x <= 20 && checked < 15; x++) {
      const p = getPoi(SEED, x, y);
      if (!p || p.kind !== "dungeon") continue;
      checked++;
      const ids = Object.keys(p.rooms);
      // Reach everything (ignoring locks/secrets) from the entry.
      const seen = new Set([p.entry]);
      const q = [p.entry];
      while (q.length) for (const e of p.rooms[q.shift()!].exits) if (!seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
      expect(seen.size).toBe(ids.length);
      // The key for a locked door is reachable without passing that door or any secret.
      const locked = ids.flatMap((id) => p.rooms[id].exits.filter((e) => e.lock));
      if (locked.length) {
        const free = new Set([p.entry]);
        const q2 = [p.entry];
        while (q2.length) for (const e of p.rooms[q2.shift()!].exits) if (!e.lock && !e.secretDc && !free.has(e.to)) { free.add(e.to); q2.push(e.to); }
        const keyRoom = ids.find((id) => p.rooms[id].keyItem);
        expect(keyRoom && free.has(keyRoom)).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
  test("golden digest for generator v1 (change => bump genVersion)", () => {
    expect(digest(JSON.stringify(region(SEED, "row")))).toMatchInlineSnapshot(`"2c04f916b01384252f21a4dfde84cc96"`);
  });
});
