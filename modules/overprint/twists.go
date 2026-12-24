package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Twists are things done to a print as it stands: they stack, each has an
// amount, and any can be taken off again because no block of the print is
// changed, only the score built from them.

// TwistKind is one twist on offer.
type TwistKind struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Line says what you will hear, in plain words.
	Line string `json:"line"`
	// Low and High name the two ends of its amount ("" = it is on or off).
	Low  string `json:"low"`
	High string `json:"high"`
	// Dials are its own settings, besides the bars it works between, which every
	// twist has.
	Dials []TwistDial `json:"dials"`
}

// TwistDial is one setting of a twist.
type TwistDial struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Unit string  `json:"unit"` // bars | beats | % | nth | times | sections | switch | speed
	Min  float64 `json:"min"`
	Max  float64 `json:"max"`
	Step float64 `json:"step"`
}

// The bars a twist works between.
const (
	dialFrom = "from"
	dialTo   = "to"
)

// Mark is a stretch of a lane where something laid over the blocks is heard.
type Mark struct {
	Source string  `json:"source"`
	Bar    float64 `json:"bar"`
	Bars   float64 `json:"bars"`
	Twist  string  `json:"twist"` // a TwistKind's ID, or "swing"
}

// The twists.
const (
	TwistBass     = "bass-takes-over"
	TwistWall     = "through-the-wall"
	TwistChop     = "chop-vocals"
	TwistEcho     = "echo-word"
	TwistCall     = "call-and-answer"
	TwistBuild    = "build-ups"
	TwistDrop     = "drop-everything"
	TwistHalf     = "half-time"
	TwistStuck    = "record-stuck"
	TwistPhone    = "telephone"
	TwistStrip    = "strip-back"
	TwistTapeStop = "tape-stop"
	TwistJoke     = "joke-beat"
)

// TwistKinds are the twists on offer.
var TwistKinds = []TwistKind{
	{TwistBass, "Bass takes over", "Every other section starts with only the bass and drums.", "Short", "Every section", []TwistDial{{"length", "Bass alone for", "bars", 1, 16, 1}, {"every", "How often", "nth", 1, 4, 1}}},
	{TwistWall, "Through the wall", "Muffled like next door, until the first chorus opens up.", "A little muffled", "Very muffled", []TwistDial{{"muffle", "How muffled", "%", 0, 100, 5}, {"open", "Opens up over", "bars", 0, 16, 1}}},
	{TwistChop, "Chop the vocals", "Bits of words stutter on the beat.", "Now and then", "All the time", []TwistDial{{"every", "A chop every", "bars", 0.5, 8, 0.5}, {"length", "Each lasts", "beats", 1, 8, 1}, {"speed", "How fast", "speed", 1, 5, 1}}},
	{TwistEcho, "Echo the last word", "The end of a sung line rings away in echoes.", "Faint", "Long", []TwistDial{{"wet", "How loud", "%", 5, 100, 5}, {"every", "Which lines", "nth", 1, 6, 1}}},
	{TwistCall, "Call and answer", "The voice sings, then the music answers on its own.", "Two bars each", "One bar each", []TwistDial{{"turn", "Each turn", "bars", 0.5, 8, 0.5}, {"first", "Music goes first", "switch", 0, 1, 1}}},
	{TwistBuild, "Big build-ups", "The sound thins and the drums roll into each chorus.", "Two bars", "Four bars", []TwistDial{{"length", "How long", "bars", 1, 16, 1}, {"thin", "How thin it gets", "%", 0, 100, 5}, {"roll", "Drum roll", "beats", 0, 16, 1}}},
	{TwistDrop, "Drop everything", "A moment of silence just before each chorus.", "One beat", "Two beats", []TwistDial{{"length", "Silence", "beats", 1, 8, 1}, {"voice", "Keep the voice", "switch", 0, 1, 1}}},
	{TwistHalf, "Half-time break", "The drums drop to half speed for a stretch.", "Once", "Twice", []TwistDial{{"times", "How many times", "times", 1, 6, 1}}},
	{TwistStuck, "Record gets stuck", "The end of a section catches and repeats.", "Now and then", "Often", []TwistDial{{"length", "Stuck for", "beats", 1, 16, 1}, {"piece", "Piece that repeats", "speed", 1, 5, 1}, {"every", "Which sections", "nth", 1, 4, 1}}},
	{TwistPhone, "Telephone voice", "The voice comes down a phone line.", "In the verses", "All the way through", []TwistDial{{"thin", "How thin", "%", 0, 100, 5}, {"gain", "How loud", "%", 0, 100, 5}, {"chorus", "Choruses too", "switch", 0, 1, 1}}},
	{TwistStrip, "Strip it back", "Loses a layer each time round, and all of it returns for the end.", "One layer", "Down to the voice", []TwistDial{{"most", "Layers it loses", "times", 1, 3, 1}, {"back", "Whole again for the last", "sections", 1, 6, 1}}},
	{TwistTapeStop, "Tape stop endings", "The music slows to a stop before each chorus and at the end.", "Quick", "Slow", []TwistDial{{"length", "How slow", "beats", 1, 16, 1}, {"chorus", "Before each chorus", "switch", 0, 1, 1}, {"end", "At the end", "switch", 0, 1, 1}}},
	{TwistJoke, "Joke beat", "Swears and shouts land on the beat, and a line can end right on one.", "A wink", "No shame", []TwistDial{
		{"swears", "Swearing", "%", 0, 100, 5}, {"shouts", "Shouting", "%", 0, 100, 5}, {"every", "One every", "bars", 0.5, 16, 0.5}, {"beat", "Lands on", "beat", 1, 4.5, 0.5},
		{"says", "S-s-stutters", "times", 1, 8, 1}, {"stop", "Everything stops for", "beats", 0, 8, 1}, {"cut", "The line ends right there", "switch", 0, 1, 1},
		{"roll", "Ba-dum-tss from the drums", "switch", 0, 1, 1}, {"silly", "Silly voices", "switch", 0, 1, 1}, {"clean", "Radio edit: swears backwards", "switch", 0, 1, 1}}},
}

// surprises are the twists that may turn up without being asked for: all but
// the jokes.
var surprises = TwistKinds[:len(TwistKinds)-1]

func twistByID(id string) (TwistKind, bool) {
	i := slices.IndexFunc(TwistKinds, func(k TwistKind) bool { return k.ID == id })
	if i < 0 {
		return TwistKind{}, false
	}
	return TwistKinds[i], true
}

// fromAngle is what the angles of old documents, pipelines and workflows mean
// now.
var fromAngle = map[string][]string{
	"basslines-side":     {TwistBass},
	"between-the-words":  {TwistEcho, TwistChop},
	"twenty-years-later": {TwistStrip, TwistTapeStop},
	"never-gets-there":   {TwistBuild, TwistDrop},
	"one-word":           {TwistChop, TwistStuck},
	"the-other-person":   {TwistCall},
	"next-door":          {TwistWall},
	"speedrun":           {TwistBuild},
	"voicemail":          {TwistPhone, TwistEcho},
	"last-one-standing":  {TwistStrip},
	"stuck-record":       {TwistStuck},
	"walking-backwards":  {TwistTapeStop},
	"thrown":             {TwistEcho, TwistStrip},
	"lighthouse":         {TwistCall, TwistDrop},
}

// twistsFor are the twists an angle option stands for: an old angle, a twist's
// own ID, or nothing.
func twistsFor(angle string, seed int64) []Twist {
	ids := fromAngle[angle]
	if _, ok := twistByID(angle); ok {
		ids = []string{angle}
	}
	out := []Twist{}
	for _, id := range ids {
		out = append(out, Twist{ID: id, Amount: 0.5, Seed: seed})
	}
	return out
}

// twister does one twist to a built score.
type twister struct {
	id     string
	amount float64
	rng    *rand.Rand
	b      *Built
	src    map[string]arrange.Source
	secs   []arrange.Section
	marks  []Mark
	set    map[string]float64
	// at is where each dial stands, moved by hand or not.
	at       map[string]float64
	from, to float64
}

// dial is a setting: what a hand put it at, else what the amount means by it.
func (x *twister) dial(id string, def float64) float64 {
	v, ok := x.set[id]
	if !ok || math.IsNaN(v) || math.IsInf(v, 0) {
		v = def
	} else if k, found := twistByID(x.id); found {
		for _, d := range k.Dials {
			if d.ID == id {
				v = math.Max(d.Min, math.Min(d.Max, v))
			}
		}
	}
	x.at[id] = v
	return v
}

// between sets the bars the twist works between; hands move either end.
func (x *twister) between(from, to float64) {
	x.from = math.Max(0, x.dial(dialFrom, from))
	x.to = math.Max(x.from, x.dial(dialTo, to))
}

// within says whether something at a bar belongs to this twist's stretch.
func (x *twister) within(bar float64) bool { return bar > x.from-1e-6 && bar < x.to+1e-6 }

// twist lays a print's twists over its built score and says where.
func twist(doc Document, p Print, b *Built) []Mark {
	marks := []Mark{}
	b.TwistAt = map[string]map[string]float64{}
	src := map[string]arrange.Source{}
	for _, s := range b.Score.Sources {
		src[s.ID] = s
	}
	secs := (&desk{p: p}).sections()
	for _, t := range p.Twists {
		if _, ok := twistByID(t.ID); !ok || t.Off || len(secs) == 0 {
			continue
		}
		x := &twister{id: t.ID, amount: math.Max(0, math.Min(1, t.Amount)), rng: rand.New(rand.NewPCG(uint64(t.Seed), 0x7157)), b: b, src: src, secs: secs, set: t.Set, at: map[string]float64{}}
		spared := x.spare()
		x.between(0, secs[len(secs)-1].Bar+secs[len(secs)-1].Bars)
		x.run()
		b.TwistAt[t.ID] = x.at
		b.Score.Blocks = append(b.Score.Blocks, spared...)
		marks = append(marks, x.marks...)
	}
	for _, s := range b.Score.Sources {
		if late, _ := swingOn(p, s.ID, s.Role); late > 0 {
			for _, x := range b.Score.Blocks {
				if x.Source == s.ID && !x.Muted {
					marks = append(marks, Mark{Source: s.ID, Bar: x.Bar, Bars: x.Bars, Twist: "swing"})
				}
			}
		}
	}
	return marks
}

// spare takes the blocks she took this twist off out of its reach. They are put
// back as they were once it is done.
func (x *twister) spare() (out []arrange.Block) {
	x.b.Score.Blocks = slices.DeleteFunc(x.b.Score.Blocks, func(b arrange.Block) bool {
		if slices.Contains(b.Without, "*") || slices.Contains(b.Without, x.id) {
			out = append(out, b)
			return true
		}
		return false
	})
	return out
}

func (x *twister) mark(source string, from, to float64) {
	x.marks = append(x.marks, Mark{Source: source, Bar: from, Bars: to - from, Twist: x.id})
}

func (x *twister) part(i int) string { return partOfRole(x.src[x.b.Score.Blocks[i].Source].Role) }

// over calls do for every block that is heard somewhere in [from, to).
func (x *twister) over(from, to float64, do func(i int, a, z float64)) {
	from, to = math.Max(from, x.from), math.Min(to, x.to)
	for i := range x.b.Score.Blocks {
		b := x.b.Score.Blocks[i]
		a, z := math.Max(from, b.Bar), math.Min(to, b.Bar+b.Bars)
		if !b.Muted && z-a > 0.02 {
			do(i, a, z)
		}
	}
}

// move lays a move over [from, to) of the print on one block.
func (x *twister) move(i int, kind arrange.MoveKind, from, to float64, params map[string]float64) {
	b := &x.b.Score.Blocks[i]
	if params == nil {
		params = map[string]float64{}
	}
	id := fmt.Sprintf("tw-%s-%d", x.id, len(x.marks))
	b.Moves = append(slices.Clone(b.Moves), arrange.Move{ID: id, Kind: kind, At: from - b.Bar, Bars: to - from, Amount: 1, Params: params, Seed: int64(len(x.marks))})
	// a gap or a cut word a twist makes is meant
	b.OnPurpose = append(slices.Clone(b.OnPurpose), arrange.PromiseClean, arrange.PromiseWords)
	x.mark(b.Source, from, to)
}

// choruses are where the print lifts: its chorus sections, or every other one.
func (x *twister) choruses() (out []arrange.Section) {
	for _, s := range x.secs {
		if s.Color == "pink" {
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		for i, s := range x.secs {
			if i%2 == 1 {
				out = append(out, s)
			}
		}
	}
	return out
}

// lifts are the choruses something can lead into: not the opening, and not one
// that follows another straight on.
func (x *twister) lifts() (out []float64) {
	end := -1.0
	for _, s := range x.choruses() {
		if s.Bar >= 4 && math.Abs(s.Bar-end) > 0.1 {
			out = append(out, s.Bar)
		}
		end = s.Bar + s.Bars
	}
	if len(out) == 0 && len(x.secs) > 1 {
		out = []float64{x.secs[len(x.secs)/2].Bar}
	}
	return out
}

func (x *twister) plays(part string, from, to float64) bool {
	var s spans
	x.over(from, to, func(i int, a, z float64) {
		if x.part(i) == part {
			s = s.add(a, z)
		}
	})
	return s.total() >= 0.5*(to-from)
}

// lines are the sung lines of a voice block, in print bars.
func (x *twister) lines(i int) (out [][2]float64) {
	b := x.b.Score.Blocks[i]
	src := x.src[b.Source]
	t := x.b.Tracks[b.Source]
	if t == nil || src.Grid.BPM <= 0 || b.Loop {
		return nil
	}
	speed := b.Speed
	if speed <= 0 {
		speed = 1
	}
	for _, p := range t.Phrases {
		a := b.Bar + (tracks.MsBar(src.Grid, p.StartMs)-b.Offset)/speed
		z := b.Bar + (tracks.MsBar(src.Grid, p.EndMs)-b.Offset)/speed
		if z > b.Bar && a < b.Bar+b.Bars {
			out = append(out, [2]float64{math.Max(a, b.Bar), math.Min(z, b.Bar+b.Bars)})
		}
	}
	// without phrases the whole block counts
	if len(t.Phrases) == 0 {
		out = [][2]float64{{b.Bar, b.Bar + b.Bars}}
	}
	return out
}

// split cuts the blocks of a part at a bar, so a stretch can be changed alone.
func (x *twister) split(at float64, match func(int) bool) {
	n := len(x.b.Score.Blocks)
	for i := range n {
		b := x.b.Score.Blocks[i]
		if !match(i) || b.Loop || b.Bar > at-0.05 || b.Bar+b.Bars < at+0.05 {
			continue
		}
		speed := b.Speed
		if speed <= 0 {
			speed = 1
		}
		l, r := b, b
		l.Bars, l.FadeOut, l.Moves = at-b.Bar, 0, clipMoves(b.Moves, 0, at-b.Bar)
		r.ID, r.Bar, r.Bars, r.FadeIn = b.ID+"~r"+fmt.Sprint(int(at*4)), at, b.Bar+b.Bars-at, 0
		r.Offset, r.Moves = b.Offset+(at-b.Bar)*speed, clipMoves(b.Moves, at-b.Bar, r.Bars)
		x.b.Score.Blocks[i] = l
		x.b.Score.Blocks = append(x.b.Score.Blocks, r)
	}
}

// onOff reads a switch.
func onOff(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

func pick(b bool, yes, no float64) float64 {
	if b {
		return yes
	}
	return no
}

// pieces is how many pieces a bar is cut in at each notch of a "speed" dial.
func pieces(notch float64) float64 { return math.Pow(2, math.Round(notch)) }

func (x *twister) run() {
	drop := arrange.MoveDropOut
	switch x.id {
	case TwistBass:
		_, asked := x.set["length"]
		n := x.dial("length", pick(x.amount >= 0.4, 8, 4))
		every := int(x.dial("every", pick(x.amount < 0.7, 2, 1)))
		for i, s := range x.secs {
			if (i+1)%every != 0 {
				continue
			}
			to := s.Bar + math.Min(n, s.Bars)
			if !asked {
				to = s.Bar + math.Min(n, s.Bars/2)
			}
			if !x.plays("bass", s.Bar, to) {
				continue
			}
			x.over(s.Bar, to, func(i int, a, z float64) {
				if p := x.part(i); p != "bass" && p != "drums" {
					x.move(i, drop, a, z, nil)
				}
			})
		}
	case TwistWall:
		x.between(0, x.wallEnd())
		at := 0.34 - 0.18*x.dial("muffle", 100*x.amount)/100
		opens := math.Min(x.dial("open", 0), x.to-x.from)
		shut := x.to - opens
		x.over(x.from, shut, func(i int, a, z float64) {
			x.move(i, arrange.MoveFilterBuild, a, z, map[string]float64{"from": at, "to": at})
		})
		if opens <= 0 {
			break
		}
		up := func(bar float64) float64 { return at + (0.5-at)*(bar-shut)/opens }
		x.over(shut, x.to, func(i int, a, z float64) {
			x.move(i, arrange.MoveFilterBuild, a, z, map[string]float64{"from": up(a), "to": up(z)})
		})
	case TwistChop:
		every := x.dial("every", []float64{4, 2, 1}[min(2, int(x.amount*3))])
		long := math.Min(every, x.dial("length", 2)/4)
		div := pieces(x.dial("speed", pick(x.amount > 0.8, 4, 3)))
		x.over(0, 1e6, func(i int, a, z float64) {
			if x.part(i) != "voice" {
				return
			}
			lines := x.lines(i)
			for w := math.Floor(a/every) * every; w < z; w += every {
				// the last beat of the window that has a word under it
				for q := w + every - long; q >= w; q -= 0.25 {
					if q >= a && q+long <= z && slices.ContainsFunc(lines, func(l [2]float64) bool { return l[0] <= q+0.02 && l[1] >= q+0.2 }) {
						x.move(i, arrange.MoveStutter, q, q+long, map[string]float64{"div": div})
						break
					}
				}
			}
		})
	case TwistEcho:
		wet := x.dial("wet", 35+65*x.amount) / 100
		every := int(x.dial("every", pick(x.amount < 0.34, 2, 1)))
		n := 0
		x.over(0, 1e6, func(i int, a, z float64) {
			if x.part(i) != "voice" {
				return
			}
			for _, l := range x.lines(i) {
				if l[1]-l[0] < 0.4 || l[1] <= a+0.02 || l[1] > z+0.02 {
					continue
				}
				if n++; (n-1)%every != 0 {
					continue
				}
				x.move(i, arrange.MoveEchoOut, math.Max(a, l[1]-0.25), l[1], nil)
				b := &x.b.Score.Blocks[i]
				b.Moves[len(b.Moves)-1].Amount = wet
			}
		})
	case TwistCall:
		unit := x.dial("turn", pick(x.amount > 0.5, 1, 2))
		first := x.dial("first", 0) >= 0.5
		for _, s := range x.secs {
			if !x.plays("voice", s.Bar, s.Bar+s.Bars) || !x.plays("music", s.Bar, s.Bar+s.Bars) {
				continue
			}
			for k, at := 0, s.Bar; at < s.Bar+s.Bars-math.Min(0.5, unit/2); k, at = k+1, at+unit {
				quiet := "music" // the call
				if (k%2 == 1) != first {
					quiet = "voice" // the answer
				}
				x.over(at, math.Min(at+unit, s.Bar+s.Bars), func(i int, a, z float64) {
					if x.part(i) == quiet {
						x.move(i, drop, a, z, nil)
					}
				})
			}
		}
	case TwistBuild:
		n := x.dial("length", pick(x.amount >= 0.5, 4, 2))
		thin := x.dial("thin", 100*x.amount) / 100
		roll := math.Min(n, x.dial("roll", 4)/4)
		for _, c := range x.lifts() {
			if !x.within(c) {
				continue
			}
			x.over(c-n, c, func(i int, a, z float64) {
				if x.part(i) != "drums" {
					rise := func(bar float64) float64 { return 0.5 + (0.22+0.14*thin)*(bar-(c-n))/n }
					x.move(i, arrange.MoveFilterBuild, a, z, map[string]float64{"from": rise(a), "to": rise(z)})
					return
				}
				for _, r := range [][3]float64{{c - roll, c - roll/2, 8}, {c - roll/2, c, 16}} {
					if f, t := math.Max(a, r[0]), math.Min(z, r[1]); t-f > 0.05 {
						x.move(i, arrange.MoveStutter, f, t, map[string]float64{"div": r[2]})
					}
				}
			})
		}
	case TwistDrop:
		n := x.dial("length", pick(x.amount > 0.5, 2, 1)) / 4
		keep := x.dial("voice", 1) >= 0.5
		for _, c := range x.lifts() {
			if !x.within(c) {
				continue
			}
			x.over(c-n, c, func(i int, a, z float64) {
				// the words leading into the chorus stay
				if keep && x.part(i) == "voice" && x.b.Score.Blocks[i].Bar > c-1.3 {
					return
				}
				x.move(i, drop, a, z, nil)
			})
		}
	case TwistHalf:
		var at []arrange.Section
		fits := func(s arrange.Section) bool {
			return s.Bar > x.from-0.1 && s.Bar < x.to-0.5 && !slices.Contains(at, s) && x.plays("drums", s.Bar, math.Min(x.to, s.Bar+s.Bars))
		}
		for _, s := range x.secs {
			if s.Color == "violet" && s.Bars >= 4 && fits(s) {
				at = append(at, s)
			}
		}
		for _, f := range []float64{0.55, 0.3, 0.75, 0.1} {
			if s := x.secs[int(f*float64(len(x.secs)))]; fits(s) {
				at = append(at, s)
			}
		}
		want := int(x.dial("times", pick(x.amount > 0.6, 2, 1)))
		// a stretch set by hand is looked through for as many as were asked for
		for _, s := range x.secs {
			if len(at) < want && len(x.set) > 0 && fits(s) {
				at = append(at, s)
			}
		}
		low := func(i int) bool { return x.part(i) == "drums" }
		for _, s := range at[:min(want, len(at))] {
			end := math.Min(x.to, s.Bar+s.Bars)
			x.split(s.Bar, low)
			x.split(end, low)
			x.over(s.Bar, end, func(i int, a, z float64) {
				b := &x.b.Score.Blocks[i]
				if low(i) && b.Bar >= s.Bar-0.05 && b.Bar+b.Bars <= end+0.05 {
					b.Speed = 0.5
					x.mark(b.Source, b.Bar, b.Bar+b.Bars)
				}
			})
		}
	case TwistStuck:
		n := x.dial("length", pick(x.amount > 0.5, 8, 4)) / 4
		div := pieces(x.dial("piece", pick(x.amount > 0.5, 1, 2)))
		every := int(x.dial("every", pick(x.amount < 0.7, 2, 1)))
		for i, s := range x.secs {
			if i == len(x.secs)-1 || (i+1)%every != 0 || !x.within(s.Bar+s.Bars) {
				continue
			}
			end := s.Bar + s.Bars
			x.over(end-n, end, func(i int, a, z float64) {
				if a <= end-n+0.05 {
					x.move(i, arrange.MoveStutter, a, z, map[string]float64{"div": div})
				}
			})
		}
	case TwistPhone:
		at := 0.7 + 0.12*x.dial("thin", 100*x.amount)/100
		gain := (x.dial("gain", 67) - 50) / 8.5 // half way is as loud as it was
		choruses := x.dial("chorus", onOff(x.amount >= 0.34)) >= 0.5
		x.over(0, 1e6, func(i int, a, z float64) {
			if x.part(i) != "voice" || !choruses && (&desk{p: Print{Sections: x.secs}}).sectionAt(a+0.5).Color == "pink" {
				return
			}
			x.move(i, arrange.MoveFilterBuild, a, z, map[string]float64{"from": at, "to": at})
			b := &x.b.Score.Blocks[i]
			b.GainDB += gain
			b.Effects = append(slices.Clone(b.Effects), arrange.EffectUse{
				ID: "tw-phone", Effect: "eq3", At: a - b.Bar, Bars: z - a,
				Params: map[string]float64{"low": 0.2, "mid": 0.93, "high": 0.3}, Curves: map[string][]arrange.CurvePoint{},
			})
		})
	case TwistStrip:
		most := int(x.dial("most", float64(1+min(2, int(x.amount*3)))))
		var body []arrange.Section
		for k := 1; k < len(x.secs)-int(x.dial("back", 1)); k++ {
			if s := x.secs[k]; s.Bar > x.from-0.1 && s.Bar < x.to-0.5 {
				body = append(body, s)
			}
		}
		order := []string{"music", "drums", "bass"}
		for k, s := range body {
			lose := order[:min(most, 1+k*3/len(body))]
			// something must be left
			left := false
			x.over(s.Bar, s.Bar+s.Bars, func(i int, _, _ float64) { left = left || !slices.Contains(lose, x.part(i)) })
			if !left {
				continue
			}
			x.over(s.Bar, s.Bar+s.Bars, func(i int, a, z float64) {
				if slices.Contains(lose, x.part(i)) {
					x.move(i, drop, a, z, nil)
				}
			})
		}
	case TwistJoke:
		x.joke()
	case TwistTapeStop:
		n := x.dial("length", 1+3*x.amount) / 4
		var at []float64
		if x.dial("chorus", 1) >= 0.5 {
			at = x.lifts()
		}
		if x.dial("end", 1) >= 0.5 {
			last := x.secs[len(x.secs)-1]
			at = append(at, math.Min(x.to, last.Bar+last.Bars))
		}
		for _, c := range at {
			if !x.within(c) {
				continue
			}
			x.over(c-n, c, func(i int, a, z float64) {
				if x.part(i) != "voice" || x.b.Score.Blocks[i].Bar <= c-1.3 {
					x.move(i, arrange.MoveTapeStop, a, z, nil)
				}
			})
		}
	}
}

// wallMost is as long as a print stays behind the wall by itself.
const wallMost = 16.0

// wallEnd is where the wall comes down: the first chorus, or before it when
// that is a long way off.
func (x *twister) wallEnd() float64 {
	to := x.secs[len(x.secs)/2].Bar
	for _, s := range x.choruses() {
		if s.Bar >= 8 {
			to = s.Bar
			break
		}
	}
	if to <= wallMost {
		return to
	}
	best := wallMost
	for _, s := range x.secs {
		if s.Bar >= 8 && s.Bar <= wallMost {
			best = s.Bar
		}
	}
	return best
}
