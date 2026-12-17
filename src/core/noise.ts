import { hash32 } from "./rng";

// Integer value noise. All interpolation is fixed-point integer math so the
// result (and every branch taken on it) is identical on every platform.

const floorDiv = (a: number, b: number) => Math.floor(a / b);
const mod = (a: number, b: number) => ((a % b) + b) % b;

/** Smoothstep in 8.8 fixed point: t in [0,256] -> [0,256]. */
function smooth(t: number): number {
  return (t * t * (768 - 2 * t)) >> 16;
}

function lerp(a: number, b: number, t: number): number {
  return a + (((b - a) * t) >> 8);
}

/** One octave. cell must divide 256. Returns 0..65535. */
function octave(word: number, salt: number, x: number, y: number, cell: number): number {
  const ix = floorDiv(x, cell), iy = floorDiv(y, cell);
  const scale = 256 / cell;
  const tx = smooth(mod(x, cell) * scale), ty = smooth(mod(y, cell) * scale);
  const v = (i: number, j: number) => hash32(word, ix + i, iy + j, salt) & 0xffff;
  const top = lerp(v(0, 0), v(1, 0), tx);
  const bot = lerp(v(0, 1), v(1, 1), tx);
  return lerp(top, bot, ty);
}

/** Fractal value noise, 0..65535. Low frequency first; weights sum to 8. */
export function fbm(word: number, salt: number, x: number, y: number): number {
  return (
    (octave(word, salt, x, y, 16) * 5 + octave(word, salt + 1, x, y, 8) * 2 + octave(word, salt + 2, x, y, 4)) >> 3
  );
}
