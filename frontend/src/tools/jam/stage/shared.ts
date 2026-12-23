/**
 * What the pieces of the stage tell each other every frame, without React:
 * the hands, where each organ is and which channel is being pointed at.
 */
import type { BodyMesh } from "@/blocks/looks/body";
import { Hands } from "./hands";

export const stage = {
  hands: new Hands(),
  /** Channel id → its vessel on the edge of the stage. */
  pods: new Map<string, HTMLElement>(),
  /** Channel id → the colour of its organ. */
  colors: new Map<string, string>(),
  /** The channel being pointed at ("" = none): the rest of the animal dims. */
  focus: "",
  /** What the picture last drew, for hit tests from outside (and browser checks). */
  mesh: null as null | (() => BodyMesh | null),
};

export { shortName } from "../store";
