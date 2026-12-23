# The Deep End (Phase 29, package D2)

Eight instruments from SPEC's Tray 3, two new ones, and Black Hole and Weather
(the Cabinet's, stood on the same shelf). Each has a picture that is played
directly, a plain view, one honest line under the picture, and ordinary board
controls (logged, mapped, replayed, neutral on Panic).

Devices are in `frontend/src/blocks/dsp/<id>`, pictures in
`frontend/src/blocks/deep`, the tray and floor in `frontend/src/tools/jam/deep`.

## How they are built

- A Deep End device is always switched in and passes sound through bit for bit
  until something is chosen, so one that needs to have been listening already has.
- Couples Therapy, Skin Swap, Telephone and Washing Line stand on every channel
  and one hand turns all the copies. The rest stand on the whole mix.
- Seeded, no clock, no unseeded randomness: Spill, Telephone and the Familiar
  repeat exactly.

## How to compare blind

The same for every instrument. Load one song. Make version A with the instrument
(play it into a take, export the Mix). Make version B the ordinary way, in any
editor, giving yourself the time the instrument took plus five minutes. Match
loudness within 0.5 LU. Have someone else name the files 1 and 2 by coin toss.
Listen three times each and answer, before the reveal: which does the job better,
and by how much (0 to 3)? Repeat over three songs. An instrument that does not
win two of the three, with the time counted, should be cut.

No such listening has been done yet. Everything below is measured, not heard.

## The instruments

| Instrument | Job | Ordinary way | What to listen for | Measured |
| --- | --- | --- | --- | --- |
| Couples Therapy | Two parts are muddy together | Sidechain compressor or hand EQ (a dynamic unmasking plug-in is the fair rival) | Both clearer, neither ducking audibly | Masking down 9.8 dB, only bands that fight are cut |
| Skin Swap | A part is right but dull | Re-record or resample it on another sound; a vocoder | Same line, the other's grain, no warble | Envelope correlation 0.936, right note 100% |
| Telephone | A loop is good and you're sick of it | Chop and reorder by hand, eight variations | Related, further each time, in key | Distance rises listener by listener (0 to 0.212), 123 of 123 pitched slices on chord tones |
| The Familiar | Something is missing | Place vocal chops or ear candy in the gaps by hand | Answers that sound meant | 66% of its sound in gaps, 0.1 ms off grid; speaks in 4 of 16 bars over a song with no gaps |
| Séance | An intro that belongs to this song | Reverb wash of the song, or a high-passed bounce | Recognisably this song, without its front | Chord down 22 dB while hiss rises 19 dB |
| Wrong Door | A section needs to happen somewhere else | Pick reverb and filter presets and automate between them | Four places, no clicks moving between | Rooms at least 9 dB apart; largest step while leaping 0.009 |
| Spill | A fill nobody would program | Program or stutter a fill by hand | Falls apart, lands | 27 hits bunching into the downbeat, bit-equal to dry from it |
| Gearbox | A different kind of lift | Half-time and stutter plug-ins, automated | The slam on the beat; a missed shift that is ugly on purpose | Missed shift: both gears at -12 dB |
| Undertow (new) | A downbeat should be sucked in | Bounce the downbeat, reverb it, reverse, drag it into place | Arrives exactly, sounds like the song | Swells -44 to -34 dB over four beats, downbeat untouched |
| Washing Line (new) | Echo the ends of phrases, only the ends | Automate delay sends word by word | Last word thrown, nothing over the singing | -18 dB in the gap, silent once the voice returns |

CPU, share of real time on one core (warm): Couples 0.7%, Skin Swap 2.4%,
Telephone 0.9%, Familiar 0.4%, Séance 4.9%, Wrong Door 7.2%, Spill 0.2%,
Gearbox 0.3%, Undertow 1.9%, Washing Line 0.1%. Wrong Door is the only one over
6%: between two doors it runs two rooms.

## The two new ones, against SPEC's three tests

- **Undertow**: a reverse reverb is an old studio trick. What is new is doing it
  live, from the song's own next downbeat, by dragging the sea out. It overlaps
  Black Hole's reversed return, which is slower and swallows the whole song.
- **Washing Line**: delay throws are standard. What is new is that nothing is
  automated: it hears the phrase end. Of all of them it is the closest to a
  known plug-in feature.

Both pass "names the job" and "faster than the ordinary way". On "nobody has seen
it" they are weaker than the eight: the gesture and picture are new, the sound
trick is not.

## Cuts

None of the ten was cut: each passed its behaviour test, and cutting on measured
numbers alone would be guessing at taste. Cut first, if listening disappoints:
Washing Line (least new), then the Familiar (its choices are the hardest to make
musical), then Couples Therapy (a subtle job that good tools already do).

Ranking by expected usefulness, best first: Telephone, Spill, Gearbox, Skin Swap,
Séance, Wrong Door, Undertow, Couples Therapy, the Familiar, Washing Line.

## Limits

- Devices on the whole mix (Familiar, Séance, Wrong Door, Spill, Gearbox,
  Undertow) are in the Mix export and not in exported stems, like other effects
  on the whole mix.
- Choices of a part ("who", "seat", "skin") are stored by channel position.
  Removing a channel shifts them.
- At most four pictures show at once; the rest wait as tags and keep working.
- Telephone catches one bar. Familiar, Couples and Skin Swap follow the first
  eight channels.
