# Phase 29: ready-made music workflows

Twenty concepts (SPEC "Ready-made workflows"). The build was approved before
the concepts were starred, so the building agent chose. Fourteen ship, in
`modules/pipelines/templates_music.go`.

## The twenty

"Ships" = in the gallery. "Stems" means the Stem Splitter step: it splits a
whole song and passes files that are already stems straight through.

| # | Concept | Input → steps → leaves behind | From | Ships |
|---|---------|-------------------------------|------|-------|
| 1 | EDM remix | song → Stems, Grow a path (club form), Jam stage → mix, stems, scroll, a Jam with four hot cues | starter | yes |
| 2 | Pop banger | song or parts → Stems, Grow a path (pop form), Visualizer → mix, stems, 20 s hook with a moving cover | starter | yes |
| 3 | Living song | song → Stems, Grow a path, Living page → one web page that never plays the same twice | seed | yes |
| 4 | Evil twin | song → Stems, Grow a path (twin), Living page → one page, two pieces, a slider between them | seed | yes |
| 5 | One sound only | one recording → Loop kit (one sound), Grow a path, Living page → a kit, a piece, a playable page | seed | yes |
| 6 | Score kit | theme → Stems, Loop kit (layers), Living page → calm/tense/danger loops, cue sheet, try-out page | seed | yes |
| 7 | Graveyard shift | old loops → Grow a path (best three), Cabinet, Print and fold → a piece, a far-off version, two postcards | seed | yes |
| 8 | Exploded view | song → Stems, Print and fold (map) → a poster of how it works | seed | yes |
| 9 | Music box strip | song → Stems, Print and fold (music box) → a strip to punch and crank | own | yes |
| 10 | Slow letter | song + words → Stems, Grow a path, Living page (slow) → a letter that opens over a week | own | yes |
| 11 | Arrangement solitaire | song → Stems, Loop kit, Print and fold (cards), Living page (table) → a card deck, rules, a table that plays your row | own | yes |
| 12 | Field guide to your sounds | any sounds → Print and fold (guide), Living page → a pocket book and a page to hear them | own | yes |
| 13 | Blind date sleeve | two songs → Stems, Pull a print, Print and fold (sleeve) → a record sleeve to give one person | own | yes |
| 14 | Same hands | song → Stems, Replay a performance → the same moves played on any song | own | yes |
| 15 | Window radio | song → Stems, Grow a path, Living page (hour) → a page that sounds different at night | own | no: too close to Living song (the page mode exists) |
| 16 | The argument | two songs → Stems, Transcribe, Pull a print, Visualizer → vocals answering each other as a chat | seed | no: needs transcripts, not available to prove here |
| 17 | Yearbook | a Jam move a week → Replay → a piece made only from them | seed | no: needs a year of saved moves and a collector for them |
| 18 | Tide table | songs → BPM & Key, Make a table, Print and fold → a printed table of which songs can cross into which | own | no: needs a sheet kind that reads a table |
| 19 | Understudy | song → Stems, Cabinet, Jam → a rehearsal copy with your part taken out and a click | own | no: little to come back for |
| 20 | Ghost walk | field recording → Cabinet (No Far Side), Living page → a page for one place at one time | own | no: nothing in it needs the second tool |

## The five tests, for what ships

The swap test is written for genres. Workflows without a genre word are tested
by swapping their noun: the steps have to change.

| Workflow | Swap | Artifact (other than song/stems/video) | Why Toolbox | Second run | Use |
|---|---|---|---|---|---|
| EDM remix | Its form is mix in, two drops with the chopped hook, mix out; pop's is not. | song (and a Jam) | Splitter, Horizon and Jam; by hand it is an evening in a DAW. | Another song, or another seed, drops differently. | Play it from its hot cues; open the piece in Horizon. |
| Pop banger | Cold open on the hook and three returns that each add something; not the club form. | song and video | Splitter, Horizon, Visualizer. | Which hook it finds is different for every song. | Post the hook; edit the piece in Horizon. |
| Living song | A "living poster" would need other steps. | yes: a web page | Splitter, Horizon, page. | Every song makes a new one; every play is new. | Email it; open offline. |
| Evil twin | Needs the twin piece and the two-piece page. | yes: a web page | Splitter, Horizon, page. | You want to hear what your next song's twin is. | Swap at any bar; both pieces open in Horizon. |
| One sound only | A "one song only" version would cut, not synthesise. | yes: a kit and a page | Loop kit, Horizon, page. | A door, a cough, a spoon: all different bands. | Loops and hits are WAVs for any tool. |
| Score kit | Calm/tense/danger are cut as layers that swap on the bar. | yes: loops, cue sheet | Splitter, Loop kit, page. | One per scene or level. | A game loads the folder; a game master uses the page. |
| Graveyard shift | Without the best-three choice it is only a mix. | yes: postcards | Horizon, Cabinet, Print and fold. | A different heap digs up different ideas. | Print and post; open the piece. |
| Exploded view | A map, not a treatment. | yes: a poster | Splitter, listening, Print and fold. | Every track has another shape; hang them side by side. | Print at A3 or A4. |
| Music box strip | Punch holes, not audio. | yes: a strip | Splitter, note finding, Print and fold. | Each tune is a new strip in the same box. | Crank it. (Not yet tried on a real box.) |
| Slow letter | A letter needs a person and days. | yes: a page | Splitter, Horizon, page. | A new person, a new letter. | Send it; it opens a layer a day. |
| Arrangement solitaire | Cards and a table, not a mix. | yes: cards, rules, page | Splitter, Loop kit, print, page. | Every deal is a new game; every song a new deck. | Cut out the cards; the page plays your row. |
| Field guide | Names and drawings come from the sounds. | yes: a folded book | Print and fold, page. | A new walk, new species. | Fold it and carry it. |
| Blind date sleeve | A meeting of two songs; with one it is only a print. | yes: a sleeve | Splitter, Overprint, Print and fold. | Every pair is a new date. | Hand it to someone; open the print in Overprint. |
| Same hands | Change the moves and it is a different hand. | no: a mix and stems | Splitter and Jam. | Run it on ten songs to hear the hand. | The mix and stems open in any tool. |

Eleven leave something that is not a song, stems or video; at least five were
required. Same hands is the weakest of the fourteen.

## Times

Measured on a two-core Linux machine, slower than a Mac, with generated test
songs of about two minutes given as ready stems. Splitting a whole song first
adds the Stem Splitter's own time, which was **not** measured (no model
offline). The first listen to a song adds about 15 s; later runs reuse it.

| Workflow | First set | Second set |
|---|---|---|
| EDM remix | 42 s | 38 s |
| Pop banger | 168 s | 172 s |
| Living song | 72 s | 64 s |
| Evil twin | 32 s | 29 s |
| One sound only | 28 s | 36 s |
| Score kit | 4 s | 4 s |
| Graveyard shift | 21 s | 22 s |
| Exploded view | 17 s cold, 2 s heard before | 2 s |
| Music box strip | 2 s | 6 s cold |
| Slow letter | 21 s | 19 s |
| Arrangement solitaire | 9 s | 9 s |
| Field guide | 3 s | 3 s |
| Blind date sleeve | about 30 s plus the beat check | about the same |
| Same hands | 13 s | 11 s |

## Choices worth knowing

- **Watch folders and schedules** ship off. Graveyard shift's "every Friday" is
  yours to turn on.
- **One pause at most:** only Blind date sleeve (Pull a print's beat check), and
  "Ask me about unsure beats" turns it off.
- **Local Chat** is not used by any of them.
- **Originals** are read, never written.
- **Pages** carry their sound inside, load nothing from the internet and were
  0.6 to 4.4 MB in testing.
- **Three new step types:** Cut a loop kit, Make a living page, Print and fold.
