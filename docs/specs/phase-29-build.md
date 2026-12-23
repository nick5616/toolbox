# Phase 29 build contract

SPEC.md says what to build. This file says who owns what and how the pieces meet. If they disagree on behaviour, SPEC.md wins; on interfaces, this wins.

## What outranks the spec's wording (Nicole, 2026-12-22)
- The four pictures are the direction: ink mountains (Horizon), two-ink halftone prints (Overprint), Black Hole and Geode. Start from their materials and beat them.
- **The Thing in the Well must be realistic and frightening. Never a cartoon.** Wet skin, real eyes, a throat full of teeth, lit only by the light you hold.
- Cabinet is for Toolbox. Never mention plugins for other software.
- She is strong at sounds and gets stuck on arrangement. Never treat her own exports as models of good structure.
- Genuinely useful and far out at the same time: beautiful, funny, joyful. A tool that works but looks ordinary isn't finished.
- Algorithms first. The local AI chat is optional. No generated audio, images or video.

## Architecture
```
file ─ arrange.prepare (Python) ─▶ arrange.Track (grid, key, chords, notes, phrases, energy, body)   cache/arrange/<key>/track.json
file ─ arrange.bloom (Python) ───▶ 8 stage files                                                    cache/arrange/<key>/bloom/
file ─ Rubber Band ──────────────▶ warped file (tempo, shift)                                       cache/arrange/<key>/warp/
document ─▶ Score ─ core/arrange/render ─▶ SoundPlan ─▶ BoardCore (TypeScript) ─ live: AudioWorklet
                                                                              └ offline: Worker ─▶ WAVs ─▶ Go: master, measure, export
```
- **Planning is Go, on symbols.** `core/arrange/plan` is a pure function of (score, tracks, taste, seed).
- **Mixing is TypeScript, once.** Moves, Bloom crossfades, ducking and effects all become clips, envelopes and inserts of a SoundPlan. The spec's `arrange.render` handler is therefore the BoardCore renderer (DECISIONS, 2026-12-22): live and export can't differ, and Cabinet's effects work everywhere.
- **Mastering is Go + FFmpeg** (loudness, true-peak limit) on the mix file. Stems are never mastered: they add up to the unmastered mix.
- **Control paths** (BoardCore): `set(target, control, value)`. Target = lane id, side `a`/`b` or `master`. Control = `gain` `pan` `mute` `solo` `xfade` `tempo` `jump` `loop`, `<insertId>.<param>`, `<insertId>.off`, `<insertId>!<trigger>`.

## Conventions
- Follow CLAUDE.md (window contract, tokens, `useWindowKey`, container queries, no `any`, UTF-8). All four tools are **bespoke**: own tokens under `[data-design="horizon|overprint|jam|cabinet"]` in `tools/<id>/ui/tokens.css`, own components in `tools/<id>/ui/`. Bespoke doesn't excuse missing tooltips, focus rings, keyboard use or 960 × 600.
- Tools never import each other. Shared pictures and controls live in `blocks/`.
- Every picture has a plain view with ordinary controls, and honours reduced motion (keep the picture, still it).
- Never block: decoding, analysis and rendering are jobs or workers. Waiting is a show (pigment dries, ink goes down), never a spinner.
- Copy is short, dry and sometimes strange; errors are plain. No em-dash-heavy marketing prose, no points, badges or confetti.
- Autosave like Boards (`useAutosave`): save on change, never lose a session.
- Dev handles: `window.__horizon`, `__overprint`, `__jam`, `__cabinet` (their stores), dev and QA only (`import.meta.env.DEV || location.port`).

## Working in the cloud workspace
- `. /home/claude/w/env.sh` before any Go command. Only packages in go.sum exist.
- **Bindings:** `frontend/bindings` is committed by the architect only. When you change a Go service, run `/home/claude/w/bin/genb /tmp/b-<you> && cp -r /tmp/b-<you>/. frontend/bindings/` in your worktree to typecheck, and leave it **uncommitted** (`git checkout frontend/bindings` isn't needed; just never add it).
- **The real app in headless Chrome:** `/home/claude/w/qa/up.sh <worktree> <port> [--fresh]` builds and starts it (sandbox `/tmp/qa-<port>`), then `/home/claude/w/qa/lib.js` (`open(port, view, {w,h,light,reduced})`) or `/home/claude/w/qa/shot.js <port> <view> <png> [w] [h] [waitMs]`. The AI engine, FFmpeg and Rubber Band 3.3 (`/usr/bin/rubberband`) work in it. WebGL2 is software here, so it's slow: judge looks, not frame rate.
- **Look at your screenshots** (Read the PNG) at 1180 × 720 and 960 × 600, with sound actually passing through, and iterate until it's something you'd hang on a wall.
- Generated sounds: `/home/claude/w/fix` (`kit-120/`, `kit-136/`, `song-a/` 100 BPM, `song-b/` 128 BPM +3 semitones, `clicks/`, `odd/`). Three real songs for looking and grid checks only: `/home/claude/w/handoff/stems/`. **Never copy them into the repo, a test, a fixture or a committed picture.**
- Python: `/home/claude/w/pyenv/.venv/bin/python` (run from your worktree's `sidecar/` so it imports your code; `-m pytest tests/test_x.py`).
- Two cores and 7 GB are shared by everyone: run only your own tests, never the full suites; close browsers and stop your app when you're done (`kill -- -$(cat /tmp/qa-<port>/pid)`); one browser at a time.
- Commit on your branch, small commits. Never push, never touch `main` or `music-tools`. Only edit files you own; need something else changed? Say so in your report (one line of glue in a registry is fine if you name it).

## Packages
| Wave | Package | Owns |
| --- | --- | --- |
| A1 | Live audio | `blocks/live-audio/**` (not `types.ts`), `blocks/dsp/{lib,eq3,filter,limiter,echo,reverb,gate,stutter,tape,width}/`, `core/viz/sound*.go` + the sound hooks in `core/viz/{plan,broker,host}.go`, `viz/RenderHost.tsx`, `viz/edit/headless.ts` |
| A2 | Look studies and the shared pictures | `lab/music/**`, `blocks/looks/**` |
| A3 | Track analysis and sound bodies | `sidecar/toolbox_sidecar/{arrange,grid}/`, `handlers/arrange.py`, `sidecar/tests/test_arrange*.py`, `modules/arrangework/*prepare*`, `core/arrange/tracks/`, `blocks/bodies/**` |
| A4 | Bloom, render, craft floor, export | `handlers/arrange_bloom.py`, `sidecar/tests/test_bloom.py`, `core/arrange/{bloom,render,floor,export,midi}/`, `modules/arrangework/*bloom*` |
| A5 | Cabinet's window, Geode, Black Hole | `blocks/cabinet/**` (not `types.ts`), `blocks/dsp/{geode,black-hole}/`, `tools/cabinet/**`, `modules/cabinet/**` |
| B1 | Horizon by hand | `tools/horizon/**`, `modules/horizon/**` (not `document.go`, `pipeline.go`) |
| B2 | Blueprint view, lane player | `blocks/arrangement/**` |
| B3 | Warp, song groups, registration, prints by hand | `core/deps/rubberband*.go` + its catalogue/pack lines, `core/arrange/warp/`, `modules/arrangework/*warp*`, `modules/overprint/**` (not `document.go`, `pipeline.go`), `tools/overprint/**` |
| B4 | Jam capture, moves, performance map | `modules/jam/**` (not `document.go`, `pipeline.go`), `blocks/performance/**`, `tools/jam/{map,session}/`, `tools/jam/store*.ts` |
| B5 | Five more Cabinet effects | `blocks/dsp/{weather,misprint,laser-box,thing,no-far-side}/`, `blocks/cabinet/effects/{weather,misprint,laser-box,thing,no-far-side}/` |
| C1 | Planner, ghosts, Linger | `core/arrange/{plan,ghost}/`, `modules/horizon/{plan,ghost,linger}*.go` |
| C2 | Forks, dares, crossings, plots, Ableton sets, Horizon's Blueprint | `modules/horizon/{forks,dares,crossings}/`, `core/arrange/als/`, `tools/horizon/**`, the rest of `modules/horizon/` |
| C3 | Handshakes, angles, finishes, drum patterns, retune, Overprint's Blueprint | `modules/overprint/**` (not `breed/`), `tools/overprint/**` (not `wall/`) |
| C4 | Jam's stage and the body | `tools/jam/{stage,session}/`, `tools/jam/JamView.tsx`, `tools/jam/ui/`, `blocks/looks/body/` |
| C5 | Decks and Bend | `tools/jam/{decks,bend}/`, `tools/jam/{controls,store}*.ts`, `blocks/dsp/{trade,tension,freeze,groove-steal,density,memory}/` |
| D1 | The wall, breeding, taste, Find a match | `modules/overprint/{breed,match}/`, `core/arrange/taste/`, `tools/overprint/**`, `modules/overprint/**` |
| D2 | The Deep End | `tools/jam/deep/`, `blocks/deep/**`, `blocks/dsp/{couples,skin-swap,telephone,familiar,seance,wrong-door,spill,gearbox}/` and any of its own |
| D3 | Controllers, Learn, Jam polish | `tools/jam/controllers/`, `tools/jam/**` (not `deep/`), `modules/jam/**`, MIDI permission wiring |
| D4 | Pipeline steps and ready-made workflows | `modules/{horizon,overprint,jam,cabinet}/pipeline*.go`, `modules/pipelines/templates_music.go`, `pipelines/steps/music.tsx`, at most three new steps |
| D5 | Ask, Ableton set writer, Horizon polish | `core/arrange/ask/`, `core/arrange/als/`, `tools/horizon/**`, `modules/horizon/**` |
