/** Controllers against a fake MIDIAccess: what arrives, what Learn makes of it, and what moves. */
import { describe, expect, it } from "vitest";
import type { Jam } from "@/lib/api";
import { Midi, type AccessLike, type Port } from "./access";
import { Learner, relativeDelta } from "./learn";
import { createParser, deviceName, type Msg } from "./midi";
import { ENCODERS, isLaunchkeyMini, launchkeyBindings } from "./preset";
import { Router, type Host, type Waiting } from "./router";

const cc = (num: number, value: number, ch = 1): Msg => ({ kind: "cc", ch, num, value });
const note = (num: number, value: number, ch = 10): Msg => ({ kind: "note", ch, num, value });
const bind = (message: string, control: string, target: string, mode: string, device = "pad box"): Jam.Binding => ({ id: `${message}-${control}-${target}`, device, message, control, target, mode });

describe("bytes", () => {
  it("reads running status, packed events, clock bytes in the middle and note-on 0 as off", () => {
    const parse = createParser();
    expect(parse([0xb0, 21, 10, 21, 11])).toEqual([cc(21, 10), cc(21, 11)]);
    // the status is remembered into the next event
    expect(parse([21, 12])).toEqual([cc(21, 12)]);
    expect(parse([0x99, 36, 0xf8, 100, 0x99, 36, 0])).toEqual([note(36, 100), note(36, 0)]);
    expect(parse([0x89, 36, 64])).toEqual([note(36, 0)]);
    expect(parse([0xe0, 0, 64])).toEqual([{ kind: "bend", ch: 1, num: 0, value: 8192 }]);
    expect(parse([0xfa, 0xfc]).map((m) => m.num)).toEqual([0xfa, 0xfc]);
  });
  it("swallows SysEx and data with no status", () => {
    const parse = createParser();
    expect(parse([5, 6, 0xf0, 0, 0x20, 0x29, 0xf7, 7, 8])).toEqual([]);
    expect(parse([0xc0, 3, 0xb0, 1, 2])).toEqual([cc(1, 2)]);
  });
  it("names a device the same however the system dresses it", () => {
    for (const raw of ["Launchkey Mini MK4 25 MIDI", "2- Launchkey Mini MK4 25", "MIDIIN2 (Launchkey Mini MK4 25)", "Launchkey Mini MK4 25 DAW", "Launchkey Mini MK4 25 MIDI In"]) expect(deviceName(raw)).toBe("launchkey mini mk4 25");
    expect(isLaunchkeyMini("launchkey mini mk4 37")).toBe(true);
    expect(isLaunchkeyMini("launchkey mk4 49")).toBe(false);
  });
});

describe("learn", () => {
  const feed = (msgs: Msg[], gap = 30, momentary = false) => {
    const l = new Learner({ momentary });
    let t = 0;
    for (const m of msgs) l.push(m, (t += gap));
    return { l, t };
  };
  it("hears a knob as absolute, but not one that only trembles", () => {
    const k = feed([cc(21, 40), cc(21, 44), cc(21, 51)]);
    expect(k.l.result(k.t)).toBeNull();
    expect(k.l.result(k.t + 500)).toEqual({ message: "cc:21:1", mode: "absolute" });
    const j = feed([cc(21, 63), cc(21, 64), cc(21, 63), cc(21, 64)]);
    expect(j.l.result(j.t + 1000)).toBeNull();
  });
  it("hears an encoder as relative, in either dialect", () => {
    for (const values of [[1, 1, 2], [127, 127, 127], [65, 65, 65], [63, 63]]) {
      const e = feed(values.map((v) => cc(30, v)));
      expect(e.l.result(e.t), String(values)).toEqual({ message: "cc:30:1", mode: "relative" });
    }
    expect([1, 3, 127, 65, 63].map(relativeDelta)).toEqual([1, 3, -1, 1, -1]);
  });
  it("tells a tap from a hold", () => {
    const tap = feed([note(36, 100), note(36, 0)], 80);
    expect(tap.l.result(tap.t)?.mode).toBe("toggle");
    const hold = feed([note(36, 100)]);
    expect(hold.l.result(hold.t + 100)).toBeNull();
    expect(hold.l.result(hold.t + 600)?.mode).toBe("hold");
    const momentary = feed([note(36, 100)], 30, true);
    expect(momentary.l.result(momentary.t)?.mode).toBe("hold");
    const button = feed([cc(40, 127), cc(40, 0)], 50);
    expect(button.l.result(button.t)?.mode).toBe("toggle");
  });
  it("pairs a fine knob and ignores a release left over", () => {
    const fine = feed([cc(7, 60), cc(39, 3), cc(7, 61), cc(39, 90), cc(7, 66), cc(39, 1)]);
    expect(fine.l.result(fine.t + 500)).toEqual({ message: "cc14:7:1", mode: "absolute" });
    const l = new Learner();
    l.push(note(36, 0), 1);
    expect(l.started).toBe(false);
  });
});

/** A board of numbers. */
function fakeBoard() {
  const at = new Map<string, number>();
  const log: string[] = [];
  const key = (t: string, c: string) => `${t}/${c}`;
  const host: Host = {
    norm: (t, c) => (t === "c9" ? null : (at.get(key(t, c)) ?? 0.5)),
    set: (t, c, n) => {
      at.set(key(t, c), n);
      log.push(`${key(t, c)}=${n.toFixed(2)}`);
    },
    step: () => 0,
    toggle: (t, c) => void log.push(`toggle ${key(t, c)}`),
    engage: (t, c, on) => void log.push(`${on ? "hold" : "let go"} ${key(t, c)}`),
    isAction: (c) => c.startsWith("act:"),
  };
  return { at, log, host };
}

describe("router", () => {
  it("never jumps: a knob takes over only once it reaches the control", () => {
    const b = fakeBoard();
    const waiting: Array<Waiting | null> = [];
    const r = new Router(b.host, (_, w) => waiting.push(w));
    r.setBindings([bind("cc:21:0", "gain", "c1", "absolute")]);
    r.handle("pad box", cc(21, 5), 0);
    r.handle("pad box", cc(21, 30), 10);
    expect(b.log).toEqual([]);
    expect(waiting.at(-1)?.want).toBe(0.5);
    // crossing it
    r.handle("pad box", cc(21, 90), 20);
    expect(b.log).toEqual([`c1/gain=${(90 / 127).toFixed(2)}`]);
    // the mouse moves it: the knob has to catch up again
    b.at.set("c1/gain", 0.1);
    b.log.length = 0;
    r.handle("pad box", cc(21, 95), 30);
    expect(b.log).toEqual([]);
    r.handle("pad box", cc(21, 13), 40);
    expect(b.log).toEqual([`c1/gain=${(13 / 127).toFixed(2)}`]);
  });
  it("ignores a trembling pot once it has hold, but not a real reversal", () => {
    const b = fakeBoard();
    const r = new Router(b.host);
    r.setBindings([bind("cc:21:0", "gain", "c1", "absolute")]);
    for (const v of [64, 66, 70]) r.handle("pad box", cc(21, v), v);
    b.log.length = 0;
    for (const v of [69, 70, 69, 70]) r.handle("pad box", cc(21, v), 100 + v);
    expect(b.log.every((l) => l === `c1/gain=${(70 / 127).toFixed(2)}`)).toBe(true);
    b.log.length = 0;
    r.handle("pad box", cc(21, 60), 500);
    expect(b.log).toEqual([`c1/gain=${(60 / 127).toFixed(2)}`]);
  });
  it("reads 14 bits, encoders, taps and holds", () => {
    const b = fakeBoard();
    const r = new Router(b.host);
    r.setBindings([bind("cc14:7:1", "filter", "master", "absolute"), bind("cc:30:0", "eq.low", "c1", "relative"), bind("note:36:10", "mute", "c1", "toggle"), bind("note:48:10", "freeze.hold", "master", "hold"), bind("note:44:10", "act:panic", "master", "hold")]);
    r.handle("pad box", cc(7, 64), 1);
    r.handle("pad box", cc(39, 0), 2);
    expect(b.at.get("master/filter")).toBeCloseTo((64 << 7) / 16383, 5);
    r.handle("pad box", cc(30, 1), 3);
    r.handle("pad box", cc(30, 127), 10);
    r.handle("pad box", cc(30, 127), 17);
    expect(b.at.get("c1/eq.low")).toBeCloseTo(0.5 - 1 / 127, 5);
    b.log.length = 0;
    for (const v of [100, 0]) r.handle("pad box", note(36, v), 20 + v);
    for (const v of [100, 0]) r.handle("pad box", note(48, v), 200 + v);
    for (const v of [100, 0]) r.handle("pad box", note(44, v), 400 + v);
    expect(b.log).toEqual(["toggle c1/mute", "hold master/freeze.hold", "let go master/freeze.hold", "toggle master/act:panic"]);
  });
  it("lets go of what was held when the controller is unplugged, and takes over afresh after", () => {
    const b = fakeBoard();
    const r = new Router(b.host);
    r.setBindings([bind("note:48:10", "freeze.hold", "master", "hold"), bind("cc:21:0", "gain", "c1", "absolute")]);
    r.handle("pad box", cc(21, 64), 1);
    r.handle("pad box", note(48, 90), 2);
    b.log.length = 0;
    r.release("another");
    expect(b.log).toEqual([]);
    r.release("pad box");
    expect(b.log).toEqual(["let go master/freeze.hold"]);
    b.log.length = 0;
    r.handle("pad box", cc(21, 2), 3);
    expect(b.log).toEqual([]);
  });
  it("hears one message once from a controller's two ports, and only its own device", () => {
    const b = fakeBoard();
    const r = new Router(b.host);
    r.setBindings([bind("note:36:10", "mute", "c1", "toggle", "lk"), bind("note:37:10", "mute", "c2", "toggle", "")]);
    r.handle("lk", note(36, 90), 1, "port1");
    r.handle("lk", note(36, 90), 2, "port2");
    r.handle("other", note(36, 90), 30, "port3");
    r.handle("other", note(37, 90), 31, "port3");
    expect(b.log).toEqual(["toggle c1/mute", "toggle c2/mute"]);
  });
});

type FakeInput = { id: string; name: string; state: string; onmidimessage: ((e: { data: Uint8Array | null }) => void) | null };
function fakeAccess(...inputs: FakeInput[]) {
  const map = new Map(inputs.map((i) => [i.id, i]));
  const access: AccessLike = { inputs: { forEach: (cb) => map.forEach((i) => cb(i)) }, onstatechange: null };
  return { access, map };
}
const input = (id: string, name: string): FakeInput => ({ id, name, state: "connected", onmidimessage: null });

describe("access", () => {
  const events = () => {
    const got: string[] = [];
    let ports: Port[] = [];
    return { got, ports: () => ports, e: { message: (d: string, m: Msg) => void got.push(`${d} ${m.kind} ${m.num}`), ports: (p: Port[]) => (ports = p), gone: (d: string) => void got.push(`gone ${d}`) } };
  };
  it("asks without SysEx, follows plugging and unplugging, and says who left", async () => {
    const a = fakeAccess(input("1", "Launchkey Mini MK4 25 MIDI"));
    const asked: unknown[] = [];
    const ev = events();
    const midi = new Midi(ev.e, () => (o) => {
      asked.push(o);
      return Promise.resolve(a.access);
    });
    expect(await midi.connect(true)).toBe("on");
    expect(asked).toEqual([{ sysex: false }]);
    a.map.get("1")!.onmidimessage!({ data: new Uint8Array([0xb0, 21, 3]) });
    const second = input("2", "MIDIIN2 (Launchkey Mini MK4 25)");
    a.map.set("2", second);
    a.access.onstatechange!({});
    expect(ev.ports()).toHaveLength(2);
    second.state = "disconnected";
    a.access.onstatechange!({});
    expect(ev.got).toEqual(["launchkey mini mk4 25 cc 21"]);
    a.map.delete("1");
    a.access.onstatechange!({});
    expect(ev.got.at(-1)).toBe("gone launchkey mini mk4 25");
    expect(ev.ports()).toEqual([]);
  });
  it("says why there is none", async () => {
    const ev = events();
    expect(await new Midi(ev.e, () => null).connect(true)).toBe("unsupported");
    expect(await new Midi(ev.e, () => () => Promise.reject(new DOMException("no", "SecurityError"))).connect(true)).toBe("denied");
    let asked = false;
    expect(await new Midi(ev.e, () => () => ((asked = true), Promise.resolve(fakeAccess().access))).connect(false)).toBe("popout");
    expect(asked).toBe(false);
  });
});

describe("the Launchkey layout", () => {
  it("holds one thing per message, knobs on the eight channels", () => {
    const list = launchkeyBindings("launchkey mini mk4 25");
    expect(new Set(list.map((b) => b.message)).size).toBe(list.length);
    expect(ENCODERS.map((n) => list.find((b) => b.message === `cc:${n}:0`)?.target)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"]);
  });
});
