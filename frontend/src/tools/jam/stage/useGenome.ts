/**
 * What the stems are made of (arrange.prepare's sound bodies and keys) and the
 * animal they grow into. Muting never changes the animal; adding a stem does.
 */
import { useEffect, useMemo, useState } from "react";
import { dnaFromBody, dnaFromName, grow, type BodyStemKind, type Genome, type SoundBodyData } from "@/blocks/looks/body";
import { ArrangeService } from "@/lib/api";
import { useJam, type Channel } from "../store";

export interface Heard {
  body: SoundBodyData & Record<string, unknown>;
  key: string;
  bpm: number;
}

export const kindOf = (role: string): BodyStemKind => (role === "drums" ? "drums" : role === "bass" ? "bass" : role.includes("vocal") ? "vocals" : role === "music" || role === "instrumental" ? "music" : "other");

const cache = new Map<string, Heard>();

export function useGenome(channels: Channel[]): { genome: Genome | null; heard: ReadonlyMap<string, Heard> } {
  const busy = useJam((j) => j.busy);
  const [stamp, setStamp] = useState(0);
  const paths = channels.map((c) => c.path).join("\n");

  useEffect(() => {
    let live = true;
    const missing = paths.split("\n").filter((p) => p && !cache.has(p));
    void (async () => {
      for (const path of missing) {
        try {
          const t = await ArrangeService.Track(path);
          if (t?.body) cache.set(path, { body: t.body as unknown as Heard["body"], key: t.key, bpm: t.grid.bpm });
        } catch {
          // it plays without having been listened to; its name grows it
        }
        if (live) setStamp((n) => n + 1);
      }
    })();
    return () => {
      live = false;
    };
  }, [paths, busy]);

  const genome = useMemo(() => {
    if (!channels.length || busy) return null;
    const stems = channels.map((c) => {
      const h = cache.get(c.path);
      return { id: c.id, kind: kindOf(c.role), dna: h ? dnaFromBody(h.body) : dnaFromName(c.name, kindOf(c.role), 1) };
    });
    // The song's key and tempo, from the part that knows its harmony best.
    const by = (role: string) => channels.find((c) => c.role === role && cache.get(c.path)?.key);
    const keyed = by("music") ?? by("bass") ?? channels.find((c) => cache.get(c.path)?.key);
    const bpm = channels.map((c) => cache.get(c.path)?.bpm ?? c.bpm).find((b) => b > 0) ?? 120;
    return grow(stems, { key: keyed ? cache.get(keyed.path)!.key : "", tempoBpm: bpm });
    // the heard cache is read at `stamp`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, channels.map((c) => c.role).join(), stamp, busy]);

  return { genome, heard: cache };
}
