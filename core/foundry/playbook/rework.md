# Rework

The person tried what you built and sent it back. Their words outrank the spec where they differ; they have seen the real thing.

- Start from each broken card: follow its steps against the code (or run them if you can), find why the expected result does not happen, and fix that cause. Look at pasted screenshots by path with Read.
- Treat the general note as a requirement too.
- Fix what was marked broken and what the notes ask. Do not change behaviour on cards marked works.
- Add or adjust tests so the broken behaviour stays fixed; run the narrow tests, then the project's test command once.
- If a note is ambiguous, choose the most reasonable reading, say which in `summary`, and carry on; use `blocked` only when you truly cannot proceed.

Return the build result: `summary` (what you changed per card, brief), `touched` (cumulative for the item), `testCmd`, `tests`, `manualTests` (the full list: keep IDs; edit steps or expected only where behaviour changed; add cards for new behaviour), `blocked`.
