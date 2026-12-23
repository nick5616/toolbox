import { describe, expect, it } from "vitest";
import { Hands, quantise, zoneAt } from "./hands";

const mesh = { heart: { x: 500, y: 250, r: 40 }, bounds: { x0: 380, y0: 150, x1: 620, y1: 400 }, light: { x: 500, y: 260, r: 120, color: [1, 1, 1] as [number, number, number], power: 1 } };
const run = (h: Hands, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) h.step(1 / 60, 120);
};

describe("where you grab", () => {
  it("names the place", () => {
    expect(zoneAt(mesh, 500, 250)).toBe("heart");
    expect(zoneAt(mesh, 500, 165)).toBe("crown");
    expect(zoneAt(mesh, 395, 280)).toBe("left");
    expect(zoneAt(mesh, 610, 280)).toBe("right");
    expect(zoneAt(mesh, 500, 395)).toBe("tail");
    expect(zoneAt(mesh, 40, 40)).toBe("water");
  });
});

describe("hands", () => {
  it("lifting the crown floats it, and letting go asks for the drop", () => {
    const h = new Hands();
    h.down(1, 500, 165, "crown");
    h.move(1, 500, 60);
    run(h, 0.6);
    expect(h.value.lift).toBeGreaterThan(0.6);
    expect(h.y).toBeLessThan(-0.4);
    expect(h.up(1).drop).toBeGreaterThan(0.6);
  });
  it("a flank pushed in squeezes, pulled out stretches, and it pushes back when let go", () => {
    const h = new Hands();
    h.down(1, 395, 280, "left");
    h.move(1, 480, 280);
    run(h, 0.6);
    expect(h.value.squeeze).toBeGreaterThan(0.6);
    expect(h.value.stretch).toBe(0);
    h.up(1);
    run(h, 1.5);
    expect(h.value.squeeze).toBe(0);
    h.down(2, 610, 280, "right");
    h.move(2, 780, 280);
    run(h, 0.6);
    expect(h.value.stretch).toBeGreaterThan(0.6);
  });
  it("springs overshoot: it has mass", () => {
    const h = new Hands();
    h.down(1, 500, 250, "heart");
    h.move(1, 590, 250); // half way apart
    let top = 0;
    for (let i = 0; i < 90; i++) {
      h.step(1 / 60, 120);
      top = Math.max(top, h.value.apart);
    }
    expect(top).toBeGreaterThan(h.value.apart + 0.02);
    expect(h.value.apart).toBeCloseTo(0.5, 1);
  });
  it("waggling shakes", () => {
    const h = new Hands();
    h.down(1, 500, 165, "crown");
    for (let i = 0; i < 8; i++) {
      h.move(1, 500 + (i % 2 ? 40 : -40), 165);
      run(h, 0.05);
    }
    expect(h.value.shake).toBeGreaterThan(0.3);
    expect(h.value.lift).toBeLessThan(0.3);
  });
  it("two hands: together squeezes, apart from the heart splits voice and band", () => {
    const h = new Hands();
    h.down(1, 390, 280, "left");
    h.down(2, 610, 280, "right");
    h.move(1, 450, 280);
    h.move(2, 550, 280);
    run(h, 0.6);
    expect(h.value.squeeze).toBeGreaterThan(0.6);
    h.up(1);
    h.up(2);
    run(h, 1.5);
    h.down(3, 495, 250, "heart");
    h.down(4, 560, 250, "crown");
    h.move(3, 300, 200);
    h.move(4, 700, 250);
    run(h, 0.6);
    expect(h.value.apart).toBeGreaterThan(0.8);
    expect(h.voiceDb).toBeGreaterThan(1);
    expect(h.bandDb).toBe(0);
  });
  it("keys hold, shift latches, and a click is only a click", () => {
    const h = new Hands();
    h.key("squeeze", true);
    run(h, 0.5);
    expect(h.value.squeeze).toBeGreaterThan(0.7);
    h.key("squeeze", false);
    h.key("apart", true, true);
    run(h, 1.5);
    expect(h.value.squeeze).toBe(0);
    expect(h.value.apart).toBeGreaterThan(0.9);
    h.down(1, 500, 250, "heart");
    expect(h.up(1).tap).toEqual({ x: 500, y: 250 });
    h.reset();
    run(h, 0.5);
    expect(h.value.apart).toBe(0);
    expect(quantise(0.123456)).toBe(0.12);
  });
  it("hangs until the downbeat, then lands at once", () => {
    const h = new Hands();
    h.hanging = 0.8;
    run(h, 0.8);
    expect(h.value.lift).toBeGreaterThan(0.7);
    h.land();
    expect(h.value.lift).toBe(0);
  });
});
