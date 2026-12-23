/** The instruments on the Deep End's shelf: what each is for, its picture, and its ordinary controls. */
import { couplesScene } from "@/blocks/deep/couples";
import { familiarScene } from "@/blocks/deep/familiar";
import { gearScene } from "@/blocks/deep/gearbox";
import { seanceScene } from "@/blocks/deep/seance";
import { skinScene } from "@/blocks/deep/skin-swap";
import { spillScene } from "@/blocks/deep/spill";
import { telephoneScene } from "@/blocks/deep/telephone";
import type { MakeScene } from "@/blocks/deep/types";
import { undertowScene } from "@/blocks/deep/undertow";
import { lineScene } from "@/blocks/deep/washing-line";
import { doorScene } from "@/blocks/deep/wrong-door";

export interface Instrument {
  id: string;
  /** Its controls' prefix ("couples.room"). */
  short: string;
  name: string;
  /** The job it does. */
  job: string;
  scene: MakeScene;
  /** The plain view, in order: settings (control ids) and moments (with "!"). */
  plain: string[];
  /** How its keys work, for the picture's label. */
  keys: string;
}

export const INSTRUMENTS: Instrument[] = [
  { id: "couples", short: "couples", name: "Couples Therapy", job: "Two parts are muddy together.", scene: couplesScene, plain: ["couples.a", "couples.b", "couples.room", "couples.stick", "couples.turns"], keys: "Left and right pick a part, Enter seats it, up and down make room, brackets pass the stick, T takes turns." },
  { id: "skin-swap", short: "skin", name: "Skin Swap", job: "A part is right but its sound is boring.", scene: skinScene, plain: ["skin.body", "skin.skin", "skin.wet", "skin.pieces"], keys: "Arrows pick a part, Enter stands it up, S dresses in it, Delete peels." },
  { id: "telephone", short: "phone", name: "Telephone", job: "A loop is good and you're sick of it.", scene: telephoneScene, plain: ["phone.who", "phone.gen", "phone.chain", "phone!redial"], keys: "Up and down choose whose bar, left and right choose the listener, Enter passes it on, H hangs up." },
  { id: "familiar", short: "familiar", name: "The Familiar", job: "Something is missing and you don't know what.", scene: familiarScene, plain: ["familiar.appetite", "familiar!treat", "familiar!shush"], keys: "Up feeds it, down starves it, Enter gives a treat, S shushes." },
  { id: "seance", short: "seance", name: "Séance", job: "You need an intro or an atmosphere that belongs to this song.", scene: seanceScene, plain: ["seance.dim", "seance!ask"], keys: "Down and up work the lights, Enter asks who's there." },
  { id: "wrong-door", short: "door", name: "Wrong Door", job: "A section needs to happen somewhere else.", scene: doorScene, plain: ["door.walk"], keys: "Up and down walk, 1 to 4 go to a door, 0 comes back." },
  { id: "spill", short: "spill", name: "Spill", job: "You need a fill nobody would program.", scene: spillScene, plain: ["spill.tilt", "spill.bounce", "spill!knock"], keys: "Enter knocks it over, left and right tilt, up and down set the bounce." },
  { id: "gearbox", short: "gear", name: "Gearbox", job: "The energy needs a different kind of lift.", scene: gearScene, plain: ["gear.gear", "gear.clutch"], keys: "1 to 5 or arrows change gear, hold the space bar for the clutch." },
  { id: "undertow", short: "undertow", name: "Undertow", job: "A downbeat should be sucked in.", scene: undertowScene, plain: ["undertow.beats", "undertow.depth", "undertow!pull"], keys: "Up and down set how far, Enter pulls." },
  { id: "washing-line", short: "line", name: "Washing Line", job: "The ends of the phrases should echo, and only the ends.", scene: lineScene, plain: ["line.who", "line.amount", "line.every"], keys: "Left and right choose whose words, up and down how loud, Enter changes the spacing." },
];

export const instrument = (id: string): Instrument | undefined => INSTRUMENTS.find((i) => i.id === id);
