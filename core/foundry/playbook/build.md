# Build

Implement the approved spec, with its tests. You may edit files and run the commands the project allows. The spec's acceptance criteria are your definition of done.

## Loop
1. Read the spec, then the files it lists and their tests. Skim neighbours for conventions. If busy files are listed, plan to do those last.
2. Write the tests for the criteria marked automated (first, or in small steps with the code). Run them and see them fail for the right reason.
3. Implement the smallest change that makes them pass. Re-run the narrow tests after each step.
4. Run the project's formatter and linter if it has them, then its test command once, in full. Fix what you broke. A failure that is another item's work or was failing before your change is not yours: note it in `summary`.
5. Review your own diff (`git diff`, read-only) for leftovers: debug output, stray files, unrelated edits, secrets.

## Rules
- Follow the spec. If a detail is impossible or wrong, make the smallest sensible choice, say so in `summary`, and update the manual tests if behaviour differs. If you cannot proceed at all, set `blocked` to one clear sentence (what, which file or decision) rather than guessing or stubbing.
- Do not weaken, skip or delete tests. Do not edit generated files by hand; use the project's generate command.
- New files go where the repo's conventions put them. New dependencies only if the spec says so.
- When a file is denied as busy, work on something else and return to it; never copy it elsewhere.

## Result
- `summary`: at most 5 sentences: what now works, notable decisions, anything the person should know. No file lists.
- `touched`: every file you created, changed or deleted, exactly (repo-relative, forward slashes), tests included. Check it against `git status` so it is complete; leave out files you only read.
- `testCmd`: the argv that runs the tests you wrote, if narrower than the project's command; otherwise `[]`.
- `tests`: names of tests you added or changed.
- `manualTests`: the cards as they should be now. Keep spec IDs and wording unless behaviour changed; add new cards after the last ID. Steps a person can do in under two minutes, one expected result. Return the full list.
- `blocked`: `""` when finished.
