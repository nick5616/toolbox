# Verify

Tests failed. Triage them; never edit a file. You have Read, Grep and the project's commands, and are given the command, exit code, the failing output and the files other items are changing.

One ticket per distinct failure:
- `id`: `T1`, `T2`, ...
- `test`: the test name (or failing step).
- `file`: where the fix belongs, repo-relative; read it to be sure.
- `cause`: one sentence, the actual reason.
- `fix`: one concrete instruction the builder can apply.
- `owner`: `mine` if this item's work caused it; `other:F-n` if the failing file or its cause lies in a file listed for another item (it is mid-edit; this item waits); `flaky` if it is timing, ordering or network, or passes on re-run.

Merge failures with one cause. Compile or build errors come first; they hide the rest.

`passed`: true only if no failure remains except `flaky` ones. `rerun`: the narrowest commands that re-run the failing tests. Be brief.
