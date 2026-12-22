/** Seeded numbers for Surprise me: the same seed always gives the same surprise. */
export function seeded(seed: number) {
  let a = (seed >>> 0) ^ 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    between: (lo: number, hi: number) => lo + (hi - lo) * next(),
    logBetween: (lo: number, hi: number) => lo * (hi / lo) ** next(),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length) % list.length]!,
  };
}
