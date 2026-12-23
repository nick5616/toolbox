# Phase 29, round 2: what Nicole said when she played with it (2026-12-22/23)

These outrank SPEC.md wherever they differ.

> "dont put your bullshit ai stems in there by default. i have to remove them anyways. also all of them are really buggy, the different experiences. they could be so much better like i see the vision. all of them"

> "on overprint i supply 4 stems for 2 songs so 8 stems in total and i see some sparse trash that doesnt actually use everything i gave it. the whole point is to make stuff that SOUNDS good. this tool was created for mashups and remixes. Not the bass of one song playing for 90% of it and then the vocals come in in sparse chops or some shit. no."

## Rules for everyone
1. **No tool ever loads, writes or offers a sound she didn't bring.** No built-in loops, no "lend me some", no auto-filling from the Library, nothing written to the Library by itself. An empty tool is a beautiful invitation to drop files, and the last piece she made reopens as she left it.
2. **It must sound good first.** Musical results beat clever ones. Use everything she supplies.
3. **Test with real files, the way she works:** `/home/claude/w/real/` has three full songs as four 25-45 MB FLAC stems each (named like Toolbox's own splitter names them: `Artist-Title (Lyrics) [id] - Vocals.flac`), full-mix WAVs, and `my sounds/` (four 8-bar parts of one idea at 173 BPM). Media responses stop at 4 MiB: anything that reads a file must join ranges (`fetchAll`). Never commit these files, names from them, or screenshots of them.
4. **Real hands:** drive the UI by mouse, wheel and keyboard at human speed, not through dev handles (except to pass file paths in, since native pickers and OS drops can't be driven here). Do the whole session a person would: open, drop a song, play, change something, undo, drop a second song, close, reopen.
5. **Names:** show "Vocals", "Drums"… and a clean song title (no `[id]`, no "(Official Audio)", "(Lyrics)"), never eight copies of "Paramore-Mi…". One shared helper: `frontend/src/lib/songName.ts` and `core/arrange/names` (E2 writes both; same test vectors).
6. **Every stem of one song dropped together is one song:** same grid, one tempo, starts in time.
7. Every control you see must do something audible or visible the moment it's touched. Anything confusing gets fixed or removed. Fewer things that work beat many that almost do.
8. Report honestly. "Works" means you did it by hand with real songs and looked at and measured the result.

## Seen by the architect with her kind of files
- Jam: her four stems were added on top of four built-in loops; the session stayed at the loops' 104 BPM instead of the song's 173; grids stayed empty; every channel read "Paramore-Mi…"; all on side A.
- Horizon: auto-loaded "Jam loop …" files from the Library beside her four parts, took their tempo (103.6), then complained that her sounds don't fit; parts of one idea got four different grids (173.0, 86.5, 173.0, 93.4) and 8/4/8/4 bars; the drawn stroke produced a flat, thin land and a three-sentence complaint across the picture.
- Overprint: 8 stems in; a 56-second print; 3 of 4 stems of one song unused; the vocal in four short chops; one block repeated.
- Cabinet: read the first 4 MiB of a song (54 s of 198), so the length, tempo (113 for 173) and chords were wrong. It also ran its sound from built-in loops.
