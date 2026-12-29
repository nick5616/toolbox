# Versions of every project, and Picks sessions that can't lose work

Dec 28, 2026 · asked for by Nicole after a Picks session's Eliminate work seemed gone ("persist everything in the future please"). Every rule in CLAUDE.md holds.

## 1. Goals

- **Every project document keeps its earlier versions** (all kinds that go through `core/projectdocs`: Picks, Flipbook, Paint+, the editors, Composer, Posts, Boards, Workbench, Horizon, Overprint, Jam). Saving, restoring, renaming and **deleting** a project never throws the previous document away.
- **Picks shows them**: a "Versions…" dialog per session with what each version held (Rounds and Eliminate progress) and **Restore**.
- **A Picks save that fails never loses the work**: the refused document is kept as a version, and the error says so and stays on screen.

Non-goals: versions of files in a project's folder (Paint tiles, Flipbook inks, mattes); a Versions UI in tools other than Picks (their history is kept and can be restored later); syncing or uploading anything.

## 2. Storage (`core/projectdocs/history.go`)

- Folder: `<support>/project-history/<project id>/` = `filepath.Join(filepath.Dir(Docs.Root), "project-history", id)`. **Never** inside `<support>/projects/<id>/` (Delete removes that folder).
- A version is one file `<UTC stamp>-<reason>.json.gz`, stamp `20061228T150405.000Z` (sortable, unique per ms; on a clash add `-2`…), gzip of the stored `StoredProject.Data` exactly as it was. Reason is one of `auto`, `before-loss`, `before-restore`, `before-delete`, `rescue` (a save that was refused). Written atomically (temp file + rename), 0o644. Failures are logged (`slog.Warn`) and never fail the save.
- `type Version struct { ID string; Time int64 /* unix ms */; Reason string; Bytes int64 }` (JSON: `id`, `time`, `reason`, `bytes`).

## 3. When a version is written

In `Docs.Save`, before the new data replaces the old (inside Save, with the old `StoredProject` loaded):
- **auto:** the newest version of this project is older than `SnapshotEvery = 10 * time.Minute` (or there is none) → keep the **old** data as `auto`.
- **before-loss:** `Docs.Loses` (new optional field `Loses func(old, next string) bool`) says the new document loses work → keep the old data as `before-loss`, unless the newest version is younger than 1 minute **and** has the same reason (an Undo run doesn't write one per click).
- Only one file per Save (before-loss wins over auto).
- Identical data (old == new) writes nothing.
- Reading the old document: Save already calls `checkKind`; when it returned no loaded project, load it only when a version may be due (no newest version in the last `SnapshotEvery`, or `Loses` is set). Keep the newest version's time per id in memory (a `sync.Mutex`-guarded map on `Docs`, filled lazily from the folder) so the common case costs nothing.
- **Delete** writes `before-delete` (always) before deleting. **Restore** writes `before-restore` (always).
- **Duplicate** writes nothing (the copy starts its own history).

## 4. API on `Docs`

- `Versions(id string) ([]Version, error)`: newest first. Works for deleted projects too.
- `ReadVersion(id, versionID string) (string, error)`: the stored data. `versionID` must be a plain file name that exists in that folder (no separators, no `..`): anything else → `core.ValidationError`.
- `Restore(ctx, id, versionID string) (core.ProjectInfo, error)`: writes `before-restore` of the current data (when the project exists), then puts the version's data back (same id, same kind, name kept from the current project, or "Restored project" when it was deleted), `notifySaved(id)`.
- `Rescue(id string, data string)`: writes `rescue` with `data` (no throttling). Used by tools whose save was refused.
- `PruneHistory(root string, now time.Time)`: package func. Versions younger than 30 days stay. Older ones are thinned to the newest version per UTC day. Never delete a project's newest version. Empty folders go. Called from main.go's deferred chores (with the other prunes), never at boot before the window.

## 5. Picks (`modules/picks`)

- `Loses` for Picks (`history.go` in the module), comparing decoded docs (decode both; on a decode error return false):
  - the funnel goes away while the old one had events, or loses **≥ 10 events**, or its `started` changes;
  - the elimination goes away while the old one had entries, its `started` changes (a new elimination replaces it), or it loses **≥ 3 entries**;
  - the ranking goes away while the old one had answers, or its `answers` gets **≥ 20 characters** shorter;
  - **≥ 20 pictures** leave picked/rejected/not-this for none.
- `m.save`: when `Validate` refuses the document, call `docs.Rescue(id, <the incoming doc encoded>)` and return an AppError whose message is the validation message and whose **hint** is "Your work is kept: Versions… in this session's menu has it." (keep the field map).
- Service:
  - `Versions(id string) ([]VersionInfo, error)` with `VersionInfo { ID, Time, Reason, Bytes, Summary VersionSummary }` and `VersionSummary { Liked1, GoodEnough, Survive, Picked int /* Rounds, from ReplayFunnel */; Round int /* funnel round, 0 = none */; Votes int /* funnel events */; ElimHeats int; ElimDone bool; Ranked int /* len(rank.ranked) */; PickedStates, Rejected int }`. Summaries are computed by decoding each version (cap at 200 versions per call, newest first).
  - `RestoreVersion(id, versionID string) (Doc, error)`: `docs.Restore`, then load and return the doc (Normalize).
- `Delete` already goes through `docs.Delete` → `before-delete`.
- Tests: table tests for `Loses`; Save writes auto/before-loss/rescue as specified (inject the clock: `Docs.Now func() time.Time`, nil = time.Now); Restore round-trips and keeps a before-restore; Delete then Restore brings a deleted session back; PruneHistory thinning; `ReadVersion` refuses `../x`, `a/b`, unknown names. All in `t.TempDir()`.

## 6. Picks UI (`frontend/src/tools/picks/`)

- **Versions…** on each session row of the sessions list (`Start.tsx`, an IconButton `history` next to Rename/Delete) and in the open session's More menu (wherever Rename lives for an open session; if none, the Bar's overflow).
- `VersionsDialog.tsx`: a dense list (newest first): when (local date and time, relative "2 hours ago" in the tooltip), why (auto → "Saved while you worked", before-loss → "Before a big change", before-restore → "Before a restore", before-delete → "Before it was deleted", rescue → "A save that failed"), and the summary in one line ("Rounds: Final · 744 liked · 409 good enough · 263 left after flaws · 0 picked" / "Eliminate: 12 heats" / "Ranked 300"). Restore (confirm: "Put this version back? What you have now is kept as a version too.") → `PicksService.RestoreVersion`, then the store adopts the returned doc as the session (no dirty flag, no save loop) and a toast "Restored the version from <time>".
- A deleted session can't be opened from the list; leave that out (restore of deleted sessions is API-only for now).
- The "Couldn't save the session" toast (`actions.ts`) stays until dismissed (`duration: 0`) and shows the hint.
- Icons: add any new lucide icon to `components/Icon.tsx`.
- Tests: the dialog lists versions from a mocked service, restore calls the service and replaces the doc; the failed-save toast is sticky.

## 7. Bindings

Architect regenerates after merge (`PicksService.Versions`, `RestoreVersion`, `VersionInfo`, `VersionSummary`); export them from `lib/api.ts` as `PicksVersionInfo`, `PicksVersionSummary`. The builder writes the frontend against those names and leaves a local type shim only if needed for its own tests (the architect removes it).

## 8. Acceptance

1. `go test ./core/projectdocs/ ./modules/picks/` and `go vet` pass; `gofmt -l` is clean.
2. `npm run check` passes for the touched files (the known benchmark and GradeView `.cube` failures are not this work).
3. A Picks session saved every second for an hour keeps ~6 auto versions; undoing 15 Rounds votes keeps one before-loss version; a refused save keeps a rescue version and says so.
4. Nothing is written outside `<support>/project-history/`; no project's own folder changes.
