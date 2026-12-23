/**
 * "Also an Ableton Live Set" (experimental), for any tool's export sheet. The
 * set is filled from one the person saved in their own Live 12, chosen once
 * and shared by every music tool.
 */
import { useEffect, useState } from "react";
import { toast } from "@/components";
import { FilesService, HorizonService } from "@/lib/api";
import { toAppError } from "@/lib/errors";

export function LiveSetChoice({ on, onChange }: { on: boolean; onChange(v: boolean): void }) {
  const [template, setTemplate] = useState<{ creator: string; problem: string } | null>(null);
  useEffect(() => {
    void HorizonService.AbletonTemplate().then(setTemplate, () => setTemplate(null));
  }, []);
  const ready = !!template?.creator;
  const choose = async () => {
    try {
      const path = ((await FilesService.PickWith("A set saved from your Live 12, with one sound on an audio track", [".als"], false)) ?? [])[0];
      if (!path) return;
      setTemplate(await HorizonService.ChooseAbletonTemplate(path));
      onChange(true);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const tip = template?.problem || (ready ? `Filled from your ${template.creator.replace("Ableton ", "")} set. The stem folder is still the one to rely on.` : "Save a set in Live 12 once, with any sound on an audio track, then point at it here.");
  return (
    <label data-tip={tip}>
      <input type="checkbox" checked={on && ready} onChange={(e) => (ready ? onChange(e.target.checked) : void choose())} />
      Ableton Live Set (experimental)
    </label>
  );
}
