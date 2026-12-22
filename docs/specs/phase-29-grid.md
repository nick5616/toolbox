# The beat grid (Phase 29, package A3)

Code: `sidecar/toolbox_sidecar/grid/`. Entry points: `analyse.fit_grid` (one
signal), `register.register_files` / `register.offset_scores` (how far one file
sits from another), `tempo.match_tempo` (half, same or double time).

## How it works

1. **Onsets at audio rate.** A 5.8 ms spectral flux finds the hits; each is
   then re-timed on the waveform (where a 1.5 ms energy envelope leaves the
   floor).
2. **First guess.** Autocorrelation peaks of the onset envelope, plus their
   halves and doubles. Each candidate is scored by periodicity, a prior near
   122 BPM, whether kick and snare take turns at that beat length, and how much
   of the onset weight sits on its 16ths over the whole file.
3. **One constant tempo.** A comb search over the period, then weighted least
   squares on the onsets near beats and eighths. Steady when the median distance
   from a beat to its onset is under 10 ms (SPEC's rule) and at least 35% of
   sounding beats have an onset within 30 ms.
4. **Otherwise a grid per bar.** Tracked beats, each moved to its onset, then
   straightened locally; `barsMs` holds every downbeat.
5. **Downbeat** from kick, snare backbeat, chord changes, loud beats, section
   jumps and where the file starts making sound.
6. **Loops.** A file of up to 75 s whose length is a whole number of bars at a
   tempo its hits agree with is exact and `confirmed`. Sparse sounds (a pad)
   get the power-of-two tempo nearest 122, unconfirmed.
7. `problem`: `not-4-4` (accents repeat in threes), `drifts` (bar lengths move
   more than 8%), `no-beat`.

Stems of one song share one grid: from the drums when they have any, else the
sum (also when drums cover only part of a loose song and the sum fits better).

## Benchmarks

Generated sounds (true values known):

| File | Tempo found | First downbeat: true → found | Error | Median onset error |
| --- | --- | --- | --- | --- |
| click-100 (4 min) | 100.000 | 0 → 0.00 ms | 0.00 ms | 0.00 ms |
| click-128 (4 min) | 128.000 | 250 → 249.69 ms | 0.31 ms | 0.01 ms |
| song-a stems | 100.000 | 180 → 179.81 ms | 0.19 ms | 0.06 ms |
| song-b stems | 128.000 | 420 → 419.81 ms | 0.19 ms | 0.05 ms |
| kit-120, kit-136 loops | exact | 0 → 0 | 0 | 0.0–13 ms (soft bass attacks) |

Three real songs (stems; no hand-made ground truth, so fit errors only, and how
many chord changes fall on each beat of the bar as a sanity check of the
downbeat):

| Song | Tempo | Grid | Median onset error | Chord changes on beats 1/2/3/4 |
| --- | --- | --- | --- | --- |
| Creep (Radiohead) | 92.13 (median bar) | per bar | 10.9 ms | 33 / 6 / 4 / 2 |
| Misery Business | 173.000 | steady | 1.0 ms | 62 / 4 / 4 / 19 |
| Love Field | 142.003 | steady | 0.8 ms | 45 / 24 / 10 / 20 |

Love Field's drums enter a third of the way in; the grid is fitted on them and
carried back. An earlier version of the tempo picker read it as 93.6 (two
thirds): its beats then fitted no better than 29 ms, which is why step 2 now
asks whether the 16ths hold.

## Beat This!

Not compared. `beat_this` 1.1.0 installs from the package index, but its model
weights are on a host this workspace can't reach (403), so there is nothing to
run. SPEC's ten hand-checked songs don't exist here either. Both are still to
do on a machine that has them.

## Where it can be wrong

- Half or double time on material with no backbeat.
- The downbeat of a song whose kick, chords and sections disagree.
- A live band: per-bar lines are good to about 10 ms, not 1.
- 3/4 is only noticed when the accents clearly repeat in threes.

Registration (`register_files`) is tested on generated hits to within 3 ms.
