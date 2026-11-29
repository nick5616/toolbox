/** WAV (RIFF, PCM s16le) encode and header parsing for Flipbook sounds. */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** Frames (samples per channel). */
  frames: number;
  /** Byte offset of the PCM data. */
  dataOffset: number;
  dataBytes: number;
}

/** Float samples (-1..1, interleaved when stereo) → a s16le WAV. */
export function encodeWav(samples: Float32Array, sampleRate: number, channels: 1 | 2): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i] as number));
    v.setInt16(44 + i * 2, Math.round(x < 0 ? x * 32768 : x * 32767), true);
  }
  return out;
}

/** Validates RIFF/WAVE, the fmt chunk and the data chunk; throws on anything else. */
export function decodeWavHeader(bytes: Uint8Array): WavInfo {
  if (bytes.length < 12) throw new Error("not a WAV file: too short");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o] as number, bytes[o + 1] as number, bytes[o + 2] as number, bytes[o + 3] as number);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file: missing RIFF/WAVE");
  let fmt: { channels: number; sampleRate: number; bits: number } | null = null;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) throw new Error("bad WAV: fmt chunk");
      if (v.getUint16(body, true) !== 1) throw new Error("unsupported WAV: not PCM");
      fmt = { channels: v.getUint16(body + 2, true), sampleRate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === "data") {
      if (!fmt) throw new Error("bad WAV: data before fmt");
      if (fmt.channels < 1 || fmt.bits !== 16) throw new Error("unsupported WAV: need 16-bit PCM");
      const avail = Math.min(size, bytes.length - body);
      const frames = Math.floor(avail / (fmt.channels * 2));
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, bitsPerSample: fmt.bits, frames, dataOffset: body, dataBytes: avail };
    }
    o = body + size + (size & 1);
  }
  throw new Error(fmt ? "bad WAV: no data chunk" : "bad WAV: no fmt chunk");
}
