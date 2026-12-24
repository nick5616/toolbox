package horizon

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/names"
	"toolbox/core/arrange/plan"
)

// Whole songs and their stems: where a piece starts, the ways it can go on,
// and how loud it is. A loop is something to grow; a song is something to
// choose stretches of.

const wayBars = 16.0

// wholes are the parts that are (stems of) a song rather than a loop.
func wholes(d *Document) []Part {
	var out []Part
	for _, p := range d.Parts {
		if p.Bars >= longPart && p.Role != arrange.RoleOneShot && p.Role != arrange.RoleFX {
			out = append(out, p)
		}
	}
	return out
}

func (s *Service) heard(d *Document) map[string]*arrange.Track {
	out := map[string]*arrange.Track{}
	if s.m.cfg.Work == nil {
		return out
	}
	for _, p := range d.Parts {
		if t, err := s.m.cfg.Work.Tracks().Track(p.Path); err == nil && t != nil {
			out[p.ID] = t
		}
	}
	return out
}

// barPower is a part's mean-square level in one of its own bars (LUFS as power).
func barPower(t *arrange.Track, bar float64) float64 {
	if t == nil || len(t.Energy) == 0 {
		return math.Pow(10, -1.8)
	}
	// over the bars that sound, as integrated loudness is gated
	mean, n := 0.0, 0.0
	for _, e := range t.Energy {
		if e > 0.3 {
			mean, n = mean+math.Pow(10, 3.6*(float64(e)-1)), n+1
		}
	}
	mean /= math.Max(n, 1)
	i := int(math.Mod(math.Max(0, bar), float64(len(t.Energy))))
	return math.Pow(10, t.Loudness/10) * math.Pow(10, 3.6*(float64(t.Energy[i])-1)) / math.Max(mean, 1e-9)
}

// stretch is how loud parts are together over bars of their song from `from`.
func stretch(parts []Part, tr map[string]*arrange.Track, from, bars float64) float64 {
	sum := 0.0
	for x := 0.0; x < bars; x++ {
		for _, p := range parts {
			sum += barPower(tr[p.ID], from+x)
		}
	}
	return sum / bars
}

// songOf groups a song's stems.
func songOf(p Part) string { return names.Split(p.Path).Title }

func firstSongOf(parts []Part) []Part {
	if len(parts) == 0 {
		return nil
	}
	return slices.DeleteFunc(slices.Clone(parts), func(p Part) bool { return songOf(p) != songOf(parts[0]) })
}

// startBar is where a song is worth starting: the first four-bar line whose
// sixteen bars are nearly as strong as the best there are.
func startBar(song []Part, tr map[string]*arrange.Track) float64 {
	length := 0.0
	for _, p := range song {
		length = math.Max(length, p.Bars)
	}
	var at []float64
	var power []float64
	best := 0.0
	for x := 0.0; x+wayBars <= length+1e-9; x += 4 {
		v := stretch(song, tr, x, wayBars)
		// the first bar must already sound, not only what follows it
		if stretch(song, tr, x, 2) < 0.4*v {
			v *= 0.3
		}
		at, power = append(at, x), append(power, v)
		best = math.Max(best, v)
	}
	for i, v := range power {
		if v >= 0.7*best {
			return at[i]
		}
	}
	return 0
}

func songBlock(p Part, bar, bars, offset float64, n int) arrange.Block {
	return arrange.Block{
		ID: fmt.Sprintf("w-%s-%d-%s", p.ID, n, core.NewID()), Source: p.ID, Bar: bar, Bars: bars, Offset: offset, Loop: true, Seed: 1,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
	}
}

// Start begins a piece of whole songs: sixteen good bars of the first, every
// stem as it was made. ok is false for loops, which are gathered instead.
func (s *Service) Start(d Document) (Document, error) {
	song := firstSongOf(wholes(&d))
	if len(song) == 0 {
		return d, core.ValidationError("No whole song here", nil)
	}
	from := startBar(song, s.heard(&d))
	p := PathByID(&d, d.ActiveID)
	p.Blocks = []arrange.Block{}
	for i, part := range song {
		p.Blocks = append(p.Blocks, songBlock(part, 0, wayBars, from, i))
	}
	p.Bars, p.Kind, p.Reason = wayBars, "drawn", "The start of the song"
	d.Horizon = flat(wayBars)
	return d, nil
}

// playingAt is who sounds at the end of the path, and where each is reading.
func playingAt(d *Document, blocks []arrange.Block, end float64) map[string]float64 {
	out := map[string]float64{}
	for _, b := range blocks {
		if !b.Muted && b.Bar < end-1e-9 && b.Bar+b.Bars >= end-0.5 {
			out[b.Source] = b.Offset + (end-b.Bar)*speedOf(b)
		}
	}
	return out
}

var partWord = map[arrange.Role]string{
	arrange.RoleLeadVocal: "vocals", arrange.RoleBackingVocal: "backing vocals", arrange.RoleDrums: "drums",
	arrange.RoleBass: "bass", arrange.RoleMusic: "music",
}

func wordsFor(parts []Part) string {
	var w []string
	for _, p := range parts {
		n := partWord[p.Role]
		if n == "" {
			n = p.Name
		}
		if !slices.Contains(w, n) {
			w = append(w, n)
		}
	}
	if len(w) > 1 {
		return strings.Join(w[:len(w)-1], ", ") + " and " + w[len(w)-1]
	}
	return strings.Join(w, "")
}

func upper(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// changes says what a new line-up does to the old one.
func changes(before, after []Part) string {
	has := func(list []Part, id string) bool {
		return slices.ContainsFunc(list, func(p Part) bool { return p.ID == id })
	}
	var in, out []Part
	for _, p := range after {
		if !has(before, p.ID) {
			in = append(in, p)
		}
	}
	for _, p := range before {
		if !has(after, p.ID) {
			out = append(out, p)
		}
	}
	var say []string
	if len(out) > 0 {
		say = append(say, wordsFor(out)+" drop out")
	}
	if len(in) > 0 {
		say = append(say, wordsFor(in)+" come in")
	}
	if len(say) == 0 {
		return "Same players"
	}
	return upper(strings.Join(say, ", "))
}

func clock(bar, bpm float64) string {
	sec := int(bar * 240 / math.Max(bpm, 40))
	return fmt.Sprintf("%d:%02d", sec/60, sec%60)
}

// ways are three next stretches of whole songs: carry on, change who plays,
// jump to the biggest part.
func ways(d Document, atBar float64, seed int64, tr map[string]*arrange.Track, with Planning) []Branch {
	in, at := planInput(&d, atBar, seed, with)
	all := wholes(&d)
	now := playingAt(&d, in.Score.Blocks, at)
	var on []Part
	for _, p := range all {
		if _, ok := now[p.ID]; ok {
			on = append(on, p)
		}
	}
	if len(on) == 0 {
		on = firstSongOf(all)
	}
	lead := on[0]
	song := slices.DeleteFunc(slices.Clone(all), func(p Part) bool { return songOf(p) != songOf(lead) })
	others := slices.DeleteFunc(slices.Clone(all), func(p Part) bool { return songOf(p) == songOf(lead) })
	here := now[lead.ID]
	// where each stretch of the song starts that it could jump to
	length := lead.Bars
	var spots []float64
	for x := 0.0; x+wayBars <= length+1e-9; x += 8 {
		if math.Abs(x-here) >= 8 {
			spots = append(spots, x)
		}
	}
	sort.SliceStable(spots, func(i, j int) bool {
		return stretch(song, tr, spots[i], wayBars) > stretch(song, tr, spots[j], wayBars)
	})
	best := stretch(song, tr, here, 1)
	for _, x := range spots {
		best = math.Max(best, stretch(song, tr, x, wayBars))
	}
	place := func(x float64) string {
		where := clock(x, d.TempoBPM)
		if stretch(song, tr, x, wayBars) >= 0.8*best {
			return "the big part (" + where + " in the song)"
		}
		return "a quieter part (" + where + " in the song)"
	}
	carry := here
	if carry+wayBars > length+1e-9 {
		carry = math.Mod(carry, math.Max(wayBars, length))
	}
	role := func(list []Part, r arrange.Role) bool {
		return slices.ContainsFunc(list, func(p Part) bool { return p.Role == r })
	}
	without := func(list []Part, r ...arrange.Role) []Part {
		return slices.DeleteFunc(slices.Clone(list), func(p Part) bool { return slices.Contains(r, p.Role) })
	}

	type way struct {
		kind    string
		players []Part
		offsets map[string]float64
		words   string
	}
	offsetsAt := func(players []Part, x float64) map[string]float64 {
		m := map[string]float64{}
		for _, p := range players {
			m[p.ID] = x
		}
		return m
	}
	var list []way

	stay := way{kind: "stay", players: on, offsets: offsetsAt(on, carry)}
	stay.words = "Same players, the song carries straight on"
	list = append(list, stay)

	// Turn: another line-up of the same song, or one song's voice over another's band.
	var turns []way
	if len(others) > 0 && role(on, arrange.RoleLeadVocal) {
		band := without(others, arrange.RoleLeadVocal, arrange.RoleBackingVocal)
		voice := slices.DeleteFunc(slices.Clone(on), func(p Part) bool { return p.Role != arrange.RoleLeadVocal })
		if len(band) > 0 {
			band = firstSongOf(band)
			players := append(slices.Clone(voice), band...)
			o := offsetsAt(voice, carry)
			x := startBar(band, tr)
			for _, p := range band {
				o[p.ID] = x
			}
			turns = append(turns, way{players: players, offsets: o, words: "The voice stays, " + songTitle(band[0]) + " takes over the band"})
		}
	}
	if len(on) < len(song) {
		turns = append(turns, way{players: song, offsets: offsetsAt(song, carry), words: changes(on, song) + ", the song carries on"})
	}
	if role(on, arrange.RoleDrums) && len(without(on, arrange.RoleDrums)) > 0 {
		p := without(on, arrange.RoleDrums)
		turns = append(turns, way{players: p, offsets: offsetsAt(p, carry), words: "Drums drop out, " + wordsFor(p) + " carry on"})
	}
	if role(on, arrange.RoleLeadVocal) && len(without(on, arrange.RoleLeadVocal, arrange.RoleBackingVocal)) > 0 {
		p := without(on, arrange.RoleLeadVocal, arrange.RoleBackingVocal)
		turns = append(turns, way{players: p, offsets: offsetsAt(p, carry), words: "Vocals drop out, the band carries on"})
	}
	if len(turns) > 0 {
		t := turns[int(uint64(seed)%uint64(len(turns)))]
		t.kind = "turn"
		list = append(list, t)
	}

	if len(spots) > 0 {
		x := spots[int(uint64(seed)%uint64(min(3, len(spots))))]
		players := song
		words := "Jumps to " + place(x)
		if c := changes(on, players); c != "Same players" {
			words = c + ", jumps to " + place(x)
		}
		list = append(list, way{kind: "leap", players: players, offsets: offsetsAt(players, x), words: words})
	}

	out := []Branch{}
	for _, w := range list {
		c := plan.Candidate{From: at, Bars: wayBars, Reason: w.words + "."}
		for i, p := range w.players {
			c.Blocks = append(c.Blocks, songBlock(p, at, wayBars, w.offsets[p.ID], i))
		}
		out = append(out, branch(&d, in, c, w.kind, seed))
	}
	return out
}

func songTitle(p Part) string {
	n := SongName(p.Path)
	t, _, _ := strings.Cut(n, " · ")
	return t
}

// Level is the gain each eight bars of the song should play at, in dB: the
// loudest near -14 LUFS and none much more than 6 dB under it. It changes no
// document; the window and the export apply it to what is rendered.
func (s *Service) Level(d Document) []float64 { return level8(&d, s.heard(&d)) }

const (
	loudTarget = -14.0
	levelBars  = 8.0
)

func level8(d *Document, tr map[string]*arrange.Track) []float64 {
	score := ScoreOf(d)
	n := int(math.Ceil(score.Bars / levelBars))
	if n == 0 || len(tr) == 0 {
		return []float64{}
	}
	sec := make([]float64, n)
	for i := range sec {
		sum, bars := 0.0, 0.0
		for x := float64(i) * levelBars; x < math.Min(score.Bars, float64(i+1)*levelBars); x++ {
			bars++
			for _, b := range score.Blocks {
				mid := x + 0.5
				if b.Muted || mid < b.Bar || mid >= b.Bar+b.Bars {
					continue
				}
				db := b.GainDB + curveAt(b.Gain, mid-b.Bar, 0)
				sum += barPower(tr[b.Source], b.Offset+(x-b.Bar)*speedOf(b)) * math.Pow(10, db/10)
			}
		}
		sec[i] = 10 * math.Log10(sum/math.Max(1, bars)+1e-12)
	}
	loudest := slices.Max(sec)
	whole := clamp(loudTarget-loudest, -8, 15)
	out := make([]float64, n)
	for i, l := range sec {
		lift := 0.0
		if l > -60 {
			lift = clamp((loudTarget-5)-(l+whole), 0, 8)
		}
		out[i] = math.Round((whole+lift)*10) / 10
	}
	return out
}

// levelled writes Level's gains into the blocks, for an export.
func levelled(blocks []arrange.Block, db []float64) {
	if len(db) == 0 {
		return
	}
	at := func(bar float64) float64 { return db[max(0, min(len(db)-1, int(bar/levelBars+1e-9)))] }
	for i := range blocks {
		b := &blocks[i]
		var gain []arrange.CurvePoint
		for x := 0.0; x < b.Bars-1e-9; {
			next := math.Min(b.Bars, (math.Floor((b.Bar+x)/levelBars)+1)*levelBars-b.Bar)
			v := at(b.Bar + x)
			for _, p := range []float64{x, math.Max(x, next-1.0/16)} {
				gain = append(gain, arrange.CurvePoint{At: p, V: curveAt(b.Gain, p, 0) + v})
			}
			x = next
		}
		b.Gain = gain
	}
}
