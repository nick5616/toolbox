/** MIDI as Jam reads it. Pure: bytes in, messages out. */

export interface Msg {
  kind: "cc" | "note" | "bend" | "rt";
  /** 1..16 (0 for real-time). */
  ch: number;
  /** Controller or note number; the status byte for real-time; 0 for bend. */
  num: number;
  /** 0..127, velocity 0 = note off; 0..16383 for bend. */
  value: number;
}

const DATA_BYTES: Record<number, number> = { 0x8: 2, 0x9: 2, 0xa: 2, 0xb: 2, 0xc: 1, 0xd: 1, 0xe: 2 };

/**
 * Web MIDI should hand over one whole message at a time, but drivers have been
 * known to pack several into one event, to rely on running status across events
 * and to slip clock bytes into the middle of a message. One parser per port.
 */
export function createParser(): (data: Uint8Array | ArrayLike<number>) => Msg[] {
  let status = 0;
  let got: number[] = [];
  let sysex = false;
  return (data) => {
    const out: Msg[] = [];
    for (let i = 0; i < data.length; i++) {
      const b = data[i]! & 0xff;
      if (b >= 0xf8) {
        // real-time: may arrive anywhere and disturbs nothing
        if (b === 0xfa || b === 0xfb || b === 0xfc) out.push({ kind: "rt", ch: 0, num: b, value: 127 });
        continue;
      }
      if (b >= 0x80) {
        got = [];
        sysex = b === 0xf0;
        status = b < 0xf0 ? b : 0;
        continue;
      }
      if (sysex || !status) continue;
      got.push(b);
      const type = status >> 4;
      if (got.length < (DATA_BYTES[type] ?? 2)) continue;
      const [a = 0, c = 0] = got;
      got = [];
      const ch = (status & 0x0f) + 1;
      if (type === 0x9) out.push({ kind: "note", ch, num: a, value: c });
      else if (type === 0x8) out.push({ kind: "note", ch, num: a, value: 0 });
      else if (type === 0xb) out.push({ kind: "cc", ch, num: a, value: c });
      else if (type === 0xe) out.push({ kind: "bend", ch, num: 0, value: a | (c << 7) });
    }
    return out;
  };
}

/**
 * A port's name without what the operating system adds to it, so a binding
 * still finds its controller: Windows' "2- " and "MIDIIN2 (…)", and the
 * " MIDI" / " DAW" that names one of a controller's two interfaces.
 */
export function deviceName(raw: string): string {
  let n = raw.trim();
  const wrapped = /^MIDI(?:IN|OUT)\d+\s*\((.*)\)$/i.exec(n);
  if (wrapped) n = wrapped[1]!;
  return n
    .replace(/^\d+-\s*/, "")
    .replace(/\s+(?:MIDI|DAW)(?:\s+(?:In|Out|Port))?(?:\s+\d+)?$/i, "")
    .trim()
    .toLowerCase();
}

/** How a binding names a message: "cc:21:1" (kind, number, channel; channel 0 = any). */
export const messageKey = (m: Pick<Msg, "kind" | "num" | "ch">, ch = m.ch): string => `${m.kind}:${m.num}:${ch}`;

export interface MessageRef {
  kind: "cc" | "cc14" | "note" | "bend" | "rt";
  num: number;
  ch: number;
}

export function parseKey(key: string): MessageRef | null {
  const [kind, num, ch] = key.split(":");
  if (kind !== "cc" && kind !== "cc14" && kind !== "note" && kind !== "bend" && kind !== "rt") return null;
  const n = Number(num);
  const c = Number(ch);
  return Number.isInteger(n) && Number.isInteger(c) ? { kind, num: n, ch: c } : null;
}

/** "Knob CC 21", "Pad note 36 (ch 10)". */
export function sayMessage(key: string): string {
  const m = parseKey(key);
  if (!m) return key;
  const ch = m.ch ? ` (ch ${m.ch})` : "";
  if (m.kind === "bend") return `Pitch strip${ch}`;
  if (m.kind === "rt") return m.num === 0xfc ? "Stop button" : "Play button";
  if (m.kind === "note") return `Pad or key, note ${m.num}${ch}`;
  return `CC ${m.num}${m.kind === "cc14" ? " (fine)" : ""}${ch}`;
}
