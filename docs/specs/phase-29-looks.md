# Phase 29 look studies

Three playable studies for each tool, then one picked. The question for every frame: stop here at random, would you keep it as a wallpaper?

## Opening them
- In the app (dev or QA): `/?window=musiclab` for the index, `&study=<id>` for one.
- Without the app: `npx vite` in `frontend/`, then `/src/lab/music/index.html?study=<id>`.
- Sound: the file picker (voice, drums, bass and the rest, told apart by file name), or `?stems=url,url,url,url&name=…`. The mashup studies take a second song as `?stems2=…&name2=…`. Without stems a made-up song walks silently.
- Never commit anyone's audio, or a picture of a real song.

## Horizon

| Study | Layout and touch | Verdict |
| --- | --- | --- |
| `h-scroll` Handscroll | One wide painting. Pull a mountain up or down and the stem follows; wheel closer; tap to walk. | **Picked** |
| `h-leaves` Album leaves | Eight bars to a leaf; drag leaves into order. | Each leaf is pretty and the order is easy to change, but the song's shape breaks into tiles and every tile looks alike in a quiet stretch. |
| `h-screen` Moon screen | The song bent round a gate; turn it to travel, tap a seal to take a part out. | The loveliest single frame after the scroll. It loses: end meets beginning, so the shape has no direction, and editing on a curve is clumsy. Worth keeping as the square cover export. |

**Why the handscroll.** It is the only one where the whole song reads at a glance and still rewards a close look. Choruses are high ground, rests are bare silk, the voice is one red line you can follow with a finger. It passes the wallpaper test at every zoom: far out it is a range in mist, at eight bars it is a few large hills with pines and reeds. The empty sky is part of the picture.

## Overprint

| Study | Layout and touch | Verdict |
| --- | --- | --- |
| `o-wall` The wall | Nine prints, taped up. Hover to hear, drag one onto another to breed, T to tear. | **Picked** |
| `o-bed` The bed | One large sheet; slide the second plate into register; drag a squeegee across. | The best way to fix a beat grid, and the sheet is handsome. Keep the register strip and the squeegee inside the opened print. As a home screen it offers one idea at a time. |
| `o-squeegee` Long pull | Four long rows; paint where the second song goes down. | An editor more than a print. The stretched strips lose the roundness of the dots and it reads as a waveform view in two colours. It fails the test. |

**Why the wall.** Difference is the point of the tool, and the wall shows nine differences at once. Ten layouts and two inks give prints that are clearly siblings and clearly not copies. Any frame is a risograph poster sheet.

## Jam

| Study | Layout and touch | Verdict |
| --- | --- | --- |
| `j-creature` The creature | One body, centre. Wheel squeezes, drag lifts and drops, shift pulls voice from band, alt stretches, shake, tap an organ to mute. | **Picked** |
| `j-strings` Four strings | Each stem strung across the room; bend to filter, pluck to solo. | Clear and playable, a good instrument. Stopped at random it is four lines on black: an oscilloscope, well dressed. Fails the test. |
| `j-vessels` Vessels | Four glass flasks; draw the light up or down, tilt to filter, cork to mute. | Every gesture explains itself. The picture is four tinted bottles and flat bubbles, and the sound barely changes how it looks. Fails the test. |

**Why the creature.** It is one thing, so what happens to the sound happens to it, and someone across the room can see a drop land. Each stem is an organ (bell for bass, comb rows for drums, the folded heart for voice, tentacles for the rest, long frills for extra stems), so muting takes something away that you miss. It lights its own floor.

## What the features should be built inside
- Horizon: the handscroll, on `blocks/looks/ink`.
- Overprint: the wall, with the bed's register and squeegee in an opened print, on `blocks/looks/press`.
- Jam: the creature above the trays, on `blocks/looks/body`.

## Known weak points
- Ink: where two blocks of one part meet in different stages the change of pigment is quick; a single loop (four bars) makes a low, plain range if the loop itself is quiet; frame rate is untested on real graphics.
- Press: a tear or curl is drawn flat (no lift shadow inside the sheet); the reduced path has no curl; `spiral` can go dark when both songs are loud throughout.
- Body: it is a deep-sea animal every time, however different the song; the pulled-apart strands are faint on a dim moment; the reduced path has no floor or bloom.
- The lab's analysis is rough (energy, onsets, pitch, tempo). The tools use the engine's `arrange.prepare`.
