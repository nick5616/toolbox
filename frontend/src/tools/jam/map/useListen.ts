/**
 * Listening back: the version is rendered once (the exposure develops as it
 * goes) and then played from anywhere. Cuts, edits and punch-ins are all in the
 * sound, because it is the sound an export would write.
 */
import { speakers } from "@/lib/volume";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { jamBoard } from "../store";
import { renderVersion } from "./render";

export interface Listen {
  playing: boolean;
  /** Where the playhead is, session ms (after cuts). */
  ms: number;
  /** 0..1 while rendering, else null. */
  developing: number | null;
  toggle: () => void;
  stop: () => void;
  seek: (ms: number) => void;
}

export function useListen(session: string, version: Jam.Version | null): Listen {
  const [playing, setPlaying] = useState(false);
  const [ms, setMs] = useState(0);
  const [developing, setDeveloping] = useState<number | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const cache = useRef<{ key: string; buffer: AudioBuffer } | null>(null);
  const job = useRef<AbortController | null>(null);
  const at = useRef(0); // ms
  const frame = useRef(0);

  const halt = useCallback(() => {
    cancelAnimationFrame(frame.current);
    const s = source.current;
    source.current = null;
    if (s) {
      s.onended = null;
      s.stop();
    }
    setPlaying(false);
  }, []);

  const stop = useCallback(() => {
    job.current?.abort();
    job.current = null;
    setDeveloping(null);
    halt();
  }, [halt]);

  useEffect(() => stop, [stop, session, version]);
  useEffect(
    () => () => {
      void ctx.current?.close();
      ctx.current = null;
    },
    [],
  );

  const start = useCallback(async () => {
    jamBoard().stop();
    const key = JSON.stringify([session, version]);
    try {
      ctx.current ??= new AudioContext({ sampleRate: 48000 });
      await ctx.current.resume();
      if (cache.current?.key !== key) {
        const abort = new AbortController();
        job.current = abort;
        setDeveloping(0);
        const r = await JamService.VersionPlan(session, version);
        const out = await renderVersion(r, { signal: abort.signal, onProgress: setDeveloping });
        if (abort.signal.aborted) return;
        const buffer = ctx.current.createBuffer(2, out.mix[0].length, out.sampleRate);
        buffer.copyToChannel(out.mix[0] as Float32Array<ArrayBuffer>, 0);
        buffer.copyToChannel(out.mix[1] as Float32Array<ArrayBuffer>, 1);
        cache.current = { key, buffer };
        setDeveloping(null);
      }
      const c = ctx.current;
      const s = c.createBufferSource();
      s.buffer = cache.current.buffer;
      s.connect(speakers(c));
      const length = s.buffer.duration * 1000;
      const from = at.current >= length - 50 ? 0 : at.current;
      const t0 = c.currentTime;
      s.start(0, from / 1000);
      source.current = s;
      setPlaying(true);
      const tick = () => {
        at.current = Math.min(length, from + (c.currentTime - t0) * 1000);
        setMs(at.current);
        frame.current = requestAnimationFrame(tick);
      };
      tick();
      s.onended = () => {
        at.current = 0;
        setMs(0);
        halt();
      };
    } catch (e) {
      setDeveloping(null);
      if ((e as Error).name !== "AbortError") toast({ title: `Couldn't play it back: ${toAppError(e).message}`, tone: "danger" });
    }
  }, [session, version, halt]);

  const toggle = useCallback(() => {
    if (source.current || developing !== null) stop();
    else void start();
  }, [developing, start, stop]);

  const seek = useCallback(
    (to: number) => {
      const was = !!source.current;
      halt();
      at.current = Math.max(0, to);
      setMs(at.current);
      if (was) void start();
    },
    [halt, start],
  );

  return { playing, ms, developing, toggle, stop, seek };
}
