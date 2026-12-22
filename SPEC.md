<!-- Toolbox Phase 29. Approved by Nicole on 2026-12-22. Phase 28 (The Desktop) is archived in docs/specs/phase-28.md; every earlier rule still holds. The frozen contracts and package ownership are in docs/specs/phase-29-build.md. -->

# Horizon, Overprint and Jam: Toolbox spec

Dec 22, 2026 · @Nicole

## The idea

Three instruments, and a cabinet of strange effects, that turn finishing a song into something you look at, play with and don’t want to close. They make songs, and every song also leaves behind a picture made only from its own sound.

- **Horizon** is where you arrange your own sounds into a whole song by painting it as one long landscape.
- **Overprint** is where you remix or mash up any number of songs, each one an ink printed over the others.
- **Jam** is a live stage where you play with stems by hand and keep every move you make.
- **Cabinet** is a set of playable effects the other three can use, each one a small strange world you touch to change a sound.

|  | Horizon | Overprint | Jam |
| --- | --- | --- | --- |
| What you do | Paint a song you can see all at once | Print two songs on top of each other and breed the results | Put your hands on the sound |
| Starts from | Sounds and parts you made | Songs, stems, loose sounds | Any stems |
| What it’s for | Knowing what happens next | Finding the one collision you’d never have tried | Making something that only happens once, then keeping it |
| Made of | Mineral pigment and ink on a long scroll | Two spot inks and paper | Metal, glass, and things that shouldn’t exist |
| Leaves behind | Stems, and a scroll | Stems, and a print | A recording, and an editable map of every move |

Proposed as Phase 29, module IDs `horizon`, `overprint`, `jam` and `cabinet`, category Audio. Written against the Toolbox repo at commit `a6dcc44e` (2026-12-14). They share an engine in `core/arrange` and pieces in `frontend/src/blocks/arrangement`, because Toolbox tools never import each other.

**Three ideas run through all of it**

1. **Every sound has a body.** Each file is drawn from its own audio, the same way everywhere. Its outline is its envelope, its grain is its noise, its color is its brightness, its height is its pitch and its gait is its rhythm. After a day you know your sounds by sight, and you can arrange with your eyes.
2. **Bloom.** Every part has a life, from one lonely note to completely overgrown. One good loop then holds a whole song’s worth of change.
3. **Nothing is lost.** Every path, print and take stays. Undo rewinds. Being reckless costs nothing.

## What finished songs do

There is no formula, and the numbers show it. This comes from measuring 25 finished tracks: split stems from Toolbox and Ableton, plus a few downloads. Twelve had four separate stems. The measures are simple and the sample is small, so read this as evidence against rules, not as a recipe.

| Question | What the songs show | What the tools do about it |
| --- | --- | --- |
| Does a song need a big build? | Loudness range runs from 2.0 to 13.4 dB. “Misery Business” is the flattest of all | Never require a rise |
| Where does the loudest point go? | Anywhere from 16% to 96% of the way through | Ask which moment you love, not where the climax is |
| How does change happen? | Of 157 clear turns, 84 came within 2 seconds of a part entering or leaving. The other 73 (46%) came while the same parts kept playing | Give each part a life of its own: Bloom |
| When does everything play at once? | First between 4% and 62% of the way in, then for 19% to 89% of the song | Starting full and holding back are both right |
| How long can an idea hold? | The longest stretch with no clear turn has a median of 53 seconds | Offer to stay longer: Linger |
| Is there one right shape for a song? | “Creep” by Radiohead has 12 clear turns. “Creep” by Frost Children, a different song with the same name, has 2, and one stretch of 164 seconds | Show many shapes and rank none |

**Unfinished tracks weren’t short of ideas.** Seven unfinished exports from the same folders had a median longest stretch of 24 seconds, against 53 for the finished songs. New things arrive often. What’s rarer is staying with one and letting it grow. Those exports are also shorter, so treat this as a hunch worth testing.

## Beauty and joy are requirements

These are acceptance criteria. A tool that works and fails these isn’t finished.

- **The wallpaper test.** Stop at any random moment. If the frame isn’t worth keeping as a wallpaper, the visual work isn’t done.
- **Every picture is true.** Nothing is decoration. Everything on screen comes from the audio, so muting a part removes it from the picture.
- **Ten seconds to sound.** From opening a tool to hearing a sound of your own change takes ten seconds or less. No setup form and no empty screen. It opens with the last piece playing, or three sounds from the Library already moving.
- **Touch answers.** Everything you grab moves with weight, makes a sound and settles. Hovering over a sound plays its best second, quietly.
- **Waiting is a show.** Pigment dries, the second ink goes down, the crystal grows. A render is never a spinner.
- **Funny, briefly.** Labels are short, dry and sometimes strange. Error messages are plain.
- **No points, streaks, badges or confetti.** The reward is the sound and the picture.
- **Blueprint, always one key away.** B switches any view to plain lanes, bars and numbers. Beauty never costs precision.
- **For everyone.** Color is never the only signal, everything works from the keyboard, and reduced motion keeps the pictures but stills them.

**Looks come first.** Before any feature work, build three small playable studies for each tool, running on real stems. They must differ in layout and in how you touch them, not in color scheme. One is chosen for each tool, and features are then built inside it. The first four pictures in this spec (ink mountains, two-ink prints, Black Hole and Geode) are the chosen direction, so every study starts from their materials and tries to beat them.

The GPU engine in `frontend/src/viz` already does ink, light and particles. Aim for 60 frames a second on the desktop with audio running. All four tools need approval as **bespoke tools** in CLAUDE.md.

## Non-goals

- Generating audio with a model. Every sound comes from the files supplied. The one exception is a drum pattern, which is computed and played with supplied one-shots.
- Replacing Ableton. There is no plugin hosting, recording or piano roll.
- Making plugins for other software. Cabinet is built for Toolbox only.
- Being a full DJ app. ShmeeJay covers two-deck mixing, a track library and shared rooms. Jam plays with the stems of one session.
- Songs in 3/4 or with real tempo changes, in this phase. The tool detects them, says so and doesn’t guess.

## Horizon

Horizon is where you arrange your own sounds into a whole song by painting it as one long landscape. It’s for someone who makes great sounds and stalls on what happens next. The song is a scroll, read left to right like time and seen all at once like a picture.

*Image: Blue and green ink mountains with a red thread above them and a gold disc, drawn from the stems of Creep by Radiohead*

“Creep” by Radiohead, drawn by code from its four stems, with some ink texture added. Blue is how bright the guitars are, green is how loud they are, ochre is the bass, the reeds are drums and the red thread is the voice. The choruses are the high ground. The gold disc marks where a pinned moment could sit.

A painting and an arrangement have the same problems: where the eye goes, how much to leave empty, how to repeat something without boring anyone. Horizon lets a visual eye solve the musical version. It can be played with the sound off until the picture is right.

### Starting

Horizon opens on sounds.

1. **Drop them in.** They arrive as bodies, already playing together in time.
2. **Pin the moment.** Push parts together until eight seconds make you feel something, then pin it. It becomes a gold disc, and the rest of the song exists to earn it.
3. **Draw the horizon.** One brush stroke across the scroll. Its length is the song’s length, its height is intensity and its pressure is density. The land rises to meet it.
4. **Walk.** Press play and travel through it.

Any step can be skipped. Sketching a horizon with no sounds at all is a fine way to plan a song.

### Forks

Wherever the song ends, the path splits into three possible next stretches of 8 to 16 bars. Each plays from four bars before the split, so it’s heard in context. Walk into one and it becomes the song.

- **Stay:** the same idea, changing slowly.
- **Turn:** something enters, leaves or transforms.
- **Leap:** the thing you wouldn’t have done.

The paths you didn’t take stay as faint trails, and any of them can be rejoined later. Arrangement becomes a chain of small choices about what happens next, which is a question anyone with ears can answer.

### Bloom

Each part can appear at any stage of its life. All stages are made from the original sound.

| Stage | What you hear |
| --- | --- |
| Seed | One note or hit, alone, with space around it |
| Sprout | Only its strongest notes |
| Bud | The whole part, close, narrow and dark |
| Bloom | Exactly as it was made |
| Overgrown | Wide, doubled, extra hits, starting to distort |
| Gone to seed | Scattered fragments and reversed tails |
| Pressed | Flat and small, like a memory of the part |
| Roots | Only its shadow: low end and room, no direct sound |

The first five are one continuous dial that can be drawn across the scroll. Parts can also be marked **Leave as is**, which allows only fades and level.

### Ghosts

Lay the shape of any finished song under yours like tracing paper. A ghost shows where that song turns, how long it holds, and when everything plays. It carries no audio. Trace it, lean on it, or press **Betray** to do the opposite from that point on.

Ghosts come from any song in the Library or the stems folder. Several can be laid down at once, which makes it obvious that great songs disagree.

### Linger

Linger holds the current idea for twice as long while Bloom slowly changes it. Horizon offers it, once, when a piece turns much more often than its ghosts do. Long flat ground can be beautiful.

### Dares

A dare is a card for when you’re stuck. It’s written for the piece in front of you, and it can do itself so you hear it right away. One key undoes it. Examples:

- Take the drums out of the best part.
- Say goodbye to a sound halfway through and never bring it back.
- Let the quietest thing be the loudest for four bars.
- Swap the jobs of the bass and the lead.
- Start at the ending.
- Stop everything except the sound you like least. Now make it earn that.

Ship at least 40, all original. Dares that get kept are dealt more often.

### Crossings

When two neighbors don’t belong together, Horizon offers ways across. They are made only from your own sounds.

| Crossing | What happens | Good for |
| --- | --- | --- |
| Bridge | A note both sides share is held | A key change |
| River | One texture runs underneath both | Two moods |
| Fog | The end of one echoes over the start of the next | A cut that feels too sudden |
| Gait change | One bar at half or double speed | A tempo change |
| Cliff | A beat of nothing | A payoff that needs weight |

If nothing fits, Horizon leaves an empty plot with a note about the sound that would live there: “4 bars, D minor, sparse, nothing below 200 Hz, falling.” Drop a new sound on it and it grows in place.

### Getting around

- **Scroll:** the whole song as one picture. **Scene:** 8 to 32 bars, for composing. **Blueprint:** lanes and blocks, for exact edits. Zooming moves smoothly between them.
- **Sound off** disables playback until you turn it back on.
- **Three from here** grows three complete endings from any point.
- **Read an Ableton set:** drop an `.als` file to get its tempo, tracks and clip positions as land. A trial script read all 82 sets in one real Live 12 project folder. Export with “All Individual Tracks” and the sounds match their tracks by name.

### The scroll itself

Finishing a song also finishes a picture. The scroll exports as a long print, a square cover and a slow looping video. No image model is involved. The song drew it.

### Horizon data model

```go
// modules/horizon/document.go
type Document struct {
    Version   int            `json:"version"`
    TempoBPM  float64        `json:"tempoBpm"`
    Key       string         `json:"key"`
    Horizon   []arrange.Point `json:"horizon"` // bar, height, density
    Pin       *Pin           `json:"pin"`     // the loved moment
    Parts     []Part         `json:"parts"`
    Paths     []Path         `json:"paths"`   // a tree: taken and not taken
    ActiveID  string         `json:"activeId"`
    Ghosts    []GhostRef     `json:"ghosts"`
    Plots     []Plot         `json:"plots"`   // sounds still to make
}

type Part struct {
    ID       string  `json:"id"`
    Path     string  `json:"path"`
    Role     Role    `json:"role"`
    Bars     float64 `json:"bars"` // 0 = one-shot
    Key      string  `json:"key"`
    LeaveAs  bool    `json:"leaveAs"`
    Friends  []string `json:"friends"` // parts that already work together
}

type Path struct {
    ID       string          `json:"id"`
    ParentID string          `json:"parentId"`
    AtBar    float64         `json:"atBar"` // where it split off
    Kind     string          `json:"kind"`  // stay | turn | leap | drawn
    Seed     int64           `json:"seed"`
    Blocks   []arrange.Block `json:"blocks"` // each carries a Bloom curve
    Locked   []string        `json:"locked"`
}
```

Positions are stored in bars, never milliseconds, so a tempo change can’t knock anything off the grid.

## Overprint

Overprint is where you remix or mash up any number of songs, each one an ink printed over the others. Printers pull a picture apart into single-color layers and call them separations. Stem splitting does the same to a song. Overprint takes that literally: each song gets one ink, a mashup is both inks on one sheet, and where they agree they make a third color.

*Image: Six halftone prints in pink and teal ink on a wall, darkening to navy where the inks overlap*

Six studies drawn from the real stems of “Misery Business” (pink) and “Love Field” (teal). In the round ones, a trip around the circle is the whole song and each ring is a stem. The gaps are real silences. These are pictures of the idea, not mashups that exist yet.

This makes the hard parts visible. You can see at a glance who is carrying which moment. Two songs that are out of time look out of register, so fixing the beat grid means sliding one ink until the picture snaps sharp, with a click track to confirm it.

### Handshakes

A good mashup has a reason to exist. Before mixing anything, Overprint looks for places where the songs already know each other and draws a thread between them. Pull a thread and the print is built around that moment.

| Handshake | What it finds | Uses |
| --- | --- | --- |
| Same word | Both singers land on the same word | Transcripts with word timing |
| Same tune | A melody in one follows the shape of a melody in the other | Vocal notes |
| Same walk | The chords move the same way, in any key | Chord analysis |
| Answer | A line in one song replies to a question in the other | Transcripts. Local Chat may rank them if it’s on |
| Same feet | Drum patterns that lock together | Hits per bar |
| Lock and key | One song is emptiest exactly where the other is fullest | Level per stem |
| Same breath | Both stop at the same moment | Silence |

Rare handshakes rank higher. Sharing four common chords is polite. Sharing a word on the same beat is a reason.

### Angles

A remix needs a point of view. The original timeline is never shown by default, and nothing defaults to the original’s length. First choose up to three **keepsakes**, the fragments worth saving. The **Keep** dial sets how much of the original survives, starting at 15%. Then choose an angle.

| Angle | What it does |
| --- | --- |
| The bassline’s side of the story | The bass becomes the lead and everything else reacts to it |
| Between the words | Built from breaths, tails and room noise. The voice itself appears once |
| Twenty years later | Slower, fewer parts, most of them faded. One thing is still perfectly clear |
| Never gets there | The chorus is always about to arrive |
| One word | A single syllable becomes the whole band |
| The other person | The second song’s voice is who the first one was singing to |
| Next door | The whole song through a wall, until somebody opens the door |
| Speedrun | Every good part, in sixty seconds |

Each angle is a real recipe of moves with its own structure. Ship these eight and at least six more. A separate **finish** (Clean, Club or Hyperpop) sets how hard it’s processed.

### The wall

Nine prints hang on a wall. Hover to hear the best eight seconds. Hold to keep listening.

- **Breed:** drag one print onto another. Four children appear, each taking sections, sounds and moves from both parents. **Mutation** sets how wild they get.
- **Keep or tear:** kept prints stay up. Torn ones go to a drawer, because the drawer is where some good ideas end up.
- **Family tree:** see where any print came from, and go back to an ancestor.
- **Open** a print to lock layers, change any block and reprint the rest.

A host song, which lends its structure to a mashup, is one option and not the default.

### Song groups

A group is one song with whatever parts of it exist. Only the vocals is fine, and so is a mix that was never split.

- **Grouping is automatic** through Toolbox’s record of which stems came from which file, then by file name. Drag to fix it.
- **Roles** are guessed and editable: lead vocal, backing vocal, drums, bass, music, instrumental, full mix.
- **No doubles:** a full mix never plays over a stem it already contains.
- **Vocal-only groups** borrow the original song’s beat grid if it can be found. Otherwise registration has to be confirmed by hand.
- **Loose sounds** can be one-shots, loops, risers, textures or vocal tags. Each is Must use, Can use, or Only by hand. A pattern engine plays drum one-shots.

### Overprint data model

```go
// modules/overprint/document.go
type Document struct {
    Version   int         `json:"version"`
    Groups    []SongGroup `json:"groups"`
    Sounds    []Sound     `json:"sounds"`
    Keepsakes []Fragment  `json:"keepsakes"`
    Keep      float64     `json:"keep"`     // 0.05..1, default 0.15
    Angle     string      `json:"angle"`
    Finish    string      `json:"finish"`   // clean | club | hyperpop
    Mutation  int         `json:"mutation"` // 0..100
    Prints    []Print     `json:"prints"`
}

type SongGroup struct {
    ID     string  `json:"id"`
    Name   string  `json:"name"`
    Ink    string  `json:"ink"`
    Tracks []Track `json:"tracks"` // path, role, offset
    Grid   Grid    `json:"grid"`   // tempo, first downbeat, confirmed
}

type Print struct {
    ID        string          `json:"id"`
    Parents   []string        `json:"parents"`
    Seed      int64           `json:"seed"`
    BPM       float64         `json:"bpm"`
    Shifts    []Shift         `json:"shifts"` // semitones per group
    Handshake string          `json:"handshake"`
    Blocks    []arrange.Block `json:"blocks"`
    State     string          `json:"state"` // hung | kept | torn
}
```

## Jam

Jam puts the sound on a stage and lets you put your hands on it. It records from the first touch, then turns the performance into a map of moves that can be edited and played again.

*Diagram: Every move on the board becomes an editable block (Jam board and performance map · example controls)*

1 Decks · familiar · Volume · EQ · Filter · Loop · Hot cues · Crossfader\
2 Bend · unusual · Trade · Morph pad · Tension · Freeze · Groove steal · Geode\
3 Deep End · far out · Black Hole · Gearbox · Skin Swap · Telephone · Weather · Wrong Door\
recorded from the first touch\
70 s\
74 s\
78 s\
82 s\
86 s\
Music filter\
Tension\
Vocal Geode\
50% to 100% over 2.1 s, from 74.08 s\
lets go on the downbeat\
cracked open

### Playing

- **Sources:** an Overprint song group or print, a Horizon piece, or loose stems. Up to 8 channels, grouped into side A and side B.
- **Always recording.** Recording starts at the first play or control touch. There is no arm button. Only Jam’s own output is recorded, never the microphone.
- **Snap:** off, beat or bar. It applies to jumps, loops, mutes and releases. Knob moves are never snapped while playing.
- **Panic** (Esc) brings every control back to neutral on the next beat. That move is recorded too.
- **Limiter:** always on at the output, so no control can produce a dangerous peak.
- **Rules don’t apply live.** The craft floor used by the other tools never blocks a move here.

### The body on the stage

Above the trays is the sound itself, as one living thing made from every stem that’s playing. It can be handled directly.

| Do this to it | And the sound |
| --- | --- |
| Squeeze | Gets denser and louder inside, then pushes back |
| Stretch | Slows down and smears |
| Lift | Loses its low end and floats |
| Drop | Lands with everything on the next downbeat |
| Pull apart | Splits into voice and band, one in each hand |
| Shake | Sheds fragments that fall back in time |

The trays change the body, and the body shows what the trays are doing. A person watching without sound should be able to tell that something good just happened.

### Tray 1: Decks

Standard DJ controls, named as on the Pioneer DDJ-FLX4 so habits carry over to real hardware and to ShmeeJay.

- Per channel: volume, 3-band EQ, one-knob filter, mute, solo.
- Per side: hot cues, loop from 1/4 beat to 16 bars, beat jump, sync.
- Shared: crossfader, tempo fader, echo out.

The tempo fader changes pitch with speed, like vinyl. Key lock while moving the fader is left out of the first version.

### Tray 2: Bend

Controls that are only possible because the song has already been split and understood. Geode, the crystal effect, lives here and has its own section below.

| Control | What it does | What it uses |
| --- | --- | --- |
| Trade | Swaps A for B by frequency, so B’s highs arrive over A’s lows | Matched grids |
| Morph pad | Glides between four saved states of the whole board | Board snapshots |
| Tension | One lever for filter, reverb, width and drum roll. Letting go releases everything on the next downbeat | Beat grid |
| Freeze | Holds the current instant as a playable pad | Spectral hold |
| Groove steal | One stem opens and closes to another stem’s rhythm | Onsets per stem |
| Density | Removes the weakest hits first, or doubles the strongest | Onset strength |
| Section jump | Moves to any section, landing in phrase | Section map |
| Memory | Brings back what was played 8 bars ago, underneath | The recording itself |
| What next? | Lights up three moves that would fit now. Tap one or ignore them | The shared planner |

### Tray 3: The Deep End

Ten instruments that look like a mistake and solve a real problem. None of them has a knob.

*Image: Four bands of glowing lines bending around a black hole*

Black Hole, with the four stems of “Love Field” being pulled in: voice in red, music in gold, drums in white, bass in blue. The drums really are silent for the first half of that song.

| Instrument | What you do | What it really does | Reach for it when |
| --- | --- | --- | --- |
| Black Hole | Drop it on the stage. Nearby sounds slow, sink and stretch until it swallows them. Then turn it inside out | Slowdown, pitch fall and smear that grow with closeness. Everything swallowed comes back out reversed, landing on a downbeat | A breakdown needs somewhere to go |
| Couples Therapy | Sit two stems on a couch. Decide who gets to talk | Each one makes room for the other only in the frequencies and moments where they fight. They can also be told to take turns | Two parts are muddy together |
| Skin Swap | Peel the skin off one sound and dress another in it | Rebuilds one stem from tiny pieces of another, keeping the rhythm and pitch of the first. Drums made of a voice, bass made of a door | A part is right but its sound is boring |
| Telephone | Whisper a loop down a line of eight strangers. Each one mishears it a little | Eight generations of musical mutation, each starting from the last. Keep any of them, or play them in order | A loop is good and you’re sick of it |
| The Familiar | A small creature sits on the stage and listens | Answers in the gaps with pieces of your own stems, in time and in key. Feed it for more, shush it for less | Something is missing and you don’t know what |
| Weather | Drag in a front. Set the storm for bar 64 | Slow, connected change across the whole mix: wind is width, rain is fine grains, pressure is low end, lightning is accents | The piece is static, and automating twelve things sounds awful |
| Séance | Dim the lights and ask who’s there | Plays only what the song was hiding: tails, breaths, room, whatever sits at the edges | You need an intro or an atmosphere that belongs to this song |
| Wrong Door | A corridor of doors. Walk through one | Impossible rooms: next door to the party, inside a violin, under ice, in somebody’s mouth. Walking moves smoothly between them | A section needs to happen somewhere else |
| Spill | Pick up a bar and knock it over. Tilt the floor | The hits roll and bounce like marbles, bunching into rolls and odd rhythms, and settle exactly on the next downbeat | You need a fill nobody would program |
| Gearbox | A gear stick, a clutch and a rev counter | Half-time, straight, triplet, double-time and reverse. Holding the clutch lets time hang. Dumping it slams back in. Miss a shift and two gears run against each other | The energy needs a different kind of lift |

**What earns a place here:** it names the job it does, it does that job better or faster than the ordinary way, and nobody has seen it before. Hovering shows one honest line about what’s happening to the audio. The builder should add ideas that pass the same three tests and cut any of these that don’t.

Each one is an original character or object with its own animation, and each has a plain view with ordinary controls.

Black Hole and Weather are also Cabinet effects. The rest of Cabinet can be dropped on the stage beside them, with its knobs hidden until you ask for them.

### Geode: the crystal effect

The goal is the crystalline sound of tuned resonators, in the same family as [Bismuth by Lunacy](https://www.pluginboutique.com/products/17061). The design, code, controls and artwork are original.

*Image: A cluster of iridescent stepped crystal cubes in pink, violet, teal and gold*

A look study for Geode. Each crystal would be one ringing note, its steps the partials, its color the pitch. This one isn’t driven by audio yet.

A bank of up to 48 narrow resonators rings in tune with a chord whenever sound passes through. By default the chord comes from the song’s own analysis and changes with it, so the crystals stay in key.

| Control | Effect |
| --- | --- |
| Crack | Dry to fully crystal |
| Facets | How many partials ring |
| Bend | Pure harmonics through to glass and metal, by stretching the partials apart |
| Ring | Decay, from a pluck to a long bloom |
| Shine | Balance between low and high crystals |
| Glint | Notes sparkle one at a time: off, in order or random, free or on the beat |
| Cut | The frequency range that feeds it |
| Chord | Follow the song, or hold one chosen chord |

Level is matched as Crack rises, because resonators can jump in volume. A knob view shows the same controls without the drawing. Geode is also offered as a move in Horizon and Overprint.

### The performance map

When playback stops, the raw control stream becomes a list of moves. Each can be read as a sentence: “Music filter, 50% to 100% over 2.1 s, from 74.08 s (bar 42)”.

**How moves are found:** a move starts when a control changes and ends after 150 ms of stillness. Its path is simplified to a few points, and the raw path is kept so the original feel can always be restored.

**Editing a move**

- Drag its edges to change how long it takes, or type a value.
- Move it, snap it to the grid, copy it, reverse it, smooth it or turn it off.
- Change where it starts and ends.
- **Swap** a transition for another that fits the same gap, such as a filter close for an echo out.
- **Shorten the move or cut the time.** The first makes the gesture faster. The second also removes that music, and everything after it moves up.

**Playing over it:** play the map back and record more moves on top. Each pass is its own layer. Punch-in replaces moves only for the controls that are touched.

**Saving a move** adds it to a personal library, available in Horizon and Overprint beside the built-in moves. A transition played by hand can then show up on a fork or in a print.

The original recording is never changed or replaced. Edits always create a new version.

### Audio engine

- **Live:** Web Audio in the main window, with AudioWorklets for the custom effects. Stems are warped to the session tempo before playing.
- **Timing:** each control change is scheduled slightly ahead at an exact sample time, and that time is what gets logged. Values glide over 10 ms to avoid clicks.
- **Capture:** the output is written to disk as 24-bit WAV while playing, about 16 MB a minute. A crash loses at most the last second. Sessions not kept are deleted after 7 days.
- **Render:** edited versions run the same graph through an `OfflineAudioContext`, one stem at a time when stems are exported.
- **Randomness** is seeded and stored with the move, so Spill, Telephone and the rest repeat exactly on playback.

**Do this first:** a two-day test with four stems, Geode, Skin Swap and Black Hole. Measure the delay from control to sound and the CPU load on the Windows desktop, and compare a live capture with its offline render. Aim for under 40 ms and no dropouts. If the browser engine can’t do it, the fallback is a native audio process, which is a much larger job.

### Controllers

Everything can be played with mouse and keyboard. **Learn** binds a hardware knob or pad to any control. The first preset is for the Novation Launchkey Mini MK4.

MIDI input uses Web MIDI on Windows, allowed for the main window only. The macOS webview doesn’t offer it, so Macs start with mouse and keyboard, and the screen says so.

### The stage

The three trays are three materials. Decks is machined metal, exact and calm. Bend is glass and liquid, lit from inside. The Deep End is wherever each instrument comes from. The background is dark so the body is the light source.

Trays fold away, and any one can fill the window. A finished performance also exports as a drawing: every move as a line of light on one long exposure.

### Jam data model

```go
// modules/jam/document.go
type Document struct {
    Version  int       `json:"version"`
    Channels []Channel `json:"channels"`
    TempoBPM float64   `json:"tempoBpm"`
    Sessions []Session `json:"sessions"`
    Bindings []Binding `json:"bindings"` // hardware controls
}

type Session struct {
    ID        string    `json:"id"`
    Recording string    `json:"recording"` // the untouched WAV
    RawLog    string    `json:"rawLog"`    // every control change
    LengthMs  float64   `json:"lengthMs"`
    Versions  []Version `json:"versions"`
}

type Version struct {
    ID    string    `json:"id"`
    Name  string    `json:"name"`
    Moves []Gesture `json:"moves"`
    Cuts  []Cut     `json:"cuts"` // removed time
}

type Gesture struct {
    ID         string  `json:"id"`
    Control    string  `json:"control"` // "filter", "geode.crack"
    Target     string  `json:"target"`  // channel, side or master
    StartMs    float64 `json:"startMs"` // session time
    DurationMs float64 `json:"durationMs"`
    From       float64 `json:"from"` // 0..1
    To         float64 `json:"to"`
    Curve      []Point `json:"curve"`
    Seed       int64   `json:"seed"`
    Layer      int     `json:"layer"`
    Off        bool    `json:"off"`
}
```

Jam stores moves in session time, because the tempo can be played too. Bar numbers are worked out from the grid for display and snapping.

## Cabinet

Cabinet is a set of playable effects, each one a small strange world you touch to change a sound. They work the way plugins do: a window, a few knobs, presets and a bypass. The difference is that the picture is the main control. [The first seven are playable now](https://claude.ai/artifact/RCjDgRPWcPyx3CV9tpcXz7).

*Image: Four effects: lasers splitting through a prism in a red box, a pale wet creature with a ring of teeth and tentacles climbing a dark well, a giant eye at the end of an endless shaft, and pink and teal dot prints out of register*

Laser Box, The Thing in the Well, No Far Side and Misprint, as the playable version draws them.

| Effect | What it is | How you play it | What it does to the sound |
| --- | --- | --- | --- |
| Geode | A cluster of crystals that rings in tune with your chord | Tap a crystal to strike it, drag to turn the cluster | Tuned resonators that follow the harmony. Its controls are listed under Jam |
| Black Hole | A hole in time that slows, stops and reverses whatever gets close | Drag it into the stream, then turn it inside out | Slows playback to a stop, then runs it backwards two bars at a time. Turned inside out, everything rushes back to the present |
| Weather | An ink landscape your sound draws, with its own climate | Drag a front across the sky, tap for lightning | Wind is panning and width, rain is fine grains, fog is dark reverb, pressure is low end, lightning is a burst of high grains over thunder |
| Misprint | Two printings of one sound, slightly out of register | Drag either plate: sideways is time, up and down is pitch | A second copy delayed and shifted by up to an octave. Dot size is bit depth and ink is saturation |
| Laser Box | A glass box of lasers where every bounce is an echo | Aim the emitter, turn the mirrors, move the prism, tap to fire a zap | Distance traveled is echo time and position is panning. The prism splits lows, mids and highs onto separate paths |
| The Thing in the Well | A creature at the bottom of a dark well that eats your sound and says it back wrong. Realistic and frightening, never a cartoon: wet skin, real eyes, a throat full of teeth, lit only by the light you hold | Pull a tentacle up the wall, poke it in the mouth, move the light | Six throats: weight, growl, gurgle, whisper, shriek and choir. Hunger sets how much of the original survives |
| No Far Side | A bottomless shaft with something awake at the end of it | Hold to fall, drag to look around, let go to drift | A huge reverb that feeds itself, each pass a little lower than the last, over a drone that grows with dread |

### What every effect must do

- **Two-way control.** Touching the picture moves the knobs, and turning a knob moves the picture.
- **A true picture.** The laser lights up where the sound is along its path. The hole bends the stream that is playing. Nothing loops on its own.
- **Its own materials.** Each effect has its own colors, knobs and way of moving. No shared skin.
- **One big button.** Each has a single action that does the most dramatic thing it can.
- **Fair loudness.** Output is held near the level of the untouched sound, so louder never passes for better.
- **Safe surprises.** Surprise me jumps to random settings and can never clip, run away or go silent.
- **At least 12 presets**, named like places or events.
- **Repeatable chance.** Anything random runs from a saved seed, so a take can be rendered again exactly.

### Where they run

- **On their own.** Open one, play a loop, the note pads or any file through it, stack others after it, and record a WAV.
- **In Jam.** Every touch lands in the performance map like any other move.
- **In Horizon and Overprint.** Lay an effect over any stretch of a part. It appears in the picture in its own material, and every knob can be drawn across the bars.
- **In a pipeline.** Each effect is available as a step, with a preset or a drawn curve.

### What the playable version settles

It’s a study of look, touch and sound, not code to ship. It uses only the browser’s built-in audio nodes, so its pitch shifting is rough and Laser Box stops at 18 echoes. Rebuild the sound on Jam’s audio engine and keep the behavior. New effects are welcome if they pass the same three tests as the Deep End.

## What Toolbox already has

| Need | Already in the repo | What these tools add |
| --- | --- | --- |
| Splitting songs | `modules/stems`: 4-stem, 6-stem, lead-vocal and de-reverb presets | A Split button that runs it inside the tool |
| Knowing which stems belong together | Output lineage (`core/lineage.go`) | Automatic song groups from lineage |
| Tempo and key | `modules/bpmkey` | Nothing. Used for quick labels only |
| Beats, downbeats, chords, sections, drops | `core/viz` analyzer | A finer beat grid and per-stem notes |
| Saved projects | `core/projectdocs`, `projects` table | Three new project kinds (migration 0017) |
| Panels, pop-outs, layout | `frontend/src/workspace` | A workspace for each tool |
| Local Qwen | `core.TextGenerator` with JSON schema replies; Qwen3.5 4B is in the catalog | An edit schema and a chat panel |
| Pitch and time changes | FFmpeg `atempo` only | Rubber Band, as a managed tool |
| Live playback | Web Audio clock and mixer in the Video Editor, tied to its clips | A live board, custom effects and capture to disk |

## Engine

Planning happens on symbols (bars, notes, chords), so hundreds of ideas can be tried cheaply. Only the best few are rendered, and each render is measured before it is shown.

### Analysis

The analyzer in `core/viz` runs on each group’s fullest file, or on a sum of its stems. A new engine handler, `arrange.prepare`, then adds what mixing needs and caches it by file key in `cache/arrange/`.

**A finer beat grid.** This is the riskiest part of the tool. The current beat times sit on a 60 Hz grid, so each can be off by about 8 ms, and the bar phase is inferred from kick strength. That is fine for cutting video and not enough for layering drums.

1. Take the existing beats and downbeats as a first guess.
2. Move each beat to the nearest onset in the drums stem, or the full mix, measured at audio rate.
3. Fit one constant tempo. If the median error is under 10 ms, mark the song steady and use the fitted grid.
4. Otherwise keep a grid per bar and warp bar by bar.
5. Test half and double tempo against the other songs. 85 and 170 BPM should match without stretching.

Before building on it, benchmark this against [Beat This!](https://github.com/CPJKU/beat_this) on ten hand-checked songs. Torch is already installed, so switching costs little. Keep whichever gets more downbeats right.

A quick detector written for this spec read “UNETHICAL” as 84 BPM. The Ableton set built on that song runs at 135. Errors like that are normal, which is why registration is something a person can see and fix.

**Per track, `arrange.prepare` also returns:**

- Pitch-class energy per beat for each pitched stem.
- Vocal notes, using the existing pYIN code.
- Vocal phrases, with pickup notes, breath gaps and the bar each phrase belongs to.
- Energy per bar in five frequency bands.
- Loudness, and the vocal-to-backing level in the original song.

It also returns word timing and melody shapes for handshakes, where a song turns and holds for ghosts, and the values that draw each sound’s body.

### Tempo and key

- **Tempo:** choose the value that keeps the largest stretch smallest, with vocals counted double. A chosen host pulls the result toward its own tempo.
- **Key:** the detected key only narrows the search. The final shift for each group is the one with the least note clash, bar by bar, between the vocal melody and the chords under it.
- **Drums** are never pitch-shifted to match a key.

### Rendering

- **Warp and pitch:** [Rubber Band](https://github.com/breakfastquay/rubberband) command line, R3 engine, with formant preservation for vocals. Its GPL licence is handled as the upscaler’s is: a pinned, checksum-verified program run as a separate process.
- **Cache:** warped tracks are cached by file, grid, tempo and shift. Rerolling an arrangement doesn’t warp again.
- **Mix:** engine handler `arrange.render`, 44.1 kHz, 32-bit float, processed in chunks. Equal-power crossfades of 5 to 20 ms at each edit.
- **Tone:** one source owns the range below 120 Hz and the others are high-passed there. Music dips 2 to 3 dB around 1 to 4 kHz while a lead vocal plays.
- **Master:** gentle bus compression, then FFmpeg loudness and a true-peak limiter. The unmastered mix is always kept.

Preview plays the rendered lanes in sync through Web Audio, so mute and solo are instant. Editing a block re-renders only its section.

### Making versions

The planner is Go, in `core/arrange/plan/`. It is a pure function of document, analysis, taste and seed, and works on bars, notes and chords, so hundreds of ideas cost almost nothing.

1. Start from what the person gave it: a pin, a horizon stroke, a handshake, an angle or two parents.
2. Grow about 300 versions with random moves. A move is kept only if the craft floor still holds.
3. Choose the versions that differ most from each other. Nine similar good ones are a failure.
4. Render those, measure the audio, and replace any that fail.

**Moves:** swap a source, change a part’s Bloom, reorder or cut a section, change speed, drop a part out, add silence, filter build, stutter, chop, call and response, echo out, reverse tail, layer a texture, plus moves saved from Jam.

### The craft floor

The tools guarantee craft and have no opinion about shape. Nothing checks for a build, a drop, a chorus or a climax.

The guarantee works because every version starts legal and only legal moves are accepted. The rendered audio is then measured again. Limits are starting points, to be tuned by ear.

| Promise | Limit |
| --- | --- |
| It’s in time | Layers hit within 12 ms of each other (median), 95% within 30 ms |
| Words stay whole | Vocal cuts only fall in gaps of 150 ms or more, unless it’s a deliberate chop |
| One low end | One bass and one main kick at a time |
| Notes don’t fight by accident | Clash is no worse than the song has with itself, plus 10 points. Parts marked as friends are exempt |
| Stretching sounds natural | Vocals up to 10% and 3 semitones, music up to 15% and 4 semitones |
| The audio is clean | True peak at or below -1 dBTP, no clicks, no accidental silence |
| It’s as loud as its neighbors | Matches the host song in Overprint, or the ghost in Horizon |

**Clash** is the share of a melody’s time spent one semitone from a strong note in the backing. It’s compared with the original song, so dissonant songs are allowed to stay dissonant.

**On purpose** switches off any promise for one block or one piece. Hyperpop turns off the stretching limit by itself. If nothing can pass, the tool says why and suggests a way in: “These need a 6-semitone shift. Try only the drums.”

### Taste

No algorithm can prove a song is good. These tools learn from what gets chosen: forks walked, prints kept, torn or bred, dares undone, moves saved.

- A small model on this machine learns which kinds of versions to show more of. It starts to matter after about 20 choices.
- **One in three options always comes from outside your taste**, so it can’t close in on itself.
- It can be read in plain words, paused or reset. It never leaves the machine.

## Export

All three tools export the same way, to `<library>/Horizon/`, `<library>/Overprint/` and `<library>/Jams/`.

| Output | Format | Notes |
| --- | --- | --- |
| Mix | WAV 24-bit, FLAC, or MP3 320 kbps | Mastered |
| Unmastered mix | WAV 24-bit | The exact sum of the stems |
| Stems by part | WAV 24-bit or FLAC | Lead vocal, backing vocal, drums, bass, music, FX |
| Stems by source | WAV 24-bit or FLAC | One per song and part, such as “Song A vocals” |
| MIDI | .mid | Generated drum patterns and the chord track |
| Session sheet | .txt and .json | Tempo, key, bar numbers of sections, sources, shifts, seed |
| Picture | PNG at print size, square cover, looping MP4 | The scroll, the print, or the performance drawing |

Jam writes to `<library>/Jams/`: the untouched recording, any edited version, its stems, and the performance map as `.json` and a readable `.txt`. Moves can also be saved as MIDI control changes, one lane per control, for use in Ableton. **Send to Horizon** turns the jumps and mutes into a path.

**Rules for stems**

- Every file starts at bar 1, has the same length and runs at one constant tempo written in the file name.
- Together they equal the unmastered mix to within -80 dBFS. A test enforces this.
- **Dry stems** leaves out echoes, filters and ducking, for mixing in Ableton.
- Effect tails are never cut off at the end.

**Ableton Live Set (experimental, milestone 8).** An `.als` file is [gzipped XML](https://pypi.org/project/daw-schemas/), so a set with the lanes, clips, section markers and tempo can be written. Ableton doesn’t document the format, so a new Live version may break it. The writer fills a template saved from the installed Live 12 and refuses other versions. The stem folder is the export to rely on.

## AI chat (optional)

The panel is called **Ask**, is off until enabled, and runs the Local Chat model. It suggests edits to the plan and never creates sound.

- **What it reads:** the arrangement, Bloom stages, handshakes and source names, as text. It can’t hear the audio, and the panel says so.
- **What it returns:** a list of edits in a fixed JSON schema: `swap_source`, `set_bloom`, `move_section`, `set_bars`, `mute`, `add_move`, `remove_move`, `set_gain`, `choose_angle`. Anything else is rejected.
- **What happens next:** the edits appear as another fork or print beside your own, with one reason each. Nothing changes until it’s chosen.
- **Locked parts** can’t be changed by it.
- **Model:** Qwen3.5 4B by default, already in the catalog. `TextGenerator` holds the reply to the schema.
- **Record:** the session sheet says whether any chosen edit came from Ask.

In Horizon, Ask can also turn a sentence such as “starts lonely, gets angry, ends calm” into a first horizon stroke.

All three tools are complete with Ask off. No other feature may depend on it.

## Pipeline step

Every Toolbox tool is a pipeline step, so Overprint adds **Pull a print**. It takes audio files, an angle, a finish, a mutation level and a seed, and outputs a mix and stems. If a beat grid isn’t confirmed it returns `core.ErrWaitingForYou`, and the run waits in Needs you.

Horizon adds **Grow a path**, which takes a folder of sounds, a horizon stroke or ghost and a seed, and outputs a piece, its stems and its scroll.

Jam adds **Replay a performance**, which applies a saved performance map to new stems. The same moves can then be tried on a different song.

Cabinet adds Run through an effect, which takes audio, an effect, a preset or drawn curves and a seed, and outputs the processed audio.

## Ready-made workflows

The phase ships at least 10 built-in pipelines that chain Horizon, Overprint and Jam with the rest of Toolbox. At least five must be ideas the building agent invents itself. They live in `modules/pipelines/templates_music.go` and appear in the existing template gallery.

### Brief for the building agent

Be original. The ideas in this section show the range and are not a list to work through. Think past music software: games, print, theatre, toys, letters, maps, rituals, collections. Ask what could exist now that songs can be taken apart, understood, rearranged and performed on one machine.

Question the output as hard as the process. A finished song is one possible result. It could also be something to hold, play with, open slowly, give to one person or watch change over time.

**Before approval:** put 20 one-line concepts in `SPEC.md`, each with its input, its steps and what it leaves behind. They are starred or struck during review. Build the starred ones, and choose the rest from what is left.

**Every concept must pass these tests:**

- **The swap test.** Replace the genre word with another. If the steps don’t change, it is only a finish.
- **The artifact test.** At least five of the shipped workflows end in something other than a song, stems or a video.
- **The “why Toolbox” test.** It needs at least two tools working together, and would be tedious by hand.
- **The second-run test.** Running it again on different material gives a reason to run it a third time.
- **The use test.** The result can be opened, edited or sent on. A novelty that can’t be used afterwards doesn’t ship.

### Two starters

| Workflow | Input | Steps | Leaves behind |
| --- | --- | --- | --- |
| EDM remix | One song | Split stems, build two drops with the hook chopped as the lead, add DJ-friendly intro and outro, use the Club finish | Mix, new stems and a version with hot cues marked for Jam |
| Pop banger | Loose parts and a vocal | Find the strongest hook, get to it early, build an arrangement around three returns that each add something | Mix, stems and a 20-second hook cut with an animated cover |

Both must still pass the swap test, so each needs its own arrangement logic and not only a finish.

### Seeds

| Idea | What happens | Leaves behind |
| --- | --- | --- |
| Graveyard Shift | A folder of abandoned loops is watched. Each Friday, the three that fit together best become one piece | A new draft, plus a card saying which old ideas it brought back |
| Living Song | An arrangement keeps its rules and its alternatives, and picks between them on each play | One offline web page that never plays the same version twice |
| One Sound Only | A single recording, such as a door or a laugh, becomes every drum, bass and chord | A full track, plus a playable kit made from that sound |
| Score Kit | A theme becomes calm, tense and danger layers that loop cleanly and swap on the bar | A folder of loops and a cue sheet a game can load |
| The Argument | Two songs’ vocals take turns, each line answering the last | A mix, plus a video laid out as a text conversation |
| Exploded View | A finished track is taken apart to show how it works | A printable poster of its map, sounds and best moves |
| Evil Twin | The same parts are arranged with the energy curve upside down | Two tracks that crossfade into each other at any bar |
| Yearbook | One Jam move is saved each week | A piece at the end of the year made only from those moves |

### Build rules

- Use real pipeline steps with their normal options, so every workflow can be opened, changed and copied.
- Work without Local Chat. A workflow may use it for words, such as a title or card, with a plain fallback.
- At most three new steps or output types in total. Each must be useful outside its workflow. Living Song’s web page is one candidate.
- Pause for a person where taste matters most, using the existing Check and Needs you steps. Do this once per run at most, and make it skippable.
- Schedules and watch folders ship turned off.
- Give each one a plain sentence about what comes out and roughly how long it takes on this machine. Measure that time.
- Originals are never changed, and web page outputs load nothing from the internet.

## Errors

| Situation | What the user sees |
| --- | --- |
| Rubber Band is missing | The standard DepsGate banner; it installs with the Music pack |
| The grid is uncertain | That song prints out of register until its beat grid is confirmed |
| Not in 4/4, or the tempo drifts too far | The song can be used for one-shots and textures only |
| Too few versions pass the craft floor | The versions that passed, and what stopped the others |
| A source file moved | The block is marked missing, with Relink |

## Milestones

1. **Looks and nerves.** Three playable look studies per tool on real stems, and Jam’s two-day audio test. The builder picks one per tool and carries on. The other two stay in the lab, so the choice can be changed later.
2. **Horizon by hand.** Sound bodies, the scroll, the pin, the horizon stroke, Bloom, Blueprint and stem export.
3. **Horizon alive.** Forks, ghosts, Linger, dares, crossings and reading Ableton sets.
4. **Overprint press.** Song groups, registration, handshakes, and prints made by hand.
5. **Overprint wall.** Angles, breeding, the family tree and taste, in both tools.
6. **Jam core.** The body, Decks, always-on recording, the performance map and re-rendering.
7. **Jam, all of it.** Bend, the Cabinet effects, the Deep End, saved moves and controllers.
8. **Workflows and extras.** Ready-made workflows, Ask, the Ableton set, and Find a match, which ranks Library songs by their handshakes with a chosen one.

Horizon comes first because its sounds already have a known tempo, so it proves the engine without depending on beat detection.

Milestones 3, 4 and 6 can run in parallel once Horizon by hand is merged.

Cabinet needs only the live audio test, so it can start any time after milestone 1.

Milestone 4 is the gate for the rest of Overprint. If layered songs don’t lock tightly there, fix the grid before building the wall.

## Work packages

Packages in the same milestone run in parallel unless one is marked to merge first.

| Milestone | Package | Owns |
| --- | --- | --- |
| 1 | Look studies, one picked per tool | `frontend/src/lab/music/` |
| 1 | Live audio test | `frontend/src/blocks/live-audio/` |
| 2 | Shared types, documents, migration 0017, module stubs, fixtures (architect, merged first) | `core/arrange/types.go`, `modules/{horizon,overprint,jam}/document.go`, `core/projects.go`, `core/store/migrations/` |
| 2 | Sound bodies and track analysis | `sidecar/toolbox_sidecar/arrange/`, `frontend/src/blocks/bodies/` |
| 2 | Bloom, render, craft floor check, export | `handlers/arrange_render.py`, `core/arrange/{bloom,render,export}/` |
| 2 | Scroll, pin, horizon stroke | `frontend/src/tools/horizon/` |
| 2 | Blueprint view and lane player | `frontend/src/blocks/arrangement/` |
| 3 | Planner and craft floor | `core/arrange/plan/` |
| 3 | Ghosts and Linger | `core/arrange/ghost/` |
| 3 | Forks, dares, crossings | `modules/horizon/{forks,dares,crossings}/` |
| 3 | Reading Ableton sets | `core/arrange/als/` |
| 4 | Rubber Band and warp cache | `core/deps/rubberband.go`, `core/arrange/warp/` |
| 4 | Song groups, beat grid, registration | `modules/overprint/sources/`, `sidecar/toolbox_sidecar/grid/`, `frontend/src/tools/overprint/register/` |
| 4 | Handshakes | `modules/overprint/handshake/` |
| 5 | Angles, finishes, drum patterns | `modules/overprint/angles/` |
| 5 | The wall and breeding | `modules/overprint/breed/`, `frontend/src/tools/overprint/wall/` |
| 5 | Taste | `core/arrange/taste/` |
| 6 | Capture, moves, performance map | `modules/jam/`, `frontend/src/tools/jam/map/` |
| 6 | The body, stage and Decks | `frontend/src/tools/jam/{stage,decks}/` |
| 7 | Bend | `frontend/src/tools/jam/bend/` |
| 7 | The Deep End: sound first, then artwork | `frontend/src/tools/jam/deep/` |
| 7 | Cabinet: the effect window and seven effects | modules/cabinet/, frontend/src/blocks/cabinet/, frontend/src/tools/cabinet/ |
| 7 | Controllers and Learn | `frontend/src/tools/jam/controllers/` |
| 8 | Workflows and pipeline steps | `modules/pipelines/templates_music.go`, `modules/{horizon,overprint,jam}/pipeline.go` |
| 8 | Ask, Ableton set writer, Find a match | `core/arrange/ask/`, `core/arrange/als/`, `modules/overprint/match/` |

## Tests and acceptance

**Beauty and joy**

- [ ] Twenty random frames from each tool, captured during real use. At least 15 of 20 pass the wallpaper test, judged by the person this is for.
- [ ] A first-time user hears their own sound change within ten seconds of opening each tool.
- [ ] Muting any part visibly removes it from the picture.
- [ ] 60 frames a second with 8 stems playing on the Windows desktop.
- [ ] **The real test:** after a 30-minute session with no goal, does she want to open it again tomorrow?

**Horizon**

- [ ] A 4-bar loop becomes a 2-minute piece using only Bloom, and it doesn’t sound like a loop.
- [ ] The three forks differ in kind, and each is heard in context within 2 seconds of being asked for.
- [ ] With Leave as is on, a part in the dry stems matches its source apart from level and fades.
- [ ] Drawing a new horizon never moves anything locked.
- [ ] All 40 dares can do themselves and be undone with one key.
- [ ] **Proud test:** of the seven test projects below, at least three become something she would play for a friend.

**Overprint**

- [ ] Two generated click tracks at 100 and 128 BPM, warped together, line up within 5 ms over 4 minutes.
- [ ] For five song pairs, the top three handshakes include at least one a person finds clever.
- [ ] A remix at the default Keep setting contains no more than 15% of the original’s running time.
- [ ] Children of two prints can be traced to both parents by ear and by eye.
- [ ] The same document and seed always give the same print.

**Jam**

- [ ] Control to sound takes under 40 ms with 8 stems, Geode and two Deep End instruments running, and no dropouts for 10 minutes.
- [ ] Rendering an unedited performance map matches the live recording to within -60 dBFS.
- [ ] A filter move from 50% to 100% over 2.1 s at 74.08 s is logged within 10 ms and 1% of those values.
- [ ] Closing the app mid-session keeps the recording up to the last second.
- [ ] Each Deep End instrument beats the ordinary way of doing its job in a blind comparison. Those that don’t are redesigned or cut.

Cabinet

- At any setting, output stays within 3 dB of the untouched sound’s loudness, apart from settings that are meant to be silent.
- 1,000 random settings per effect never clip, go silent for more than two bars or run away, including No Far Side held for ten minutes.
- A Laser Box path that should echo after one beat does so within 1 ms.
- A saved take, rendered again from its seed, matches the live recording to within -60 dBFS.
- Picture test: hearing one effect and shown two pictures, a person picks the right one at least 8 times in 10.

**Everywhere**

- [ ] 10,000 random versions never break the craft floor.
- [ ] Exported stems add up to the unmastered mix within -80 dBFS and land on the grid in Ableton Live 12 with warping off.

### Test material

Nothing here is a model to copy. The unfinished projects are raw material, and the finished songs are for checking beat grids and feeding ghosts.

| Unfinished project | What it has | What it asks of Horizon |
| --- | --- | --- |
| crystal cave 3 | 1:01, no clear turn anywhere | Make stillness go somewhere without breaking it |
| bamboo island demo 5 | 1:33, turns often, never holds longer than 23 seconds | Stay with one idea |
| green apple | A 4-bar loop at 136 BPM | Grow a whole life from almost nothing |
| evil beat | 40 bars at 120 BPM at one steady level | Stay flat and still be exciting, as “Misery Business” does |
| stalker | 20 bars at 120 BPM that trail off after bar 8 | Find what happens next |
| synth tyoe beat | 32 bars at 150 BPM, one chord part throughout | Change everything around something constant |
| csbeat | 76 bars at 124 BPM, 17 tracks, 215 clips | Find the moment worth pinning, then take things away |

| Finished song | Why it’s in the beat grid benchmark |
| --- | --- |
| Misery Business | Fast, live, easily read at half speed |
| Creep (Radiohead) | A loose live band |
| Creep (Frost Children) | Only two clear turns, so there are few landmarks to lock onto |
| Love Field | No drums until nearly halfway |
| Medicine | Drums arrive after 60% of the song |
| Do I Wanna Know | Slow and heavy, with a groove that fools detectors |
| U.N. Owen Was Her | Fast, dense, no singer |
| Barbie Girl | Perfectly steady. The control |
| UNETHICAL | Already caught one detector out |
| Creme de la Creme | Parts drop in and out constantly |

**Ready-made workflows**

- [ ] At least 10 ship. At least five are the building agent’s own ideas, not reworded starters or seeds.
- [ ] At least five leave behind something other than a song, stems or a video.
- [ ] Each one runs end to end in the sandbox on two different sets of generated input, and its result opens.
- [ ] Each one runs with Local Chat not installed.
- [ ] **Try-it test:** of 10 workflows run on real material, at least six are worth running again.

Tests use generated audio. Real songs for the listening test stay in a local folder outside git.

## Approval

Approved on December 22, 2026, to build in full. No questions are open. Anything unclear is decided by the builder and recorded in `docs/DECISIONS.md`.
