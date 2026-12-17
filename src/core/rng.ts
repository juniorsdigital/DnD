// Deterministic, seedable randomness. Integer math only (Math.imul, >>> 0) so every
// browser/engine produces bit-identical streams. Never use Math.random() for game logic.

/** cyrb128: string -> four 32-bit hash words. */
export function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** Fast integer hash for noise lattices: (seedWord, a, b, salt) -> uint32. */
export function hash32(seedWord: number, a: number, b: number, salt = 0): number {
  let h = (seedWord ^ Math.imul(salt | 0, 0x27d4eb2d)) >>> 0;
  h = Math.imul(h ^ (a | 0), 0x85ebca6b);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h ^ (b | 0), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x165667b1);
  return (h ^ (h >>> 15)) >>> 0;
}

export interface Rng {
  /** Next raw uint32. */
  u32(): number;
  /** Integer in [min, max] inclusive. Range must be < 2^21. */
  int(min: number, max: number): number;
  /** True with probability pct/100 (pct integer 0..100). */
  chance(pct: number): boolean;
  pick<T>(arr: readonly T[]): T;
  /** Weighted pick from [item, integerWeight] pairs. */
  weighted<T>(table: readonly (readonly [T, number])[]): T;
}

/** sfc32: small fast counter PRNG, 128-bit state. */
export function sfc32(a: number, b: number, c: number, d: number): Rng {
  a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
  const u32 = (): number => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) >>> 0;
    return t;
  };
  for (let i = 0; i < 12; i++) u32(); // warm up
  const int = (min: number, max: number): number => {
    const n = max - min + 1;
    // u32 * n is exact in a double while n < 2^21; division by 2^32 is exact.
    return min + Math.floor((u32() * n) / 4294967296);
  };
  return {
    u32,
    int,
    chance: (pct) => int(1, 100) <= pct,
    pick: (arr) => arr[int(0, arr.length - 1)],
    weighted: (table) => {
      let total = 0;
      for (const [, w] of table) total += w;
      let r = int(1, total);
      for (const [item, w] of table) {
        r -= w;
        if (r <= 0) return item;
      }
      return table[table.length - 1][0];
    },
  };
}

/** Derive an independent stream from any list of parts, e.g. rngFor(seed, "loot", x, y). */
export function rngFor(...parts: (string | number)[]): Rng {
  const [a, b, c, d] = cyrb128(parts.join("\u241f"));
  return sfc32(a, b, c, d);
}

/** Stable 32-bit word for a seed (used by noise lattices). */
export function seedWord(seed: string, stream: string): number {
  return cyrb128(seed + "\u241f" + stream)[0];
}

/** Hex digest of any string; used for golden tests and state hashes. */
export function digest(str: string): string {
  return cyrb128(str).map((n) => n.toString(16).padStart(8, "0")).join("");
}
