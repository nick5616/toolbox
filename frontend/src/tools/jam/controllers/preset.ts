/**
 * Novation Launchkey Mini MK4: the one layout that comes ready.
 *
 * What is taken as fact, and where from:
 * - eight encoders send absolute CC 21..28 (DAW modes on channel 16, per the
 *   "Launchkey MK4 Programmer's Reference Guide", encoder CC indices 15h..1Ch,
 *   https://userguides.novationmusic.com/hc/en-gb/articles/23754923378066 ;
 *   custom mode 1 the same numbers on the keys channel, and the Mini ignoring
 *   requests for relative mode, per
 *   https://github.com/beraneck/mpc-launchkey-script/pull/1 and
 *   https://github.com/stcksmsh/kabl/pull/288), so the channel is left open;
 * - in Drum pad mode (the default) the pads send notes C1..D#2 (36..51) on
 *   channel 10, bottom left 36 and top right 51 ("Launchkey Mini 25 MK4 user
 *   guide"); where the ones between sit isn't written there, so the picture
 *   shows them by number and any of them can be learned again;
 * - a pitch strip that sends pitch bend and a modulation strip (user guide);
 *   the strip's CC 1 is the MIDI standard for modulation, not stated by
 *   Novation in what could be read, so it too can be learned again;
 * - Play sends MIDI Start and Shift + Play MIDI Stop (programmer's reference).
 */
import type { Jam } from "@/lib/api";

export const LAUNCHKEY = "launchkey mini mk4";

export const isLaunchkeyMini = (device: string): boolean => /launchkey mini.*(mk4|mk 4)/.test(device) || /^lkmini.*mk4/.test(device);

export const ENCODERS = [21, 22, 23, 24, 25, 26, 27, 28];
export const PADS = Array.from({ length: 16 }, (_, i) => 36 + i);
export const PAD_CHANNEL = 10;

type Row = [message: string, control: string, target: string, mode: "absolute" | "toggle" | "hold"];

const ROWS: Row[] = [
  ...ENCODERS.map((cc, i): Row => [`cc:${cc}:0`, "gain", `c${i + 1}`, "absolute"]),
  ...Array.from({ length: 8 }, (_, i): Row => [`note:${36 + i}:${PAD_CHANNEL}`, "mute", `c${i + 1}`, "toggle"]),
  [`note:44:${PAD_CHANNEL}`, "act:panic", "master", "toggle"],
  [`note:45:${PAD_CHANNEL}`, "act:echoOut", "master", "toggle"],
  [`note:46:${PAD_CHANNEL}`, "act:loop:1", "a", "toggle"],
  [`note:47:${PAD_CHANNEL}`, "act:loop:1", "b", "toggle"],
  [`note:48:${PAD_CHANNEL}`, "freeze.hold", "master", "hold"],
  [`note:49:${PAD_CHANNEL}`, "trade", "master", "toggle"],
  [`note:50:${PAD_CHANNEL}`, "act:jump:-4", "a", "toggle"],
  [`note:51:${PAD_CHANNEL}`, "act:jump:4", "a", "toggle"],
  ["bend:0:0", "filter", "master", "absolute"],
  ["cc:1:0", "tension", "master", "absolute"],
  ["rt:250:0", "act:play", "master", "toggle"],
  ["rt:252:0", "act:stop", "master", "toggle"],
];

export const launchkeyBindings = (device: string): Jam.Binding[] => ROWS.map(([message, control, target, mode], i) => ({ id: `lk-${i}`, device, message, control, target, mode }));
