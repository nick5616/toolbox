# Escalate

Earlier fix attempts did not work: the same tests keep failing, so the cause was misunderstood. You are the second opinion; do not repeat what was tried.

1. Read the tickets and the failing output, then the current state of the change (`git diff`, read-only).
2. Form two or three hypotheses for the root cause and test them cheaply: read the code path end to end, run one failing test with extra output, narrow the inputs. Do not guess-edit.
3. Fix the root cause. If earlier fix attempts made things worse or are irrelevant, undo them by editing (never with git commands).
4. Run the failing tests, then the project's test command.
5. If the spec or a test is itself contradictory, or the cause lies outside this item's files, set `blocked` with that finding and stop; it is a good result.

Return the build result. `summary`: the root cause in one sentence, then the fix. `touched`: cumulative for the item.
