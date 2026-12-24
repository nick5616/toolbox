# Phase 29, round 5: many songs, long sets, her hands on everything (Nicole, 2026-12-23, night)

Outranks SPEC.md and rounds 2 to 4 where they differ. The rules of round 3 hold. Her words:

> "i think it's actually more useful to take out tracks because when you bring them in, you have no control of what it takes out. i'd also like if you could mix in, and just distribute among that one and the one it's taking the space of. like remove from and mix in are now the inline options. also it should let you put more down if you move the stuff in the way beforehand"

> "overprint should be able to support wayyyy more than 8 songs, and accomodate wayy more concurrent stuff going on, and you should be able to slide how much each track shows up, and decide yourself what is too much. it's too conservative right now, and also mess with it doesnt change the flow of it too much like the overall arrangement, you know what? let's have a mess with it panel with a slider for arrangement, sounds, and what parts of the tracks play."

> "i am noticing big fat sound waves are not making any noises" … "in the overprint, desaturate the color of the wave at that point if it is going to be muted in some way, proportional to how muted it will be. and other color coding too."

> "i would like if you could decide hey i dont like this section and rearrange it in a right click menu"

> "i got 8 fully stemmed out songs in overprint rn and it's making me think about jam. it would be so cool to be live djing like 8 different things like an 8 way cross fader but realtime more intricate into how it blends with whatever else is playing. you can slide up on each of the 8 songs to up their stems and also rearrange what belongs to what, and as you slide up, it slides the others down accordingly to accomodate, unless you check a box that says strictly add/subtract, and it will do it. and yeah just make this shit fire, you feel me? and make each stream have its own effect chain rather than sharing for everything, and this goes for all of the tools."

> "and make it to where i can extend the canvas and reflow and get more out of each song. I wanna make like a 30 min set of like many songs" "this is for jam and overprint"

## P, the engine (blocks/live-audio, core/arrange/sound.go, a PCM service)
1. **Any number of songs.** Audio is streamed, not held: each file is decoded once by Go (FFmpeg) into a raw 48 kHz 16-bit PCM file in the arrange cache (temp then rename, budgeted by size, least recently used goes first, never one in use), and the window reads it in pieces of about ten seconds over the media server's byte ranges. The engine keeps what is near the playheads (about 30 s ahead, a little behind, the loop and cue points it is told about) plus an LRU of what it had, within a budget of about 300 MB whatever the number of files. Playing starts when the pieces under the playhead are in: well under a second for 40 files. A jump plays as soon as its pieces are in; hot cues and loop starts are kept ready.
   A piece that isn't there is silence with a 5 ms fade, reported (`missing` in the state), asked for first, and heard the moment it lands. One bad file never stops the others.
   Offline rendering reads the same way, so an export of 60 files works in the same memory. Live and offline stay sample for sample the same.
2. **Any number of decks.** `SoundLane.side` may be any id ("" = the master's), each with its own transport, strip and insert chain; `a`, `b` and the crossfader keep working as they do.
3. **Its own effect chain for every stream**: lanes and sides carry their own inserts with state that survives plan updates (add, remove, reorder, bypass without a click), and cost nothing when bypassed or silent. 64 lanes with 2 light effects each must run in real time on one core of a slow laptop with room to spare; say what it costs.
4. `level(sec)` for the bed: how loud each lane will come out, so the picture can be honest: a cheap function over a plan (clip envelope × lane gain × side), no audio needed.

## M, Overprint's engine room (Go: modules/overprint)
1. **No ceiling.** No song limit (inks repeat with distinct shades), no "too much": the craft floor only advises, and nothing she places is refused, muted or thinned. `muteDoubles` becomes advice too: a doubled part plays if she put it there.
2. **How full**: `Print.Density` 0..1 for the whole print and `LaneMix.Presence` 0..1 per track ("how much it shows up"): moving a track's presence adds or takes away its appearances (best places first, reversible: the same value gives the same places, locked and hand-placed blocks stay), 0 = never, 1 = everywhere it has sound. New prints start fuller than today: with many songs, several voices trade lines, bands stack by part, 3 to 6 stems from different songs at once.
3. **Taking space**: `Lane` with how "mixin" shares a stretch with whoever holds that place (`MixIn(doc, print, source, from, bars, with, how)`: "share" = both play, trading phrases and tucked under each other by level and band; "on top"; "instead"), and `TakeOut(source, from, bars)`. "Bring it in" never removes anything unless she chose "instead". Whatever changed elsewhere is named.
4. **Mess with it**: `MessWith(doc, id, {arrangement, sounds, parts}, seed)`, each 0..1. Arrangement: really different flow (order and kind of sections, lengths, who leads, drops, builds, breakdowns, a new form), up to a whole new shape at 1. Sounds: twists, levels, swing, effects, which kits. Parts: which stretches of each song are used. 0 leaves that side exactly alone. **RearrangeSection(section, seed)**: the same for one section only.
5. **Long sets**: `Extend(doc, print, minutes)` and new prints of any length up to an hour: a set of many songs with a flow (openings, peaks, breathers, blends between songs by key and tempo, the tempo may travel slowly across the set if that is easy, else one tempo per stretch with a clean change), every song used for more than one of its parts, nothing repeated exactly unless on purpose. "Get more out of this song" gives one song more room using what the print hasn't used. Planning a 30-minute set of 12 songs takes a few seconds at most.
6. **Effects per track**: `LaneMix.Effects []EffectUse` (order, on/off, amount and parameters) rendered as that lane's own chain.

## B, Overprint's bed and panels (TS)
1. Inline on any lane, at the pointer: **Take out** · **Mix in** (then: Share the space with <who>, On top, Instead of <who>). Dragging across any empty stretch of a lane offers it for that stretch, also after she moved things away: whatever is empty can be filled. "Something else" and undo as now.
2. **Honest colour.** A wave's saturation at every point is how loud it will really come out there: full ink where it plays at full level, paling to grey as it is turned down, ducked, faded or silenced (twists, mutes, solo elsewhere, levels), hatched only when silent. Colour coding that helps at a glance: sections tinted by kind (intro, verse, chorus, drop, break…), voices, drums, bass and music told apart by texture, the chorus parts of a song marked. A small legend on demand.
3. **Presence** slider on every lane head beside level (or one slider with two modes if that is clearer), and "How full" for the print.
4. **Mess with it panel**: three sliders (Arrangement, Sounds, Which parts), Go, Another, Put it back, a short list of the last ideas to return to.
5. **Section menu on right click** anywhere in the section's column head and on empty bed: Rearrange this section, Something else, Continue, New section after, Duplicate, Move, Delete, Rename.
6. **Effects per track**: a small rack in the lane's ⋯ and a fold under the lane: add from the devices in blocks/dsp, reorder, bypass, turn knobs live, copy a chain to other tracks.
7. **Long canvas**: 30 minutes and 40+ lanes stay fast (draw only what is seen), a mini map of the whole set on top, fold songs, hide unused lanes, jump to section, zoom that remembers. "Make it longer" (5, 10, 20, 30 min) and "Get more out of this song".

## J, Jam as a many-song mixer (after P)
1. **The Mixer**: one tall fader per song (as many as she likes, 8 and more visible at once), each with its art, colour, now-playing part of the song, and its stems as small faders inside that open when wanted. Sliding a song up makes room: the others come down by how much they fight it (their voices under a new voice, their bass out of the way of a new bass, equal power overall), in real time, with the pull shown on the other faders as ghosts. **"Strictly add/subtract"** switches that off. Letting go of a pull puts them back only if she moves the fader down.
2. **Smart blending** follows what is heard: one bass at a time by default, voices trade, drums lock to the beat, keys that clash get a tilt or a shift offered; every automatic move is visible and can be grabbed.
3. **Stems belong where she puts them**: drag a stem from one song to another song or into a new stream; a stream is any set of stems with one fader, one transport and one effect chain.
4. **Its own effect chain per stream and per stem** (Decks, Bend, Deep End and Cabinet effects can sit on any of them).
5. **Long sets**: songs are walked through, not looped; next parts and cues ready; a queue of what comes in next, a set clock; recording and "Open in Overprint/Horizon" for a 30-minute take.
6. The creature stays: it grows from everything on stage.

## K. Keys, and "at once" (2026-12-24)
- "if we dont already have it, we should have an option to formant shift each track within each song to match the key of the host": the Keys panel in Overprint (beside the sheet) and in Jam's mixer. Built.
- "i have 8 songs and when i remake it, it only ever puts like 3 at a time even though i have it set to 6": her sheet had 3.5 tracks on average from 2 of the 8 songs. Built: about 5 on average (6 where it is full) from all 8.
- "use the album art metadata as the color encoding if available": Overprint, Jam and Horizon. Built.
- "in jam, when you queue up and a song is added and it scales up, scale down the one that has been there the longest and get rid of it too". Built.
- "take a pass at improving performance across everything". Done; numbers in docs/DECISIONS.md and the handover.
- "the drum patterns can be a bit much like repetitive. less is more so add breaks, and also make it easy to choose a pattern per section or group of sections". Built.
