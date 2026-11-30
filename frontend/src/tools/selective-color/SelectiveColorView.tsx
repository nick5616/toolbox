/**
 * Selective Color (docs/specs/selective-color.md): a variant of Color Grader (its `Base`). It is Color Grader's
 * view, sharing its store, opened on the Selective panel with Noir when no look is picked yet, so the picture is
 * black and white and the parts you click get their own colour.
 */
import type { ToolViewProps } from "@/lib/toolActions";
import GradeView from "../grade/GradeView";

export default function SelectiveColorView(props: ToolViewProps) {
  return <GradeView {...props} variant="selective" />;
}
