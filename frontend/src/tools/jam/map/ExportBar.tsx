/** Everything that can leave a take, and where each thing went. */
import { useState } from "react";
import { mapText } from "@/blocks/performance/sentences";
import type { Describe, TempoPoint, Version } from "@/blocks/performance/types";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { Button, Select, toast } from "@/components";
import { LastExport } from "@/editor/export/LastExport";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { labelOf } from "@/lib/trackLabels";
import { useUI } from "@/state/ui";
import type { JamPalette } from "../ui/palette";
import { printPicture } from "./picture";
import { exportAudio, renderStem, renderVersion, upload } from "./render";
import { masterOnly } from "./stems";
import s from "./map.module.css";

export interface ExportBarProps {
  session: Jam.SessionInfo;
  version: Version;
  describe: Describe;
  tempo: readonly TempoPoint[];
  palette: JamPalette;
  onKept: () => void;
}

interface Done extends Jam.File {
  label: string;
}

export function ExportBar({ session, version, describe, tempo, palette, onKept }: ExportBarProps) {
  const [busy, setBusy] = useState("");
  const [format, setFormat] = useState("wav");
  const [done, setDone] = useState<Done | null>(null);
  const v = version as unknown as Jam.Version;
  const label = version.id ? version.name : "";

  const missing = masterOnly(version.moves);
  const run = async (what: string, fn: () => Promise<Done>) => {
    setBusy(what);
    try {
      setDone(await fn());
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy("");
    }
  };

  const spec = (l: string, stem = false): Jam.AudioExport => ({ session: session.id, label: l, format: stem && format === "mp3" ? "wav" : format, stem, sampleRate: 48000 });

  const mix = () =>
    run("Rendering the mix", async () => {
      const out = await renderVersion(await JamService.VersionPlan(session.id, version.id ? v : null), { tails: true });
      return { ...(await exportAudio({ ...spec(label || "mix"), sampleRate: out.sampleRate }, out.mix)), label: "Mix" };
    });

  const stems = () =>
    run("Rendering the stems", async () => {
      const r = await JamService.VersionPlan(session.id, version.id ? v : null);
      const plan = r.plan as unknown as SoundPlan;
      const frames = Math.round((r.lengthMs / 1000) * plan.sampleRate);
      let last: Jam.File | null = null;
      // one at a time, so eight long parts don't sit in memory together
      for (const [i, lane] of plan.lanes.entries()) {
        const name = labelOf(plan.buffers.find((b) => b.id === lane.id)?.path ?? "", lane.name);
        setBusy(`Stem ${i + 1} of ${plan.lanes.length}: ${name}`);
        last = await exportAudio(spec(`${label} ${name}`.trim(), true), await renderStem(r, lane.id, frames));
      }
      if (!last) throw new Error("There are no parts to write");
      return { ...last, label: `${plan.lanes.length} stems` };
    });

  const map = () =>
    run("Writing the map", async () => {
      const files = await JamService.ExportMap(session.id, v, mapText(session.name, version, describe, tempo));
      return { ...files![1]!, label: "Map (.txt and .json)" };
    });

  const midi = () =>
    run("Writing MIDI", async () => {
      const names: Record<string, string> = {};
      for (const m of version.moves) {
        const c = describe(m.target, m.control);
        names[`${m.target}/${m.control}`] = `${c.target} ${c.label}`.trim();
      }
      return { ...(await JamService.ExportMIDI(session.id, v, names)), label: "MIDI" };
    });

  const drawing = () =>
    run("Developing the drawing", async () => {
      const when = new Date(session.startedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
      const png = await printPicture(
        { fromMs: 0, toMs: session.lengthMs, lengthMs: session.lengthMs, peaks: session.peaks ?? [], moves: version.moves, cuts: version.cuts, describe, palette },
        `${session.name}  ·  ${when}`,
        palette,
      );
      const token = await upload(new Uint8Array(await png.arrayBuffer()));
      return { ...(await JamService.ExportPicture(token, session.id)), label: "Drawing" };
    });

  // one press: the jam is open in Horizon and playing
  const horizon = async () => {
    setBusy("Opening it in Horizon");
    try {
      const file = await JamService.SendToHorizon(session.id, v);
      useUI.getState().handOff({ moduleId: "horizon", inputs: [file.path], action: "jam-path" });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy("");
    }
  };

  const keep = () =>
    run("Keeping it", async () => {
      const r = await JamService.KeepSession(session.id);
      onKept();
      return { ...r.file, label: "Kept" };
    });

  return (
    <div className={s.exports} role="group" aria-label="Export">
      <div className={s.exportRow}>
        {!session.kept && (
          <Button size="sm" variant="primary" disabled={!!busy} onClick={keep} data-tip="Takes nobody keeps are deleted after 7 days">
            Keep
          </Button>
        )}
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run("Copying", async () => ({ ...(await JamService.ExportRecording(session.id)), label: "Recording, untouched" }))}>
          Recording
        </Button>
        <Select size="sm" aria-label="File format for the mix and stems" value={format} onChange={setFormat} options={[{ value: "wav", label: "WAV 24-bit" }, { value: "flac", label: "FLAC" }, { value: "mp3", label: "MP3 320 (mix)" }]} />
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={mix}>
          Mix
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={stems}>
          Stems
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={map}>
          Map
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={midi} data-tip="Knob moves as MIDI control changes, one track each">
          MIDI
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={drawing} data-tip="The performance as one long exposure, 6000 × 4000 PNG">
          Drawing
        </Button>
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void horizon()} data-tip="Your jam opens in Horizon as a new piece, playing">
          Open in Horizon
        </Button>
        <span className={s.busy} role="status">
          {busy}
        </span>
      </div>
      {missing.length > 0 && (
        <p className={s.stemNote}>
          Stems leave out what was done to the whole mix: {missing.join(", ")}. The mix has it; it can't be split back into the parts.
        </p>
      )}
      {done && (
        <LastExport
          path={done.path}
          outputId={done.outputId}
          moduleId="jam"
          label={done.label}
          onDismiss={() => setDone(null)}
        />
      )}
    </div>
  );
}
