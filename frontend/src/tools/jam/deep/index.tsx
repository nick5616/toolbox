/**
 * The Deep End: ten instruments that look like a mistake and solve a real
 * problem. The shelf is the tray; `Floor` is what stands on the stage.
 */
import "./controls";
import { Shelf } from "./Shelf";

export { Floor } from "./Floor";
/** Cabinet's effects that the shelf already shows. */
export const SHELVED: ReadonlySet<string> = new Set(["black-hole", "weather"]);

export default Shelf;
