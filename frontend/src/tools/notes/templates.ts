/** The note starters (mirrors core/notes Templates(); the list itself comes from NotesService.Templates()). */
export const TEMPLATE_IDS = ["blank", "build-log", "session-recap", "patch-sheet", "recipe", "idea", "bug"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const TEMPLATE_CHOICES: ReadonlyArray<{ value: TemplateId; label: string }> = [
  { value: "blank", label: "Blank note" },
  { value: "build-log", label: "Build log entry" },
  { value: "session-recap", label: "Session recap" },
  { value: "patch-sheet", label: "Patch / settings sheet" },
  { value: "recipe", label: "Recipe" },
  { value: "idea", label: "Idea" },
  { value: "bug", label: "Bug" },
];

export function isTemplateId(v: unknown): v is TemplateId {
  return typeof v === "string" && (TEMPLATE_IDS as readonly string[]).includes(v);
}
