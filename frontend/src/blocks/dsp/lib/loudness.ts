/** K-weighting (ITU-R BS.1770): the ear's rough idea of loudness. One per channel. */
import { Biquad } from "./filters";

export class KWeight {
  private shelf = new Biquad();
  private hp = new Biquad();
  constructor(sampleRate: number) {
    this.shelf.set("highshelf", sampleRate, 1650, Math.SQRT1_2, 4);
    this.hp.set("highpass", sampleRate, 60, 0.5);
  }
  tick(x: number): number {
    return this.hp.tick(this.shelf.tick(x));
  }
  reset(): void {
    this.shelf.reset();
    this.hp.reset();
  }
}
