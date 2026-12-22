/** The click track, computed: two short sines as WAV bytes the engine can fetch. */
const RATE = 44100;

function wav(freq: number, amp: number): ArrayBuffer {
  const n = Math.round(RATE * 0.03);
  const b = new ArrayBuffer(44 + n * 2);
  const v = new DataView(b);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(32767 * amp * Math.sin((2 * Math.PI * freq * i) / RATE) * Math.exp(-i / (RATE * 0.006))), true);
  return b;
}

export const CLICK_DOWN = "builtin:click-down";
export const CLICK = "builtin:click";

const made = new Map<string, string>();

export function clickUrl(path: string): string | null {
  if (path !== CLICK && path !== CLICK_DOWN) return null;
  let url = made.get(path);
  if (!url) made.set(path, (url = URL.createObjectURL(new Blob([wav(path === CLICK_DOWN ? 1760 : 1175, 0.6)], { type: "audio/wav" }))));
  return url;
}
