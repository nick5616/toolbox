// Imports every step-editor group so they register (SPEC.md §11.4).
import "./media";
import "./compound";
import "./docs";
import "./documents";
import "./builtin";
import "./phase14";
import "./phase14media";
import "./paint";
import "./scenes";
import "./gif";
import "./organize";
import "./lanshare";
import "./silence";
import "./compress";
import "./crate";
import "./imagebatch";
import "./focus";
import "./wait";
import "./open";
import "./search";
import "./captions";
import "./grade";
import "./glam";
import "./selective";
import "./proofsSplit";
import "./proofsUnwatermark";
import "./proofsPicks";
import "./flipbook";
import "./foundry";
import "./workbench";
import "./later";
import "./boards";
import "./music";
import "./inbox";
import "./notes";
import "./atlasRecall";
import { registerSteps as registerTts, registerStepFallback, type StepUI } from "./registry";
import { ttsSteps } from "./tts";
import { outsideStepUI } from "./outside";

registerTts(ttsSteps);
// Phase 24: outside tools' "ext-<id>" steps get an editor built from their manifest.
registerStepFallback((type) => (type.startsWith("ext-") ? (outsideStepUI(type) as unknown as StepUI) : undefined));

export { registeredStepTypes, registerSteps, stepUI, parseObject, type StepEditorProps, type StepUI } from "./registry";
