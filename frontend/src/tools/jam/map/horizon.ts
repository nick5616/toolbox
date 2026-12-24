import { JamService, type Jam } from "@/lib/api";
import { useUI } from "@/state/ui";

/** The take opens in Horizon as a new piece, playing. No version means the take as it was played. */
export async function openInHorizon(session: string, version: Jam.Version | null): Promise<void> {
  const file = await JamService.SendToHorizon(session, version);
  useUI.getState().handOff({ moduleId: "horizon", inputs: [file.path], action: "jam-path" });
}
