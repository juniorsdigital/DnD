import { describe, expect, test } from "vitest";
import { rngFor } from "../src/core/rng";
import { roll, d20, combineAdv } from "../src/core/dice";

describe("rng", () => {
  test("same parts -> same stream", () => {
    const a = rngFor("seed", "loot", 3, -4), b = rngFor("seed", "loot", 3, -4);
    for (let i = 0; i < 100; i++) expect(a.u32()).toBe(b.u32());
  });
  test("different subsystem -> different stream", () => {
    expect(rngFor("seed", "loot", 0, 0).u32()).not.toBe(rngFor("seed", "terrain", 0, 0).u32());
  });
  test("golden values (cross-platform lock)", () => {
    const r = rngFor("wolf-ember-42", "golden");
    expect([r.u32(), r.u32(), r.u32()]).toMatchInlineSnapshot(`
      [
        3184441360,
        4239568917,
        3589850830,
      ]
    `);
  });
  test("int stays in range and covers it", () => {
    const r = rngFor("x");
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = r.int(1, 6);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });
});

describe("dice", () => {
  test("parses expressions", () => {
    const r = roll(rngFor("d"), "2d6+3");
    expect(r.rolls).toHaveLength(2);
    expect(r.total).toBe(r.rolls[0] + r.rolls[1] + 3);
    expect(roll(rngFor("d"), "d20").rolls).toHaveLength(1);
    expect(roll(rngFor("d"), "1d8+1d6-1").rolls).toHaveLength(2);
    expect(() => roll(rngFor("d"), "2x6")).toThrow();
  });
  test("advantage picks the higher die", () => {
    const r = d20(rngFor("adv"), 0, "adv");
    expect(r.natural).toBe(Math.max(...r.dice));
    expect(combineAdv(true, true)).toBe("none");
  });
});
