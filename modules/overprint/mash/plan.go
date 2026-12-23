package mash

import (
	"errors"
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
)

// Form is one way of laying out a record.
type Form struct{ ID, Name string }

// Forms for two or more songs; one song has the remix forms.
var (
	Forms      = []Form{{"trade", "Trading places"}, {"halves", "Two halves"}, {"split", "Rhythm of one, music of the other"}, {"choruses", "Chorus against chorus"}}
	RemixForms = []Form{{"rebuild", "Rebuilt"}, {"drop", "Chorus first"}}
)

// Loose is a sound that is not part of a song.
type Loose struct {
	ID, Kind, Hit, Use string
	Bars               float64 // loops and risers, in print bars (0 = one bar)
	// BPM is a loop's own tempo, Sec a sound's length.
	BPM, Sec float64
	GainDB   float64
}

// Thread is a handshake to centre the record on, in each song's own bars at
// its own tempo.
type Thread struct {
	A, B       string
	ABar, BBar float64
	// Shift is semitones on B that make it fit, when Fixed.
	Shift float64
	Fixed bool
}

// Keepsake is a stretch that must be on the record (own bars).
type Keepsake struct {
	Song      string
	Bar, Bars float64
}

// Request is what a record is made from.
type Request struct {
	ID     string // prefixes block IDs
	Songs  []Song
	Sounds []Loose
	Seed   int64
	Form   string // "" = seeded
	Lead   int    // 1-based song that sings first (0 = seeded)
	BPM    float64
	// Faster scales the chosen tempo (finishes); 0 = 1.
	Faster float64
	// Shifts hold songs' keys.
	Shifts    map[string]float64
	Thread    *Thread
	Keepsakes []Keepsake
	// Must are the parts of a song ("voice", "drums", "band") that have to be
	// plainly heard.
	Must map[string][]string
}

// Record is a planned print.
type Record struct {
	Name, Form, Story string
	BPM, Bars         float64
	Shifts            map[string]float64
	Blocks            []arrange.Block
	Sections          []arrange.Section
	Notes             []string
	BestBar           float64
}

// slot is one section of the record: who sings, over whose band.
type slot struct {
	kind   string // Intro, Verse, Chorus, Break, Outro, or "trade"
	name   string
	bars   int
	lead   int // song, -1 = nobody
	answer int // second voice, -1 = none
	drums  int // song the drums and bass come from, -1 = none
	music  int // song the music comes from, -1 = none
	// what the slot does differently
	noDrums, noBass, build, final, meet bool
	speed                               float64 // drums
	extra                               bool    // may be left out to keep the record short
	bassFrom                            int     // 1-based song to take the bass from (0 = the usual)
}

type take struct {
	song, bar int
}

type maker struct {
	req    Request
	rng    *rand.Rand
	songs  []*song
	rel    []int
	bpm    float64
	rec    Record
	n      int
	used   map[[3]int]int // song, part, source bar → times played
	sung   []float64      // bars each song has led
	played []float64
}

// ErrNothing is returned when no song has anything to play.
var ErrNothing = errors.New("mash: nothing to make a record from")

// Make plans a record.
func Make(req Request) (Record, error) {
	m := &maker{req: req, rng: rand.New(rand.NewPCG(uint64(req.Seed), 0x6d617368)), used: map[[3]int]int{}}
	lean := []float64{0, 0, 0.5, 1}[m.rng.IntN(4)]
	m.bpm = req.BPM
	if m.bpm <= 0 {
		m.bpm = tempo(req.Songs, lean)
		if len(req.Songs) == 1 {
			m.bpm *= []float64{1, 1.05, 0.95, 1.09}[m.rng.IntN(4)]
		}
		if req.Faster > 0 {
			m.bpm *= req.Faster
		}
		m.bpm = math.Round(m.bpm*100) / 100
	}
	for _, s := range req.Songs {
		if k := know(s, m.bpm); len(k.stems) > 0 && k.bars > 0 {
			m.songs = append(m.songs, k)
		}
	}
	if len(m.songs) == 0 {
		return Record{}, ErrNothing
	}
	if req.Lead == 0 {
		req.Lead = 1 + m.rng.IntN(len(m.songs))
		m.req.Lead = req.Lead
	}
	m.sung = make([]float64, len(m.songs))
	m.played = make([]float64, len(m.songs))
	m.balance()

	m.rec = Record{BPM: m.bpm, Shifts: map[string]float64{}, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Notes: []string{}}
	held := req.Shifts
	var want func([]int) float64
	if t := req.Thread; t != nil && t.Fixed {
		a, b := m.index(t.A), m.index(t.B)
		if a >= 0 && b >= 0 {
			want = func(s []int) float64 {
				if ((s[b]-s[a]-int(math.Round(t.Shift)))%12+12)%12 == 0 {
					return 10
				}
				return 0
			}
		}
	}
	if len(m.songs) == 1 && held == nil {
		// a remix may sit a step away
		held = map[string]float64{m.songs[0].ID: []float64{0, 0, 0, -1, 1, 2}[m.rng.IntN(6)]}
	}
	m.rel = keys(m.songs, held, want)
	for i, s := range m.songs {
		m.rec.Shifts[s.ID] = float64(m.rel[i])
	}

	slots := m.layOut()
	slots = m.fit(slots)
	m.place(slots)
	m.cover()
	full := make([]float64, len(slots))
	for i, x := range slots {
		full[i] = map[string]float64{Verse: -1, Chorus: 1, "trade": 0.01}[x.kind]
		if x.noDrums || x.build {
			full[i] = 0
		}
	}
	m.level(full)
	m.loose(slots)
	m.account()
	m.rec.Bars = 0
	for _, s := range m.rec.Sections {
		m.rec.Bars = math.Max(m.rec.Bars, s.Bar+s.Bars)
	}
	m.title()
	return m.rec, nil
}

func (m *maker) index(id string) int {
	return slices.IndexFunc(m.songs, func(s *song) bool { return s.ID == id })
}

// balance evens out the songs' levels, keeping each voice where it sat on its
// own band.
func (m *maker) balance() {
	level := make([]float64, len(m.songs))
	total, n := 0.0, 0.0
	for i, s := range m.songs {
		p := 0.0
		for _, st := range s.stems {
			if partOf(st.Role) != partVoice && st.Track.Loudness < 0 && st.Track.Loudness > -60 {
				p += math.Pow(10, (st.Track.Loudness+st.GainDB)/10)
			}
		}
		if p > 0 {
			level[i] = 10 * math.Log10(p)
			total, n = total+level[i], n+1
		}
	}
	for i, s := range m.songs {
		if level[i] != 0 {
			s.gain = math.Round(math.Max(-6, math.Min(6, total/n-level[i]))*10) / 10
		}
	}
}

// casting orders the songs: the lead first.
func (m *maker) casting() []int {
	n := len(m.songs)
	first := (m.req.Lead - 1 + n) % n
	out := []int{}
	for k := range n {
		out = append(out, (first+k)%n)
	}
	return out
}

func (m *maker) form() string {
	list := Forms
	if len(m.songs) == 1 {
		list = RemixForms
	}
	for _, f := range list {
		if f.ID == m.req.Form {
			return f.ID
		}
	}
	return list[m.rng.IntN(len(list))].ID
}

// layOut writes the form down.
func (m *maker) layOut() []slot {
	m.rec.Form = m.form()
	order := m.casting()
	var singers, bands []int
	for _, i := range order {
		if m.songs[i].sings() {
			singers = append(singers, i)
		}
		if m.songs[i].hasBand() {
			bands = append(bands, i)
		}
	}
	a := order[0]
	if len(singers) > 0 {
		a = singers[0]
	}
	b := a
	for _, i := range order {
		if i != a && m.songs[i].hasBand() {
			b = i
			break
		}
	}
	// voice and band: one song sings for another when the other cannot
	v := func(i int) int {
		if i >= 0 && m.songs[i].sings() {
			return i
		}
		if len(singers) > 0 {
			return singers[0]
		}
		return -1
	}
	band := func(i int) int {
		if i >= 0 && m.songs[i].hasBand() {
			return i
		}
		if len(bands) > 0 {
			return bands[0]
		}
		return -1
	}
	s := func(kind, name string, bars, lead, bed int) slot {
		x := slot{kind: kind, name: name, bars: bars, lead: -1, answer: -1, drums: band(bed), music: band(bed)}
		if lead >= 0 {
			x.lead = v(lead)
		}
		return x
	}
	mod := func(x slot, f func(*slot)) slot { f(&x); return x }
	extra := func(x *slot) { x.extra = true }

	if len(m.songs) == 1 {
		intro := mod(s(Intro, "Intro", 8, -1, a), func(x *slot) { x.noBass, x.build = true, true })
		stripped := mod(s(Chorus, "Chorus, stripped", 8, a, a), func(x *slot) { x.noDrums = true })
		drop := s(Chorus, "Drop", 16, a, a)
		verse := s(Verse, "Verse", 16, a, a)
		half := mod(s(Verse, "Half time", 8, a, a), func(x *slot) { x.speed = 0.5 })
		brk := mod(s(Break, "Break", 8, -1, a), func(x *slot) { x.noDrums = true })
		build := mod(s(Chorus, "Build", 8, a, a), func(x *slot) { x.build = true })
		final := mod(s(Chorus, "Last drop", 16, a, a), func(x *slot) { x.final = true })
		out := s(Outro, "Outro", 8, -1, a)
		if m.rec.Form == "drop" {
			return []slot{stripped, drop, mod(verse, extra), half, mod(s(Chorus, "Chorus", 8, a, a), extra), brk, s(Verse, "Verse two", 16, a, a), build, final, out}
		}
		return []slot{intro, verse, stripped, drop, half, mod(s(Verse, "Verse two", 8, a, a), extra), brk, build, final, out}
	}

	intro := mod(s(Intro, "Intro", 8, a, b), func(x *slot) { x.noBass, x.build = true, true })
	out := s(Outro, "Outro", 8, -1, b)
	trade := mod(s("trade", "Back and forth", 16, a, b), func(x *slot) { x.answer = v(b) })
	final := mod(s(Chorus, "Both", 16, a, b), func(x *slot) { x.final, x.answer = true, v(b) })
	if len(singers)+len(bands) > 0 && len(m.songs) > 2 {
		// everybody sings over the next song's band, then all of them finish
		body := []slot{}
		// verses ride the next song's whole band; choruses are layered: drums
		// of one song, chords of another, and with four the bass of a third
		n := len(order)
		for k, i := range order {
			j := order[(k+1)%n]
			chorus := s(Chorus, "Chorus", 8, i, j)
			if d := order[(k+2)%n]; m.songs[d].hasBand() {
				chorus.drums = d
			}
			if n > 3 {
				chorus.bassFrom = 1 + order[(k+3)%n]
			}
			body = append(body, s(Verse, "Verse", 16, i, j), chorus)
		}
		last := mod(s(Chorus, "Everybody", 16, a, b), func(x *slot) { x.final, x.answer = true, v(order[len(order)-1]) })
		return append(append([]slot{intro}, body...), last, mod(s(Outro, "Outro", 8, -1, order[len(order)-1]), func(*slot) {}))
	}
	var body []slot
	switch m.rec.Form {
	case "halves":
		body = []slot{s(Verse, "Verse", 16, a, b), s(Chorus, "Chorus", 8, a, b), mod(s(Verse, "Verse", 8, a, b), extra), mod(s(Chorus, "Chorus", 8, a, b), extra),
			trade, s(Verse, "Verse", 16, b, a), s(Chorus, "Chorus", 8, b, a), mod(s(Chorus, "Chorus", 8, b, a), extra), final}
	case "split":
		mix := func(x slot, d, mu int) slot { x.drums, x.music = band(d), band(mu); return x }
		body = []slot{mix(s(Verse, "Verse", 16, a, b), a, b), mix(s(Chorus, "Chorus", 8, b, a), a, b), mix(s(Verse, "Verse", 8, b, a), a, b),
			mod(trade, extra), mix(s(Verse, "Verse", 16, b, a), b, a), mix(s(Chorus, "Chorus", 8, a, b), b, a), mod(mix(s(Verse, "Verse", 8, a, b), b, a), extra),
			mix(mod(final, extra), a, b), mix(s(Chorus, "Last chorus", 8, b, a), b, a)}
	case "choruses":
		body = []slot{s(Chorus, "Chorus", 8, a, b), s(Chorus, "Chorus", 8, b, a), s(Verse, "Verse", 16, a, b), s(Chorus, "Chorus", 8, a, b),
			s(Verse, "Verse", 16, b, a), s(Chorus, "Chorus", 8, b, a), trade, mod(s(Verse, "Verse", 8, a, b), extra), mod(s(Chorus, "Chorus", 8, a, a), extra), final}
	default:
		body = []slot{s(Verse, "Verse", 16, a, b), s(Chorus, "Chorus", 8, a, b), s(Verse, "Verse", 16, b, a), s(Chorus, "Chorus", 8, b, a),
			trade, mod(s(Verse, "Verse", 8, a, b), extra), mod(s(Chorus, "Chorus", 8, a, b), extra), mod(s(Chorus, "Chorus", 8, b, a), extra), final}
	}
	return append(append([]slot{intro}, body...), out)
}

// fit brings the form to between two and a half and four minutes.
func (m *maker) fit(slots []slot) []slot {
	secs := func() float64 {
		n := 0
		for _, s := range slots {
			n += s.bars
		}
		return float64(n) * 240 / m.bpm
	}
	for i := len(slots) - 1; i >= 0 && secs() > 225; i-- {
		if slots[i].extra {
			slots = slices.Delete(slots, i, i+1)
		}
	}
	// still long (many songs, slow tempo): shorten the sixteens
	for i := 0; i < len(slots) && secs() > 236; i++ {
		if slots[i].bars == 16 {
			slots[i].bars = 8
		}
	}
	// short (a quick tempo): play the middle again
	for k := 0; secs() < 165 && k < 8; k++ {
		j := len(slots) - 2
		i := 1 + (k*2)%max(1, len(slots)-3)
		x, y := slots[i], slots[min(i+1, j)]
		x.extra, y.extra, x.meet, y.meet = true, true, false, false
		slots = slices.Insert(slots, j, x, y)
	}
	if t := m.req.Thread; t != nil {
		// the thread is the middle of the record
		a, b := m.index(t.A), m.index(t.B)
		if a >= 0 && b >= 0 {
			if !m.songs[a].sings() {
				a, b = b, a
			}
			if m.songs[a].sings() {
				x := slot{kind: Chorus, name: "Where they meet", bars: 16, lead: a, answer: -1, drums: b, music: b, meet: true}
				if !m.songs[b].hasBand() {
					x.drums, x.music = a, a
				}
				slots = slices.Insert(slots, len(slots)/2, x)
			}
		}
	}
	return slots
}
