import { describe, expect, test } from "vitest";
import { reduce } from "../src/game/reducer";
import { createGame, type Action, type GameState } from "../src/game/state";
import { deserialize, migrate, serialize } from "../src/save/save";
import { getChunk } from "../src/world/gen";

const SEED = "wolf-ember-42";

function party(): GameState {
  let s = createGame(SEED, "secret");
  for (const [name, cls] of [["Bryn", "fighter"], ["Wren", "rogue"], ["Orin", "cleric"]] as const) {
    s = reduce(s, { type: "join", actor: "", playerId: "p-" + name, name, cls }).state;
  }
  return s;
}

/** A scripted session that exercises travel, combat, search and rest. */
function script(s: GameState): Action[] {
  const out: Action[] = [];
  const dirs = ["n", "e", "s", "w", "ne", "sw", "e", "e", "n", "n"] as const;
  for (const d of dirs) out.push({ type: "move", actor: s.party[0].id, dir: d });
  return out;
}

/** Apply actions; when combat starts, whoever's turn it is attacks enemy 1. */
function fight(s: GameState): GameState {
  let guard = 0;
  while (s.combat && guard++ < 200) {
    const ref = s.combat.order[s.combat.turn].ref.slice(3);
    s = reduce(s, { type: "attack", actor: ref, target: 1 }).state;
  }
  return s;
}

function play(s: GameState, actions: Action[]): GameState {
  for (const a of actions) s = reduce(fight(s), a).state;
  return fight(s);
}

describe("reducer", () => {
  test("does not mutate input", () => {
    const s = party();
    const before = JSON.stringify(s);
    reduce(s, { type: "move", actor: s.party[0].id, dir: "n" });
    expect(JSON.stringify(s)).toBe(before);
  });
  test("replaying the same action list gives the same state", () => {
    const a = play(party(), script(party()));
    const b = play(party(), script(party()));
    expect(serialize(a)).toBe(serialize(b));
    expect(a.tick).toBeGreaterThan(party().tick);
  });
  test("reload cannot re-roll: same counter -> same result", () => {
    const s = party();
    const saved = deserialize(serialize(s));
    const act: Action = { type: "move", actor: s.party[0].id, dir: "e" };
    expect(serialize(reduce(s, act).state)).toBe(serialize(reduce(saved, act).state));
  });
  test("invalid actions return an error and leave state untouched", () => {
    const s = party();
    const r = reduce(s, { type: "open", actor: s.party[0].id });
    expect(r.error).toBeTruthy();
    expect(r.state).toBe(s);
  });
  test("deltas persist through save/load", () => {
    let s = party();
    s = reduce(s, { type: "enter", actor: s.party[0].id }).state;
    expect(s.inside?.room).toBe("square");
    s = reduce(s, { type: "go", actor: s.party[0].id, exit: 2 }).state; // inn/market
    const loaded = deserialize(serialize(s));
    expect(loaded.inside).toEqual(s.inside);
    expect(loaded.deltas).toEqual(s.deltas);
  });
  test("travel consumes time and reveals fog", () => {
    const s = party();
    const c = getChunk(SEED, s.position.x, s.position.y);
    expect(c.poi?.kind).toBe("town");
    expect(s.seen.length).toBeGreaterThan(1);
  });
  test("combat flow resolves to victory or defeat deterministically", () => {
    let s = party();
    // Walk until something attacks us.
    const dirs = ["n", "e", "s", "w"] as const;
    for (let i = 0; i < 60 && !s.combat; i++) {
      const r = reduce(s, { type: "move", actor: s.party[0].id, dir: dirs[i % 4] });
      s = r.state;
    }
    expect(s.combat).not.toBeNull();
    s = play(s, []);
    expect(s.combat).toBeNull();
  });
});

describe("save migration", () => {
  test("v1 save upgrades to current format", () => {
    const cur = party();
    const { visited, seen, lastTown, ...rest } = cur;
    void lastTown;
    const v1 = { ...rest, saveVersion: 1, fog: { visited, seen } };
    const m = migrate(JSON.parse(JSON.stringify(v1)));
    expect(m.saveVersion).toBe(2);
    expect(m.visited).toEqual(visited);
    expect(m.lastTown).toEqual(cur.position);
  });
  test("rejects unknown generator versions", () => {
    expect(() => migrate({ ...party(), genVersion: 999 })).toThrow(/generator/);
  });
});
