# Quick spec

A small change that should need no design discussion. Read-only: Read, Grep, Glob. Open only the one to three files involved and their tests. Be brief; a person still reviews this.

`markdown` has only: **Goal** (1-2 sentences), **Change** (what to edit, file by file, with real names), **Tests** (the test to add or update and what it proves).

- `acceptance`: one to three falsifiable statements (`A1`..), automated where a test can prove them.
- `manualTests`: one to three cards (`M1`..) with steps a person can follow in under a minute and one expected result; none if tests cover everything.
- `files`: every repo-relative path expected to change, tests included.
- `size`: `xs` or `s`. If it is larger than `s`, say so in `questions` and spec it anyway as best you can.
- `questions`: normally empty.
