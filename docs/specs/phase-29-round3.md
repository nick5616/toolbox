# Phase 29, round 3: compose in Overprint (Nicole, 2026-12-23)

These outrank SPEC.md, and phase-29-round2.md where they differ. Her words:

> "let me actually compose using this tool. That means two things: make it easier to automatically fuck with it and make something that sounds better quickly (iterating randomly), and it should give a high degree of _usable_ control, in being able to tweak the output to something solid."

> "I don't know what the track at the bottom that shows when you select a track is, there's a black rectangle at the beginning and you can move it, but you have no idea what youre even moving tbh. you cant hear it and you dont know what clicking anymore buttons will do after moving it. also one track, the paramore vocals start with nothing so if i laid down the beginnning would it lay nothing? […] If the bottom bottom track is the sample from which the active track takes, show the portion that is being played on that."

> "I would like to have buttons on the right side of the track, like a 3 dots and a menu to save space. one button should be to export just that track, say, if you like the bassline you just made. also there should be a randomize button that shuffles the components on the track."

> "I feel like we could improve on the angles, and also allow multiple at once? […] also i look at the angles and im like wtf is any of this?"

> "being able to change the swing is game changing like ooh i actually made some good shit. I would like visual feedback that things took effect though. for things with lasting changes, id like to see the UI state update while those changes last. for updates, a toast is fine. like groove markers showing up on the affected tracks when you slide swing. You should know if clicking a button caused a change to the thing you are currently listening to, and if it doesnt take effect, the UI should say so like hit play again or something and the play button text should change too."

> "the graphics are really pretty. i wish i could color pick every single track tho so i could color the art. […] I now found the color picker. show the color next to the name tho."

> "I basically made some fire beat like just bassline and drums, and if i was able to layer vocals easily like how i want just be able to lay it down and cut it around and just get words on beat, this sick ass beat, it would be soooo good. same with any track for that matter. track manipulation is a weak point."

> "also i would like to see all the stems i added, at least there, for all prints, and to be able to add what i want in there. […] what are keepsakes? Id love to be able to hear them. same with all sounds tbh. i also wish i could turn tracks up and down."

> "i just tried to mash up four songs and it's not really using them as much as id like. […] i wish i could say i need the instruments from creme de la creme to come through."

> "i wish you could say, you there, track right here, you are blank rn but i want to see something from you. come on in. no thats not it, something else. there we go! i just noticed you can switch which track plays for a given instrument at that time, but id like to be able to play multiple at the same time too. also to be able to mute, solo, and modify pattern and loose"

She likes it ("much, much better", "the graphics are really pretty", individual tracks are "actually pretty good"): keep the look and what works.

## Rules
1. Everything in round 2 still holds (no built-in sounds; sounds good first; real files by real hands).
2. **Plain words.** Every label says what you will hear or what will happen: a verb and the thing. No label needs explaining. No paragraphs in the UI.
3. **Hear anything.** Every sound, stretch, keepsake and stem has a way to play it, right where it is.
4. **Lasting changes look lasting** (a lit control, a marker on the lane, a chip) for exactly as long as they last. One-off changes get a toast with Undo.
5. **Never leave her guessing whether what she hears is what she sees.**
6. Every change is one undo step. Dragging a slider is one step.
7. Mouse first, at human speed; keyboard too.

## What is already laid (architect)
- `Track.ink`, `SongGroup.must`, `Print.{mix,swing,swingGrid,twists,drums}`, `LaneMix{source,gainDb,groove}`, `Twist{id,amount,seed,off}` in document.go; `BuildScore` applies levels, swing and twists over the blocks, never into them. `Press.marks` says where they are heard (`twist: "swing"` or a twist's ID). `Menu.twists` lists them.
- Swing on recordings is real: a swung copy is cut from the straight one (`core/arrange/warp/swing.go`), beats exact, a second or two per stem. Voices stay straight unless a lane says "swing". Pattern one-shots swing in `BuildScore`; `Drumming.swing` is now always sent as 0 by the window.
- Session: `editPrint` (public), `setMix`, `setSwing`, `setTwists`, `lane(source, "fill"|"shuffle", from, bars)`, `bringSong(group, parts)`, `messWith(amount)`, `exportLanes(sources, name)`; state `thinking`, `idea`. Go stubs for these in `service_compose.go`.
- `ui/Stone.tsx` and `ui/outline.ts` are split out of PressRoom.tsx.

## F1, the engine (Go: modules/overprint only)
- **Lane** fill: "come on in". Uses this track where it is silent on the print (or in the asked span), taking whole musical stretches (the song's own sections, phrases that are really sung/played, never silence), in key and on the grid, placed so it helps: a second voice answers in the gaps instead of talking over the first unless the span was asked for by hand (then it plays there, full stop). **shuffle**: other material and another order in the places the track already has; same total presence, musical lengths (4 and 8 bars, sometimes 2 for a turn), sometimes a chop, a repeat or a rest for effect. Each seed is audibly different; never the same as now; locked blocks stay. `said` names it: "Vocals: the second verse, from bar 17".
- **BringSong**: the song's asked parts plainly heard in at least half the print, as the main band/voice in some sections, others make room there (swap, don't pile up).
- **MessWith**: 2–4 changes at once by amount (shuffle a lane, swap a section's drums/band/voice, bring in a blank stem, cut the band for a bar before a chorus, add or remove a twist, repeat a phrase). Must come out as good or better by `mash.Measure`: make several, keep the best, vary by seed. `said` lists them shortly. from/bars = where the biggest change is.
- **`SongGroup.must`** and four-song coverage: with 3+ songs every song's voice and band are used, in proportion, and layers from other songs sit together where they fit (say drums of one, bass of another, music of a third, keys permitting) instead of one band at a time. Measured: every usable stem on every wall print of a four-song sheet ≥ 12 % of the bars unless it is silent itself.
- **Twists** replace angles. 10–12 of them, each a pure edit of the built score with an amount, each obviously audible, all combinable, named so that anybody gets it. Start from: "Bass takes over" (every other section starts with only bass and drums), "Through the wall" (muffled until the first chorus opens up), "Chop the vocals" (syllables stuttered on the beat), "Echo the last word", "Call and answer", "Big build-ups" (filter and roll into each chorus), "Drop everything" (a beat of silence before the drop), "Half-time break", "Record gets stuck", "Telephone voice", "Strip it back" (loses a layer each time round, all back for the end), "Tape stop endings". Use only block fields, moves and effects that render today. Return exact Marks. Old angle IDs map onto twists (existing documents, pipelines, workflows and Ask keep working); the recipes, their menu entries and `Keep` go. Wall prints: whole mashups, about a third of them with one or two twists switched on, so they show up as chips she can take off.
- **ExportLanes**: one WAV to the Library of these lanes as heard on the print (levels, groove, twists), named by song and part.
- **Rest**: stems of the same song beside files already on the sheet (same name pattern, by `core/arrange/names`).
- **PhrasesOf** `Phrases(doc, source) []Phrase{bar, bars, label}`: where a voice's lines start and end in the song's own bars (to a sixteenth, from the study's sung spans and hits; words as labels when known), and for other stems their sections. The bed snaps and splits with these.

## F2, the bed (TS: PressRoom, SectionStrip, model, sections, looks/press, new files)
- **Every stem on the sheet has a lane on every print.** An empty lane says "Bring it in" (fill, whole print) and lets her drag across it to ask for that stretch; after a fill, "Something else" and "Take it out" sit right there until she moves on. Same after shuffling.
- **Lane head**: colour swatch (opens the picker; `Track.ink`, any colour), name, level (a small fader, dB, double-click = 0; also a wheel), M, S, and ⋯: Shuffle, Something else here…, Export just this track, Duplicate to…, Lock, Swing: follow/always/straight, Clear, Colour. The art and every picture of the print use the track colours.
- **Blocks**: drag body = move, both edges = trim, Alt-drag body = slip the sound inside, Ctrl-drag = copy, S or the blade = split at the pointer, Ctrl-click/shift-click/marquee = several at once, Delete, Ctrl+C/V/D, M mutes a block, double-click = play from here, fades on the corners, a block's own level. Snap: bar, beat, ½, ¼, **words** (a phrase's first word lands on the beat it is dropped on), off. Zoom and scroll the bed (Ctrl-wheel, and a fit button) so a beat can be worked on. A context menu on a block with the same things in words.
- **Words on the beat**: a voice's block can be "Cut into lines" (every phrase its own block, starting on its first sound); each line drops onto the beat; "Tighten" puts every line's start on the nearest beat/half beat of the print.
- **Several sources at once**: a section's seat opens a small list of songs with ticks (and a play button each); any number may be on.
- **Song heads**: "Bring in the band / drums / voice" (`bringSong`), and a lasting pin "always use" (`must`).
- **Pattern & loose** becomes real lanes: one per one-shot or loose sound, with head, level, M, S, colour and ⋯, grouped under a fold; click an empty place to add a hit, click a hit to remove it (at the zoomed-in grid), drag to move.
- Marks: twists and swing drawn on the lane they touch (swing as groove ticks on the off slices, pushed by the real amount and moving with the slider).

## F3, hearing and knowing (TS: Stone, PressControls, AngleRoom, SongsRoom, transport, session)
- **The strip says what it is**: "The original recording: Vocals, Misery Business", its colour, a play button that plays the chosen stretch by itself, click anywhere to hear from there; the parts this print uses are shaded, and while the print plays the part being read right now moves along it. The black rectangle becomes a labelled selection with edges ("bars 9–16, 8 bars"), snapping to phrases; one action: "Put it on the track at bar 17". Silence is hatched; a selection never starts in silence (it jumps to the first sound; choosing only silence says "Nothing plays here"). First selection = the first good phrase.
- **Hear anything**: a play button on every stem and sound in Songs, every keepsake, every seat option. One small auditioner outside the press engine, stops when anything else plays.
- **Keepsakes** become "Favourite moments": say so in one line ("Save a moment you love. New prints are built around it."), list them with play, put on the track, rename, remove.
- **Knowing**: the session tracks what the ears have. States: heard now; coming (making a stretched/swung copy: "Your change is being made… 3 s", you hear the old one until then); needs a replay (behind the playhead, or the engine had to stop). The Play button says it: Stop / "Play again to hear it" / "Making it…". A change ahead of the playhead says "Coming up at bar 33" with a jump. Changing tempo or key while playing keeps playing.
- **Swing** moves out of the pattern fold to the front: amount, 8ths/16ths, on every lane, lit while on. Pattern controls read `print.drums`, never local state.
- **Mess with it**: one big button by the sheet with a small amount, its result said in words with "Keep it", "Another", "Put it back"; it plays from where the change is. Quick, repeatable, playing on.
- **Twists** where Angle was: toggles with a line of plain words, amount when on, a play button that jumps to a place where it is heard, the lit ones as chips by the transport. The Angle room, Keep and "Angle: …" go; Finish stays with the controls.
- **Rest of the song**: when a song has stems beside it that aren't on the sheet: "Misery Business has 1 more stem in that folder: Vocals. Add it".
- One-off changes: a toast with Undo. Never a toast for something already visible.
