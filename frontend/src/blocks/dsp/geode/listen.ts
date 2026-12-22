/**
 * When nothing says what the harmony is, Geode listens: 36 Goertzel filters
 * fold the input into twelve pitch classes, and the best major or minor triad
 * wins. Slow on purpose, so the crystals don't chatter.
 */
const LOW = 48;
const PITCHES = 36;
const WINDOW = 16384;

export class ChordEar {
  /** The chord it currently believes (MIDI, root first). */
  readonly chord: number[] = [50, 53, 57, 62];
  private readonly coef = new Float64Array(PITCHES);
  private readonly s1 = new Float64Array(PITCHES);
  private readonly s2 = new Float64Array(PITCHES);
  private readonly chroma = new Float64Array(12);
  private count = 0;
  private current = -1;

  constructor(sampleRate: number) {
    for (let i = 0; i < PITCHES; i++) this.coef[i] = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((LOW + i - 69) / 12)) / sampleRate);
  }

  push(v: number): void {
    const { coef, s1, s2 } = this;
    for (let i = 0; i < PITCHES; i++) {
      const s = v + coef[i]! * s1[i]! - s2[i]!;
      s2[i] = s1[i]!;
      s1[i] = s;
    }
    if (++this.count >= WINDOW) this.decide();
  }

  private decide(): void {
    let total = 0;
    for (let i = 0; i < PITCHES; i++) {
      const p = Math.sqrt(Math.max(0, this.s1[i]! ** 2 + this.s2[i]! ** 2 - this.coef[i]! * this.s1[i]! * this.s2[i]!)) / WINDOW;
      this.chroma[(LOW + i) % 12] = this.chroma[(LOW + i) % 12]! * 0.6 + p;
      total += p;
      this.s1[i] = this.s2[i] = 0;
    }
    this.count = 0;
    if (total < 0.004) return; // silence says nothing
    let best = this.current;
    let score = best < 0 ? 0 : this.score(best) * 1.12; // stay unless something is clearly better
    for (let k = 0; k < 24; k++) {
      const s = this.score(k);
      if (s > score) {
        score = s;
        best = k;
      }
    }
    if (best < 0 || best === this.current) return;
    this.current = best;
    const root = 48 + (best % 12);
    this.chord[0] = root;
    this.chord[1] = root + (best < 12 ? 4 : 3);
    this.chord[2] = root + 7;
    this.chord[3] = root + 12;
  }

  private score(k: number): number {
    const r = k % 12;
    const c = this.chroma;
    return c[r]! * 1.2 + c[(r + (k < 12 ? 4 : 3)) % 12]! + c[(r + 7) % 12]! * 0.9;
  }

  reset(): void {
    this.s1.fill(0);
    this.s2.fill(0);
    this.chroma.fill(0);
    this.count = 0;
    this.current = -1;
    this.chord[0] = 50;
    this.chord[1] = 53;
    this.chord[2] = 57;
    this.chord[3] = 62;
  }
}
