/** A loaded song as each renderer wants it. */
import type { InkPart, InkScene } from "@/blocks/looks/ink";
import type { PressGroup } from "@/blocks/looks/press";
import type { Song, Stem, StemKind } from "./song";

const PIGMENT: Record<StemKind, number> = { other: 0, bass: 2, drums: 5, vocals: 4 };
const ROLE: Record<StemKind, InkPart["role"]> = { other: "range", bass: "range", drums: "reeds", vocals: "thread" };

export function inkPart(s: Stem): InkPart {
  return { id: s.id, name: s.name, role: ROLE[s.kind], pigment: PIGMENT[s.kind], perBar: s.perBar, energy: s.energy, brightness: s.brightness, density: s.density, pitch: s.pitch };
}

/**
 * The picture of a whole song. The rest of the band is two ranges, as in the
 * approved scroll: how bright it is (far, blue) and how loud (nearer, green).
 */
export function inkScene(song: Song): InkScene {
  const parts: InkPart[] = [];
  for (const s of song.stems) {
    if (s.kind !== "other") {
      parts.push(inkPart(s));
      continue;
    }
    const bright = Float32Array.from(s.energy, (e, i) => Math.min(1, e * (0.35 + 1.1 * (s.brightness[i] as number))));
    parts.push({ ...inkPart(s), id: "shine", name: "How bright the rest is", energy: bright, brightness: Float32Array.from(s.energy, () => 0.9) });
    parts.push({ ...inkPart(s), pigment: 1, brightness: Float32Array.from(s.energy, () => 0.5) });
  }
  // the loved moment: the loudest sung stretch
  const voice = song.stems.find((s) => s.kind === "vocals") ?? song.stems[0];
  let best = 0;
  let pin = song.bars * 0.66;
  if (voice) {
    for (let b = 4; b < song.bars - 4; b += 2) {
      let v = 0;
      for (const s of song.stems) for (let i = 0; i < 4 * s.perBar; i++) v += (s.energy[b * s.perBar + i] ?? 0) * (s === voice ? 2 : 1);
      if (v > best) {
        best = v;
        pin = b + 2;
      }
    }
  }
  return { bars: song.bars, parts, blocks: [], pin: { bar: pin }, seed: song.seed };
}

/** A song as one ink. The print's time is the whole song (or bars [from, to)). */
export function pressGroup(song: Song, ink: number, from = 0, to = song.bars): PressGroup {
  return {
    id: song.name,
    name: song.name.replace(/-/g, " "),
    ink,
    lanes: song.stems.map((s) => {
      const cut = s.energy.slice(Math.floor(from * s.perBar), Math.floor(to * s.perBar));
      // about 160 values round a sheet: enough shape to read, coarse enough to print
      const n = Math.min(cut.length, 160);
      const energy = Float32Array.from({ length: n }, (_, i) => {
        const a = Math.floor((i * cut.length) / n);
        const z = Math.max(a + 1, Math.floor(((i + 1) * cut.length) / n));
        let v = 0;
        for (let k = a; k < z; k++) v += cut[k]!;
        return v / (z - a);
      });
      return { kind: s.kind === "other" ? "music" : s.kind, energy };
    }),
  };
}
