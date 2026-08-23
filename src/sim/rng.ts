/**
 * Seeded pseudo-random number generation.
 *
 * Every stochastic draw in the simulator goes through one of these streams so a
 * given (scenario, seed) pair reproduces bit-for-bit. Separate named streams are
 * used for population synthesis vs. event-time draws so that changing, say, the
 * DR override probability does not reshuffle the entire customer population.
 */

/** mulberry32 — small, fast, good enough equidistribution for Monte-Carlo load work. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash, used to derive independent stream seeds from a label. */
export function hashString(s: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class Rng {
  private next: () => number;
  private spare: number | null = null;

  constructor(seed: number, stream = 'default') {
    this.next = mulberry32((seed ^ hashString(stream)) >>> 0);
  }

  /** Uniform on [0, 1). */
  uniform(): number {
    return this.next();
  }

  /** Uniform on [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Standard normal via Box-Muller with a cached spare. */
  normal(mean = 0, sd = 1): number {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return mean + sd * v;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return mean + sd * u * mul;
  }

  /** Normal truncated to [lo, hi] by resampling (bounded retries, then clamp). */
  normalClamped(mean: number, sd: number, lo: number, hi: number): number {
    for (let i = 0; i < 8; i++) {
      const x = this.normal(mean, sd);
      if (x >= lo && x <= hi) return x;
    }
    return Math.min(hi, Math.max(lo, this.normal(mean, sd)));
  }

  /** Lognormal parameterised by the median of the distribution and sigma of ln(x). */
  lognormal(median: number, sigma: number): number {
    return median * Math.exp(sigma * this.normal(0, 1));
  }

  /** Bernoulli trial. */
  bool(p: number): boolean {
    return this.next() < p;
  }

  /** Pick an index from a weight vector (weights need not be normalised). */
  weightedIndex(weights: number[]): number {
    let total = 0;
    for (const w of weights) total += w;
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) return i;
    }
    return weights.length - 1;
  }

  pick<T>(items: T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }
}

export const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x;

/**
 * Linear interpolation of a 24-point hourly shape onto an arbitrary hour-of-day.
 * The hour is wrapped with a true modulo so negative inputs — which occur once
 * per-agent shape shifts are applied near midnight — wrap to the end of the day
 * rather than indexing off the front of the array.
 */
export function interpHourly(shape: number[], hourOfDay: number): number {
  const n = shape.length;
  const wrapped = ((hourOfDay % 24) + 24) % 24;
  const x = (wrapped / 24) * n;
  const i0 = Math.floor(x) % n;
  const i1 = (i0 + 1) % n;
  const f = x - Math.floor(x);
  return shape[i0] * (1 - f) + shape[i1] * f;
}
