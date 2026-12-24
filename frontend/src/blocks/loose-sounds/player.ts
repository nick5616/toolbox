/** A click, a sound: short files played one at a time through the app's volume. */
import { toast } from "@/components";
import { MediaService } from "@/lib/api";
import { speakers } from "@/lib/volume";

let ctx: AudioContext | null = null;
let now: AudioBufferSourceNode | null = null;
let asked = 0;

export async function playLoose(path: string): Promise<void> {
  const mine = ++asked;
  try {
    ctx ??= new AudioContext({ latencyHint: "interactive" });
    if (ctx.state === "suspended") void ctx.resume();
    const data = await (await fetch(await MediaService.URLFor(path))).arrayBuffer();
    const buffer = await ctx.decodeAudioData(data);
    if (mine !== asked) return;
    now?.stop();
    now = ctx.createBufferSource();
    now.buffer = buffer;
    now.connect(speakers(ctx));
    now.start();
  } catch {
    if (mine === asked) toast({ title: "Couldn't play that sound", tone: "danger" });
  }
}
