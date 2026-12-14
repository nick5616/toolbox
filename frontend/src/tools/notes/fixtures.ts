import type { NoteRow as Row } from "@/lib/api";

/** A note row for tests. */
export function NoteRow(path: string, title: string, extra: Partial<Row> = {}): Row {
  return { path, title, mtime: 1, size: 1, daily: "", tags: [], ...extra } as Row;
}
