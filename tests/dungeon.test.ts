import { expect, test } from "vitest";
import { reduce } from "../src/game/reducer";
import { createGame, type GameState } from "../src/game/state";
import { deserialize, serialize } from "../src/save/save";
import { getPoi } from "../src/world/gen";

const SEED = "wolf-ember-42";

function findDungeon() {
  for (let r = 0; r < 30; r++) for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const p = getPoi(SEED, x, y);
    if (p?.kind === "dungeon" && Object.values(p.rooms).some((rm) => rm.exits.some((e) => e.lock))) return { x, y, p };
  }
  throw new Error("no dungeon");
}

test("full dungeon crawl: fights, chests, key, locked door, deltas survive reload", () => {
  const { x, y, p } = findDungeon();
  let s: GameState = createGame(SEED, "crawl");
  s = reduce(s, { type: "join", actor: "", playerId: "me", name: "Tank", cls: "fighter" }).state;
  // Test harness: teleport and make the hero unkillable so the crawl always completes.
  s = { ...s, position: { x, y }, party: s.party.map((c) => ({ ...c, maxHp: 9999, hp: 9999, weaponBonus: 10 })) };
  const me = s.party[0].id;
  const step = (a: Parameters<typeof reduce>[1]) => {
    const r = reduce(s, a);
    s = r.state;
    while (s.combat) s = reduce(s, { type: "attack", actor: me, target: 1 }).state;
    return r;
  };
  step({ type: "enter", actor: me });
  // Breadth-first: visit every reachable room, looting as we go; retry locked doors after finding the key.
  const visited = new Set<string>();
  for (let pass = 0; pass < 4; pass++) {
    const queue = [p.entry];
    const seenThisPass = new Set([p.entry]);
    // walk by path from entry each time (simple: DFS with backtracking via exits)
    const dfs = (room: string) => {
      visited.add(room);
      step({ type: "open", actor: me });
      step({ type: "take", actor: me });
      step({ type: "search", actor: me });
      const exits = reduce(s, { type: "look", actor: me }).state.log.at(-1)!.text;
      const n = (exits.match(/\d\) /g) ?? []).length;
      for (let i = 1; i <= n; i++) {
        const before = s.inside!.room;
        const r = step({ type: "go", actor: me, exit: i });
        if (r.error) continue;
        const to = s.inside!.room;
        if (seenThisPass.has(to)) {
          step({ type: "go", actor: me, exit: p.rooms[to].exits.filter((e) => !e.secretDc || s.deltas[p.key]?.[e.edge]?.found).findIndex((e) => e.to === before) + 1 });
          continue;
        }
        seenThisPass.add(to);
        dfs(to);
        const back = p.rooms[to].exits.filter((e) => !e.secretDc || s.deltas[p.key]?.[e.edge]?.found).findIndex((e) => e.to === before) + 1;
        step({ type: "go", actor: me, exit: back });
      }
    };
    dfs(queue[0]);
  }
  const locked = Object.values(p.rooms).flatMap((r) => r.exits.filter((e) => e.lock));
  expect(s.deltas[p.key][locked[0].edge]).toMatchObject({ unlocked: true });
  const mobRooms = Object.values(p.rooms).filter((r) => r.mob);
  for (const r of mobRooms.filter((r) => visited.has(r.id))) expect(s.deltas[p.key][`${r.id}.mob`]).toMatchObject({ dead: true });
  expect(s.stash.gold).toBeGreaterThan(25);
  // Reload: the world regenerates from the seed and the deltas re-apply.
  const re = deserialize(serialize(s));
  expect(re.deltas).toEqual(s.deltas);
  expect(reduce(re, { type: "open", actor: me }).error).toBeTruthy();
});
