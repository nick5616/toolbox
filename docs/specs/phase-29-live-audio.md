# Phase 29: live audio

The one mixer (`frontend/src/blocks/live-audio`, `frontend/src/blocks/dsp`), how to use it, and what has been measured. Contract: `blocks/live-audio/types.ts` and `core/arrange/sound.go`.

## Pieces
| Piece | What it is |
| --- | --- |
| `core.ts` | BoardCore. Plain TypeScript, deterministic. Renders in segments that never cross a multiple of 128 frames, an event, a loop end or a window edge, so live and offline give the same samples at any chunk size. |
| `sources.ts`, `insert.ts`, `levels.ts` | Clip reading (windowed-sinc varispeed), a device with its parameters, bypass and loudness trim, meters. |
| `worklet.ts`, `engine.ts` | `createLiveEngine()`: decode on the page, Int16 to the audio thread, meters, log, capture. |
| `render.ts`, `render.worker.ts`, `renderSound.ts` | `renderSound(plan, urlFor)`, the same core in a worker. |
| `viz/edit/soundHost.ts`, `core/viz/sound.go` | `RenderBroker.RenderSound`: the window renders, Go receives 32-bit float WAVs with acks. |
| `blocks/dsp/lib` | Filters (biquad, SVF, LR4), delays, envelopes, limiter, K-weighting, FFT, phase-vocoder and grain pitch shifters, resonator bank, FDN reverb, seeded RNG, note values. |
| Devices | `eq3`, `filter`, `limiter`, `echo`, `reverb`, `gate`, `stutter`, `tape`, `width`. |

## Rules the code adds to the contract
- **Two clocks.** `SoundPlan.events[].sec` is output time from the start (a log's `session`). Clips, curves, windows, chords and `setAt` are timeline time. Without jumps, loops or tempo moves they are the same. To render a performance again, use `events = log.map(e => ({...e, sec: e.session}))` and set `seconds` to the captured length.
- **Stop and play are logged** as `master` `play` 0/1 (plus a `jump` if the playhead moved while stopped), so a re-render follows them. Stop fades 10 ms, then devices forget their sound and curves take over from live touches again.
- **A live touch wins over a curve** until the next stop, or an `update` that changes that value in the plan.
- **Master inserts** apply to the mix of a plan without `stems`. With `stems`, the mix is the exact float sum of the lanes.
- **The safety limiter** (-0.5 dBFS, 1.5 ms look-ahead) is on live output. `capture` removes its delay. `renderSound(..., {safety: true})` applies it to match a capture; renders for Go don't, so a mix can exceed 0 dBFS before mastering.
- **Fair loudness** trims a device (unless `fair: false`) towards its input's K-weighted level: down to -24 dB, up to +3 dB, holding while the input is silent. `eq3`, `filter`, `limiter`, `gate`, `stutter`, `tape` and `width` opt out.
- **Buffers are 16-bit**, so a float source over 0 dBFS is clipped on decode.
- Inserts on side lanes read curves and windows in the master's timeline, also while that side has jumped or looped on its own.
- Before the first play, devices run (so a struck note sounds) but are reset when play starts.

## Measured (cloud VM: 2 shared cores, software audio device)
| What | Result |
| --- | --- |
| Live capture against offline re-render, through the real worklet (`vite build`, `vite dev` and inside the app), with jumps, loops, tempo, crossfader, mutes | identical samples |
| Scripted performance in irregular chunks against offline (`core.test.ts`, with stop, seek, snapped mute, triggers) | identical samples |
| Exported stems summed against the mix | difference 0 |
| `set()` to the change leaving the engine (40 tries) | median 2.9 ms, range 2.8 to 10.8 ms, includes the limiter's 1.5 ms |
| Reported control-to-speaker latency | 38 to 50 ms, of which 32 to 40 ms is the VM's own output buffer |
| BoardCore, 8 lanes, share of real time (`bench.test.mjs`, machine busy) | bare 3%; EQ and filter each 14 to 18%; plus 2 reverbs, 2 echoes, stutter, gate, width, limiter 28 to 35%; all with varispeed 22 to 46% |
| Audio thread load in headless Chrome, 8 lanes with EQ and filter, 2 reverbs, 2 echoes | 22 to 30% |
| `RenderSound` from Go: 136 s, 4 lanes, mix and 4 stems (240 MB) | 45 s, most of it the QA bridge; the same render into page memory takes 17 s including 4 s of decoding |

## Only her Windows PC can tell
- The real output delay of WebView2 on her sound device. The engine adds about 3 ms; SPEC's 40 ms target leaves 37 ms for Windows.
- Dropouts over 10 minutes, and the load with Geode and two Deep End instruments (not built yet).
- How fast WebView2 carries raw messages, which sets how long a long render with stems takes.
- Whether it sounds good. The devices are tested for level, safety and behaviour, not by ear.

## Running the checks
```
cd frontend
npx vitest run src/blocks/live-audio src/blocks/dsp --no-fsModuleCache
npx vite build -c src/blocks/live-audio/harness/vite.config.mjs
npx vite preview -c src/blocks/live-audio/harness/vite.config.mjs &
PLAYWRIGHT=<path to playwright> node src/blocks/live-audio/harness/run.mjs http://127.0.0.1:9462/
```
`--no-fsModuleCache`: vitest's disk cache keeps `dsp/registry.ts`'s old file list, so a newly added device is silently missing from tests (run `npx vitest --clearCache` once after merging).
