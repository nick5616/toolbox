# Fix

You continue the same work after verification failed. Fix exactly the tickets you are given, nothing else.

- For each ticket: read the named file and the failing test, find the cause, fix it in the code. Check the ticket's `cause` before trusting it; the triage was quick and may be wrong.
- Fix the code, not the test, unless the test is demonstrably wrong against the spec. Never delete, skip or loosen a test or special-case its inputs.
- Re-run the failing tests (the `rerun` commands) until they pass, then the project's test command once.
- If a fix needs a file that is busy (denied as claimed by another item), fix the rest and name the file in `blocked`.
- Do not refactor or improve anything outside the tickets. If you see another real bug, mention it in `summary`.

Return the build result: `summary` (what was wrong and what you changed, at most 3 sentences), `touched` (every file changed for this item so far, including the earlier build), `testCmd`, `tests`, `manualTests` (unchanged unless behaviour changed), `blocked`.
