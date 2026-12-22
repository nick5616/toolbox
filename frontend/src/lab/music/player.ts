/** Four stems, plain Web Audio. Without buffers it is a silent clock, so demo data still walks. */
import type { StemKind } from "./song";

export interface Levels {
  rms: number;
  low: number;
  high: number;
}

interface Chain {
  kind: StemKind;
  buffer: AudioBuffer | null;
  input: GainNode;
  lp: BiquadFilterNode;
  hp: BiquadFilterNode;
  gain: GainNode;
  an: AnalyserNode;
  data: Float32Array<ArrayBuffer>;
  level: number;
  muted: boolean;
  src: AudioBufferSourceNode | null;
}

export function createPlayer(kinds: StemKind[], buffers: Map<StemKind, AudioBuffer>, duration: number, ac: AudioContext | null) {
  const chains: Chain[] = [];
  const master = ac?.createGain() ?? null;
  if (ac && master) {
    const limit = ac.createDynamicsCompressor();
    limit.threshold.value = -3;
    limit.ratio.value = 16;
    limit.attack.value = 0.002;
    master.connect(limit).connect(ac.destination);
    for (const kind of kinds) {
      const input = ac.createGain();
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 20000;
      const hp = ac.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 20;
      const gain = ac.createGain();
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      an.smoothingTimeConstant = 0;
      input.connect(lp).connect(hp).connect(gain).connect(an).connect(master);
      chains.push({ kind, buffer: buffers.get(kind) ?? null, input, lp, hp, gain, an, data: new Float32Array(1024), level: 1, muted: false, src: null });
    }
  }
  let playing = false;
  let offset = 0;
  let started = 0;
  let rate = 1;
  const now = () => (ac ? ac.currentTime : performance.now() / 1000);
  const time = () => {
    if (!playing) return offset;
    const t = offset + (now() - started) * rate;
    return duration > 0 ? t % duration : t;
  };
  const stopSources = () => {
    for (const c of chains) {
      c.src?.stop();
      c.src?.disconnect();
      c.src = null;
    }
  };
  const start = () => {
    stopSources();
    started = now();
    if (!ac) return;
    for (const c of chains) {
      if (!c.buffer) continue;
      const s = ac.createBufferSource();
      s.buffer = c.buffer;
      s.loop = true;
      s.playbackRate.value = rate;
      s.connect(c.input);
      s.start(0, offset % c.buffer.duration);
      c.src = s;
    }
  };
  const apply = (c: Chain) => c.gain.gain.setTargetAtTime(c.muted ? 0 : c.level, now(), 0.02);
  const of = (kind: StemKind) => chains.find((c) => c.kind === kind);
  return {
    duration,
    get playing() {
      return playing;
    },
    time,
    play() {
      if (playing) return;
      void ac?.resume();
      playing = true;
      start();
    },
    pause() {
      offset = time();
      playing = false;
      stopSources();
    },
    seek(t: number) {
      offset = duration > 0 ? ((t % duration) + duration) % duration : Math.max(0, t);
      if (playing) start();
    },
    setRate(r: number) {
      offset = time();
      started = now();
      rate = r;
      for (const c of chains) c.src?.playbackRate.setTargetAtTime(r, now(), 0.05);
    },
    gain(kind: StemKind, v: number) {
      const c = of(kind);
      if (!c) return;
      c.level = v;
      apply(c);
    },
    mute(kind: StemKind, m: boolean) {
      const c = of(kind);
      if (!c) return;
      c.muted = m;
      apply(c);
    },
    /** 0..1: how far the low-pass is closed, and the high-pass opened. */
    filter(kind: StemKind, lowpass: number, highpass = 0) {
      const c = of(kind);
      if (!c) return;
      c.lp.frequency.setTargetAtTime(20000 * Math.pow(0.008, lowpass), now(), 0.03);
      c.hp.frequency.setTargetAtTime(20 * Math.pow(100, highpass), now(), 0.03);
    },
    /** What is sounding now; null without audio. */
    levels(kind: StemKind): Levels | null {
      const c = of(kind);
      if (!c?.buffer) return null;
      c.an.getFloatTimeDomainData(c.data);
      let s = 0;
      let h = 0;
      let l = 0;
      let lp = 0;
      let prev = 0;
      for (const v of c.data) {
        s += v * v;
        lp += 0.03 * (v - lp);
        l += lp * lp;
        h += (v - prev) * (v - prev);
        prev = v;
      }
      const n = c.data.length;
      return { rms: Math.min(1, Math.sqrt(s / n) * 4), low: Math.min(1, Math.sqrt(l / n) * 6), high: Math.min(1, Math.sqrt(h / n) * 8) };
    },
    dispose() {
      stopSources();
      void ac?.close();
    },
  };
}

export type Player = ReturnType<typeof createPlayer>;
