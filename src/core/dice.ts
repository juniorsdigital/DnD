import type { Rng } from "./rng";

export interface DiceResult {
  expr: string;
  rolls: number[];
  mod: number;
  total: number;
}

const TERM = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/gy;

/** roll(rng, "2d6+3") -> { total, rolls }. Supports sums like "1d8+1d6-1". */
export function roll(rng: Rng, expr: string): DiceResult {
  const src = expr.replace(/\s+/g, "").toLowerCase();
  if (!src) throw new Error("Empty dice expression");
  const rolls: number[] = [];
  let mod = 0;
  let total = 0;
  TERM.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    TERM.lastIndex = pos;
    const m = TERM.exec(src);
    if (!m || m.index !== pos) throw new Error(`Bad dice expression: ${expr}`);
    pos = TERM.lastIndex;
    if (m[3] !== undefined) {
      const sign = m[1] === "-" ? -1 : 1;
      const count = m[2] === "" ? 1 : parseInt(m[2], 10);
      const sides = parseInt(m[3], 10);
      if (count > 100 || sides < 1 || sides > 1000) throw new Error(`Dice out of range: ${expr}`);
      for (let i = 0; i < count; i++) {
        const r = rng.int(1, sides);
        rolls.push(r);
        total += sign * r;
      }
    } else {
      const v = (m[4] === "-" ? -1 : 1) * parseInt(m[5], 10);
      mod += v;
      total += v;
    }
  }
  return { expr, rolls, mod, total };
}

export type Advantage = "adv" | "dis" | "none";

export interface D20Result {
  natural: number;
  dice: number[];
  total: number;
  mode: Advantage;
}

/** Combine advantage sources: any adv + any dis cancels to none (5e rule). */
export function combineAdv(hasAdv: boolean, hasDis: boolean): Advantage {
  if (hasAdv && !hasDis) return "adv";
  if (hasDis && !hasAdv) return "dis";
  return "none";
}

export function d20(rng: Rng, bonus: number, mode: Advantage = "none"): D20Result {
  const a = rng.int(1, 20);
  if (mode === "none") return { natural: a, dice: [a], total: a + bonus, mode };
  const b = rng.int(1, 20);
  const natural = mode === "adv" ? Math.max(a, b) : Math.min(a, b);
  return { natural, dice: [a, b], total: natural + bonus, mode };
}

export function fmtD20(r: D20Result, bonus: number): string {
  const dice = r.dice.length > 1 ? `[${r.dice.join(",")}]${r.mode === "adv" ? "↑" : "↓"}` : `${r.natural}`;
  const b = bonus === 0 ? "" : bonus > 0 ? `+${bonus}` : `${bonus}`;
  return `d20 ${dice}${b} = ${r.total}`;
}
