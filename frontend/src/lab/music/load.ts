/** Stems from a file picker or `?stems=url,url,…`; the kind comes from the file name. */
import { buildSong } from "./analyse";
import { createPlayer, type Player } from "./player";
import { demoSong, type Song, type StemKind } from "./song";
import { seedOf } from "@/blocks/looks/common/rand";

export function kindOf(name: string): StemKind {
  const n = name.toLowerCase();
  if (/vocal|voice|vox/.test(n)) return "vocals";
  if (/drum|perc|beat/.test(n)) return "drums";
  if (/bass/.test(n)) return "bass";
  return "other";
}

export function demo(name?: string, seed?: number): { song: Song; player: Player } {
  const song = demoSong(name, seed);
  return { song, player: createPlayer([], new Map(), (240 / song.bpm) * song.bars, null) };
}

export async function loadStems(sources: { name: string; data: () => Promise<ArrayBuffer> }[], title: string): Promise<{ song: Song; player: Player }> {
  const ac = new AudioContext();
  const buffers = new Map<StemKind, AudioBuffer>();
  for (const s of sources) buffers.set(kindOf(s.name), await ac.decodeAudioData(await s.data()));
  const parts = [...buffers].map(([kind, b]) => {
    const mono = new Float32Array(b.length);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) mono[i] = (mono[i] as number) + (d[i] as number) / b.numberOfChannels;
    }
    return { kind, mono, sr: b.sampleRate };
  });
  const song = buildSong(title, parts, seedOf(title));
  const duration = Math.max(...[...buffers.values()].map((b) => b.duration));
  return { song, player: createPlayer([...buffers.keys()], buffers, duration, ac) };
}

export const fromUrls = (urls: string[], title: string) =>
  loadStems(
    urls.map((u) => ({
      name: u.split("/").pop() ?? u,
      data: async () => {
        const r = await fetch(u);
        if (!r.ok) throw new Error(`${r.status} ${u}`);
        return r.arrayBuffer();
      },
    })),
    title,
  );
