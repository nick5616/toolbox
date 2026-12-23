package angles

import (
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Angle is one point of view.
type Angle struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Promise string `json:"promise"`
	// Tempo pulls the print slower or faster than the songs would sit.
	Tempo float64 `json:"tempo"`
	// Spec marks the eight SPEC.md names.
	Spec bool `json:"spec"`

	build func(*pen) error
}

// Plain is the default: one song printed over another, with no angle at all.
const Plain = ""

// All are the angles, in the order they are offered. The first is the plain
// mash-up.
var All = []Angle{
	{ID: Plain, Name: "Straight over", Promise: "One song printed over another, and nothing clever.", Tempo: 1, build: straight},
	{ID: "basslines-side", Name: "The bassline’s side of the story", Promise: "The bass leads. Everything else only reacts.", Tempo: 1, Spec: true, build: bassline},
	{ID: "between-the-words", Name: "Between the words", Promise: "Built from breaths, tails and room noise. The voice itself appears once.", Tempo: 1, Spec: true, build: between},
	{ID: "twenty-years-later", Name: "Twenty years later", Promise: "Slower, fewer, faded. One thing is still perfectly clear.", Tempo: 0.87, Spec: true, build: twentyYears},
	{ID: "never-gets-there", Name: "Never gets there", Promise: "The chorus is always about to arrive.", Tempo: 1, Spec: true, build: neverGetsThere},
	{ID: "one-word", Name: "One word", Promise: "A single syllable becomes the whole band.", Tempo: 1, Spec: true, build: oneWord},
	{ID: "the-other-person", Name: "The other person", Promise: "The second voice is who the first one was singing to.", Tempo: 1, Spec: true, build: otherPerson},
	{ID: "next-door", Name: "Next door", Promise: "The whole thing through a wall, until somebody opens the door.", Tempo: 1, Spec: true, build: nextDoor},
	{ID: "speedrun", Name: "Speedrun", Promise: "Every good part, in sixty seconds.", Tempo: 1.04, Spec: true, build: speedrun},
	{ID: "voicemail", Name: "Voicemail", Promise: "Each line left after the tone, and nobody picks up.", Tempo: 1, build: voicemail},
	{ID: "last-one-standing", Name: "Last one standing", Promise: "Starts with everything. Loses somebody every time round.", Tempo: 1, build: lastStanding},
	{ID: "stuck-record", Name: "Stuck record", Promise: "One bar won’t let go, and every pass it catches somewhere else.", Tempo: 1, build: stuck},
	{ID: "walking-backwards", Name: "Walking backwards", Promise: "Told last thing first. It ends where it began.", Tempo: 1, build: backwards},
	{ID: "thrown", Name: "Thrown to the echo", Promise: "Drums and bass hold still while single words are thrown into the room.", Tempo: 0.97, build: thrown},
	{ID: "lighthouse", Name: "Lighthouse", Promise: "One thing keeps coming round, sooner each time.", Tempo: 1, build: lighthouse},
}

// ByID finds an angle.
func ByID(id string) (Angle, bool) {
	i := slices.IndexFunc(All, func(a Angle) bool { return a.ID == id })
	if i < 0 {
		return Angle{}, false
	}
	return All[i], true
}

var errNothing = core.ValidationError("There's nothing in these songs to print with", nil)

// cast is who plays what in this print.
type cast struct {
	// bed is the song whose band carries it, voice the one that sings. They are
	// the same song when there is only one.
	bed, voice *Song
	// home is where the bed lives, say where the voice does.
	home, say Frag
}

// Prepare readies the songs: lengths, lines and what each may lend.
func (m *Material) Prepare() {
	for _, s := range m.Songs {
		s.prepare()
		s.budget = math.Floor(math.Max(0.02, math.Min(1, m.Keep))*s.bars*4) / 4
	}
}

// Build makes an angle's sheet. id prefixes the block IDs.
func Build(angle, id string, m *Material) (Sheet, error) {
	a, ok := ByID(angle)
	if !ok {
		return Sheet{}, core.ValidationError("That angle doesn't exist", nil)
	}
	if len(m.Songs) == 0 || m.BPM <= 0 {
		return Sheet{}, errNothing
	}
	m.Prepare()
	p := &pen{m: m, rng: rand.New(rand.NewPCG(uint64(m.Seed), 0x0a7e1e)), id: id}
	p.out.Sections, p.out.Blocks, p.out.Notes = []arrange.Section{}, []arrange.Block{}, []string{}
	p.keepsakes()
	if err := a.build(p); err != nil {
		return Sheet{}, err
	}
	p.meet()
	p.kept()
	p.loose()
	p.finish()
	if len(p.out.Blocks) == 0 {
		return Sheet{}, errNothing
	}
	return p.out, nil
}

// keepsakes are taken before anything else, each a share of what its song may
// lend.
func (p *pen) keepsakes() {
	for _, s := range p.m.Songs {
		var mine []Keepsake
		for _, k := range p.m.Keepsakes {
			if k.Song == s.ID && k.Bars > 0 {
				mine = append(mine, k)
			}
		}
		for i, k := range mine {
			share := s.room() / float64(len(mine)-i)
			n := math.Min(k.Bars, math.Max(0.5, math.Floor(share*4)/4))
			f := s.takeAt(k.From, n)
			if !f.ok() || f.Bars < k.Bars-0.3 {
				p.note("Keep is too low for all of a keepsake: turn it up to hear more of it")
			}
		}
	}
}

// casting chooses who carries and who sings.
func (p *pen) casting() cast {
	m := p.m
	var voices, beds []*Song
	for _, s := range m.Songs {
		if s.Sings() {
			voices = append(voices, s)
		}
		if len(s.Band()) > 0 {
			beds = append(beds, s)
		}
	}
	var c cast
	byID := func(id string) *Song {
		for _, s := range m.Songs {
			if s.ID == id {
				return s
			}
		}
		return nil
	}
	if a := m.Anchor; a != nil && byID(a.A) != nil && byID(a.B) != nil {
		x, y := byID(a.A), byID(a.B)
		// The one with a voice sings; the other carries.
		if y.Sings() && len(x.Band()) > 0 && (!x.Sings() || p.rng.IntN(2) == 0) {
			c.voice, c.bed = y, x
		} else {
			c.voice, c.bed = x, y
		}
	} else {
		if len(voices) > 0 {
			c.voice = voices[p.rng.IntN(len(voices))]
		}
		others := slices.DeleteFunc(slices.Clone(beds), func(s *Song) bool { return s == c.voice })
		// A band with real parts is worth more than a whole mix, which sings already.
		if stems := slices.DeleteFunc(slices.Clone(others), func(s *Song) bool { return len(s.Drums)+len(s.Bass)+len(s.Melody) == 0 }); len(stems) > 0 {
			others = stems
		}
		switch {
		case len(others) > 0:
			c.bed = others[p.rng.IntN(len(others))]
		case len(beds) > 0:
			c.bed = beds[p.rng.IntN(len(beds))]
		default:
			c.bed = c.voice
		}
	}
	if c.voice == nil {
		for _, s := range m.Songs {
			if s != c.bed && len(s.Band()) > 0 {
				c.voice = s
			}
		}
		if c.voice == nil {
			c.voice = c.bed
		}
	}
	return c
}

// homes picks where each of the cast lives: the anchored moment, else what was
// kept, else the loudest sung stretch. n is how long a home would ideally be.
func (p *pen) homes(c *cast, n float64) {
	at := func(s *Song, want float64) Frag {
		if a := p.m.Anchor; a != nil {
			switch s.ID {
			case a.A:
				return s.takeAt(a.ABar, math.Max(want, a.Bars))
			case a.B:
				return s.takeAt(a.BBar, math.Max(want, a.Bars))
			}
		}
		for _, k := range p.m.Keepsakes {
			if k.Song == s.ID {
				return s.takeAt(k.From, math.Min(want, math.Max(1, k.Bars)))
			}
		}
		jitter := map[float64]float64{}
		return s.take(want, func(at, n float64) float64 {
			j, ok := jitter[at]
			if !ok {
				j = p.rng.Float64() * 0.25
				jitter[at] = j
			}
			return s.loud(at, n) + 0.3*s.sung(at, n) + j
		})
	}
	// Leave some of the budget for what the recipe asks for next.
	share := func(s *Song) float64 { return math.Max(1, math.Min(n, math.Floor(s.budget*0.6))) }
	c.home = at(c.bed, share(c.bed))
	if c.voice == c.bed {
		c.say = c.home
	} else {
		c.say = at(c.voice, share(c.voice))
	}
}

// lines are what the cast's singer has to say: the lines in their home first,
// then more, as many as the budget allows.
func (p *pen) lines(s *Song, home Frag, n int) []Frag {
	out := s.inside(home)
	if len(out) > n {
		out = out[:n]
	}
	if len(out) < n {
		more := s.takeLines(n-len(out), 6, func(at, n float64) float64 { return s.loud(at, n) + p.rng.Float64()*0.2 })
		for _, m := range more {
			if !slices.ContainsFunc(out, func(o Frag) bool { return math.Abs(o.From-m.From) < 0.5 }) {
				out = append(out, m)
			}
		}
	}
	return out
}

// quiet is a calm stretch of a song.
func (p *pen) quiet(s *Song, n float64) Frag {
	return s.take(n, func(at, n float64) float64 { return -math.Abs(s.loud(at, n)-0.3) - 0.5*s.sung(at, n) })
}

// song is the original a source came from.
func (p *pen) song(source string) *Song {
	for _, s := range p.m.Songs {
		for _, part := range slices.Concat(s.Voice, s.Drums, s.Bass, s.Melody, s.Mix) {
			if part.ID == source {
				return s
			}
		}
	}
	return nil
}

func (p *pen) part(source string) (Part, bool) {
	s := p.song(source)
	if s == nil {
		return Part{}, false
	}
	for _, part := range slices.Concat(s.Voice, s.Drums, s.Bass, s.Melody, s.Mix) {
		if part.ID == source {
			return part, true
		}
	}
	return Part{}, false
}

// heardAt reports whether a block of the song reads bar `own` of it, and when.
func (p *pen) heardAt(songID string, own float64) []float64 {
	var out []float64
	for _, b := range p.out.Blocks {
		s := p.song(b.Source)
		if s == nil || s.ID != songID {
			continue
		}
		span := b.Bars
		if b.Loop && b.LoopBars > 0 {
			span = math.Min(b.Bars, b.LoopBars)
		}
		if own >= b.Offset-1e-6 && own < b.Offset+span-1e-6 {
			out = append(out, b.Bar+own-b.Offset)
		}
	}
	return out
}

// Meets reports whether a sheet plays the anchored moment of both songs at the
// same time, somewhere.
func (p *pen) meets() bool {
	a := p.m.Anchor
	x, y := p.heardAt(a.A, a.ABar), p.heardAt(a.B, a.BBar)
	for _, i := range x {
		for _, j := range y {
			if math.Abs(i-j) < 0.3 {
				return true
			}
		}
	}
	return false
}

// meet makes sure the moment a print was built around is in it.
func (p *pen) meet() {
	a := p.m.Anchor
	if a == nil || p.meets() {
		return
	}
	var x, y *Song
	for _, s := range p.m.Songs {
		if s.ID == a.A {
			x = s
		}
		if s.ID == a.B {
			y = s
		}
	}
	if x == nil || y == nil {
		return
	}
	// The second song's voice over the first's band, or the other way about.
	bed, voice, bedAt, voiceAt := x, y, a.ABar, a.BBar
	if len(voice.Voice) == 0 || len(bed.Band()) == 0 {
		bed, voice, bedAt, voiceAt = y, x, a.BBar, a.ABar
	}
	n := math.Max(2, math.Ceil(a.Bars))
	bf := bed.takeAt(bedAt, math.Min(n, math.Max(1, bed.budget)))
	if !bf.ok() {
		bf = Frag{bed, bedAt, math.Min(n, bed.bars-bedAt)}
	}
	sec := p.section("Where they meet", n*2)
	p.loop(bf, bed.Rhythm(), sec.Bar, sec.Bars)
	parts := voice.Voice
	if len(parts) == 0 {
		parts = voice.Tune()
	}
	vf := voice.takeAt(voiceAt, math.Min(n, math.Max(1, voice.budget)))
	if !vf.ok() {
		vf = Frag{voice, voiceAt, math.Min(n, voice.bars-voiceAt)}
	}
	for k := range 2 {
		for _, part := range parts {
			if b := p.put(part, sec.Bar+float64(k)*n, math.Min(n, vf.Bars), vf.From); b != nil {
				purpose(arrange.PromiseWords)(b)
			}
		}
	}
	p.beforeTheEnd()
}

// beforeTheEnd moves the last section added in front of the one before it, so
// that a print still ends on its ending.
func (p *pen) beforeTheEnd() {
	n := len(p.out.Sections)
	if n < 3 {
		return
	}
	end, added := p.out.Sections[n-2], p.out.Sections[n-1]
	for i := range p.out.Blocks {
		b := &p.out.Blocks[i]
		switch {
		case b.Bar >= added.Bar-1e-6:
			b.Bar -= end.Bars
		case b.Bar >= end.Bar-1e-6:
			b.Bar += added.Bars
		case b.Bar+b.Bars > end.Bar+1e-6:
			b.Bars = end.Bar - b.Bar
		}
	}
	added.Bar = end.Bar
	end.Bar += added.Bars
	p.out.Sections[n-2], p.out.Sections[n-1] = added, end
}

// kept makes sure every keepsake is heard at least once.
func (p *pen) kept() {
	for _, k := range p.m.Keepsakes {
		if len(p.heardAt(k.Song, k.From)) > 0 {
			continue
		}
		var s *Song
		for _, x := range p.m.Songs {
			if x.ID == k.Song {
				s = x
			}
		}
		if s == nil {
			continue
		}
		f := s.takeAt(k.From, math.Min(k.Bars, math.Max(0.5, s.room())))
		if !f.ok() {
			p.note("A keepsake didn’t fit inside Keep")
			continue
		}
		sec := p.section("Kept", math.Max(1, math.Ceil(f.Bars)))
		parts := s.Band()
		if len(s.Voice) > 0 && s.sung(f.From, f.Bars) > 0.1 {
			parts = slices.Concat(parts, s.Voice)
		}
		for _, part := range parts {
			if b := p.put(part, sec.Bar, f.Bars, f.From); b != nil {
				purpose(arrange.PromiseWords)(b)
			}
		}
	}
}

// loose lays the loose sounds that aren't drum hits on.
func (p *pen) loose() {
	optional := 0
	sections := slices.Clone(p.out.Sections)
	if len(sections) == 0 {
		return
	}
	loudest := p.loudest(sections)
	for _, s := range p.m.Sounds {
		// Drum one-shots belong to the pattern engine.
		if s.Use == "hand" || (s.Kind == "one-shot" && s.Hit != "") || s.Use == "can" && (optional >= 2 || p.rng.IntN(2) == 0) {
			continue
		}
		if s.Use == "can" {
			optional++
		}
		part := Part{ID: s.ID}
		switch s.Kind {
		case "one-shot":
			p.put(part, loudest.Bar, 1, 0)
		case "riser":
			if loudest.Bar >= 2 {
				p.put(part, loudest.Bar-2, 2, 0)
			}
		case "vocal-tag":
			p.put(part, sections[len(sections)-1].Bar, 1, 0)
			if s.Use == "must" {
				p.put(part, sections[0].Bar, 1, 0)
			}
		default: // loops and textures sit under the loudest stretch
			if b := p.put(part, loudest.Bar, loudest.Bars, 0); b != nil {
				b.Loop = true
			}
		}
	}
}

// loudest is the section with the most going on.
func (p *pen) loudest(sections []arrange.Section) arrange.Section {
	best, n := sections[0], -1.0
	for _, s := range sections {
		sum := 0.0
		for _, b := range p.out.Blocks {
			sum += math.Max(0, math.Min(b.Bar+b.Bars, s.Bar+s.Bars)-math.Max(b.Bar, s.Bar))
		}
		if sum/s.Bars > n+1e-9 {
			best, n = s, sum/s.Bars
		}
	}
	return best
}

// finish is what a finish asks of the plan itself.
func (p *pen) finish() {
	switch p.m.Finish {
	case "club":
		for i := range p.out.Blocks {
			if part, ok := p.part(p.out.Blocks[i].Source); ok && part.Role == arrange.RoleDrums {
				p.out.Blocks[i].GainDB += 1.5
			}
		}
	case "hyperpop":
		// Stretching is off the leash, the voice goes up and section ends stutter.
		for i := range p.out.Blocks {
			b := &p.out.Blocks[i]
			part, ok := p.part(b.Source)
			if !ok {
				continue
			}
			purpose(arrange.PromiseStretch)(b)
			if isVoice(part.Role) && b.Shift == 0 {
				b.Shift = 3
				purpose(arrange.PromiseClash)(b)
			}
			for _, s := range p.out.Sections {
				end := s.Bar + s.Bars
				if part.Role == arrange.RoleDrums && b.Bar < end-0.5 && b.Bar+b.Bars >= end-1e-6 && len(b.Moves) == 0 {
					move(arrange.MoveStutter, end-0.5-b.Bar, 0.5, 1, map[string]float64{"div": 16})(b)
				}
			}
		}
	}
}

func isVoice(r arrange.Role) bool {
	return r == arrange.RoleLeadVocal || r == arrange.RoleBackingVocal
}

func barOf(t *arrange.Track, ms float64) float64 { return tracks.MsBar(t.Grid, ms) }
