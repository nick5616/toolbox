/** Imports every post effect so it registers itself (PX1 adds its lines in the block). */
import "./registry";
// --- PX1 post effects ---
import "./chromatic";
import "./feedback";
import "./mirror";
import "./shake";
import "./zoompulse";
import "./glitch";
import "./grade";
// --- end PX1 ---
// --- ES5 post passes ---
import "./punch";
import "./flash";
import "./blurpulse";
import "./exposure";
import "./invert";
// --- end ES5 ---

export { postDef, postDefs, registerPost } from "./registry";
export type { PostContext, PostDef, PostInstance } from "./registry";
import "./fx1";
import "./fx2";
import "./fx3";
