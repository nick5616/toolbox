package jam

// From moves back to mixer events. A version renders through the same core as
// the live take: unedited moves give back exactly what was logged.

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"

	"toolbox/core/arrange"
)

const (
	defaultGlide = 0.010
	jumpGlide    = 0.005
	curveStepMs  = 10.0
)

type timed struct {
	ms       float64
	priority int // at one time: jumps, then values, then stop
	seq      int
	target   string // engine
	control  string
	value    float64
	glide    float64
}

// moveEvents writes one move's events.
func moveEvents(g Gesture, c Control, seq *int, out *[]timed) {
	add := func(ms, v, glide float64, priority int) {
		*seq++
		*out = append(*out, timed{ms: ms, priority: priority, seq: *seq, target: c.EngineTarget, control: c.Engine, value: v, glide: glide})
	}
	glide := defaultGlide
	priority := 1
	switch {
	case c.ID == "jump":
		glide, priority = jumpGlide, 0
	case c.ID == "play":
		priority = 2
	}
	path := g.Curve
	raw := faithful(g.Curve, g.Raw)
	if raw {
		path = g.Raw
	}
	if len(path) == 0 {
		add(g.StartMs, c.real(g.To), glide, priority)
		return
	}
	last := -1.0
	emit := func(t, v float64) {
		add(g.StartMs+t*g.DurationMs, c.real(v), glide, priority)
		last = v
	}
	switch {
	case raw || c.Kind != KindKnob:
		for _, p := range path {
			emit(p.T, p.V)
		}
	default:
		// An edited curve is followed in 10 ms steps.
		if path[0].T > 0 {
			emit(0, path[0].V)
		}
		for i, p := range path {
			if i > 0 {
				a := path[i-1]
				n := int(math.Ceil((p.T - a.T) * g.DurationMs / curveStepMs))
				for k := 1; k < n; k++ {
					t := a.T + (p.T-a.T)*float64(k)/float64(n)
					if v := lerpAt(a, p, t); math.Abs(v-last) > 1e-9 {
						emit(t, v)
					}
				}
			}
			emit(p.T, p.V)
		}
	}
	// A switch lets go at its end, unless the move was itself the letting go.
	if c.Kind == KindSwitch && math.Abs(c.real(g.To)-c.Neutral) > 1e-9 {
		add(g.StartMs+g.DurationMs, c.Neutral, glide, priority)
	}
}

// resolveLayers returns the moves that play: a higher layer replaces lower
// ones on the same control while it moves (punch-in). Turned-off moves are gone.
func resolveLayers(moves []Gesture) []Gesture {
	spans := map[controlKey][][2]float64{}
	layers := map[controlKey][]int{}
	for _, g := range moves {
		if g.Off || g.Layer == 0 {
			continue
		}
		k := controlKey{g.Target, g.Control}
		spans[k] = append(spans[k], [2]float64{g.StartMs, g.StartMs + g.DurationMs + StillMs})
		layers[k] = append(layers[k], g.Layer)
	}
	out := []Gesture{}
	for _, g := range moves {
		if g.Off {
			continue
		}
		k := controlKey{g.Target, g.Control}
		covered := false
		for i, s := range spans[k] {
			if layers[k][i] > g.Layer && g.StartMs < s[1] && g.StartMs+g.DurationMs >= s[0] {
				covered = true
				break
			}
		}
		if !covered {
			out = append(out, g)
		}
	}
	return out
}

// Cuts are merged, sorted and kept inside the session.
func mergeCuts(cuts []Cut, lengthMs float64) []Cut {
	list := []Cut{}
	for _, c := range cuts {
		a, b := math.Max(0, c.StartMs), math.Min(lengthMs, c.EndMs)
		if b-a > 1 {
			list = append(list, Cut{ID: c.ID, StartMs: a, EndMs: b})
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].StartMs < list[j].StartMs })
	out := []Cut{}
	for _, c := range list {
		if n := len(out); n > 0 && c.StartMs <= out[n-1].EndMs {
			out[n-1].EndMs = math.Max(out[n-1].EndMs, c.EndMs)
			continue
		}
		out = append(out, c)
	}
	return out
}

// movedUp is where a session time lands once the cuts are gone.
func movedUp(ms float64, cuts []Cut) float64 {
	gone := 0.0
	for _, c := range cuts {
		if ms >= c.EndMs {
			gone += c.EndMs - c.StartMs
		} else if ms > c.StartMs {
			return c.StartMs - gone
		}
	}
	return ms - gone
}

// VersionEvents is the event list of a version: the plan's opening state, then
// every playing move, with cut time taken out. It returns the new length in ms.
func VersionEvents(opening []arrange.SoundEvent, moves []Gesture, cuts []Cut, controls []Control, lengthMs float64) ([]arrange.SoundEvent, float64) {
	table := map[controlKey]Control{}
	for _, c := range controls {
		table[controlKey{c.Target, c.ID}] = c
	}
	var list []timed
	seq := 0
	for _, g := range resolveLayers(moves) {
		c, ok := table[controlKey{g.Target, g.Control}]
		if !ok {
			c = Control{Target: g.Target, ID: g.Control, EngineTarget: g.Target, Engine: g.Control, Max: 1, Kind: KindJump}
		}
		moveEvents(g, c, &seq, &list)
	}
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if math.Abs(a.ms-b.ms) > 1e-6 {
			return a.ms < b.ms
		}
		if a.priority != b.priority {
			return a.priority < b.priority
		}
		return a.seq < b.seq
	})
	cuts = mergeCuts(cuts, lengthMs)
	if len(cuts) > 0 {
		list = applyCuts(list, cuts, opening, controls)
		lengthMs = movedUp(lengthMs, cuts)
	}
	out := append([]arrange.SoundEvent{}, opening...)
	for _, e := range list {
		out = append(out, arrange.SoundEvent{Sec: math.Max(0, e.ms) / 1000, Target: e.target, Control: e.control, Value: e.value, Glide: e.glide})
	}
	return out, lengthMs
}

// deck is where one playhead is (master, side a, side b).
type deck struct {
	pos, tempo, loopStart, loopLen float64
}

type transport struct {
	// decks by stream; "" is the master's.
	decks   map[string]*deck
	playing bool
	master  float64 // master tempo ratio
}

func newTransport() *transport {
	t := &transport{playing: true, master: 1, decks: map[string]*deck{}}
	t.deck("")
	t.deck("a")
	t.deck("b")
	return t
}

// deck is a stream's playhead, made where the master is if it is new.
func (t *transport) deck(id string) *deck {
	d := t.decks[id]
	if d == nil {
		d = &deck{tempo: 1}
		if m := t.decks[""]; m != nil {
			d.pos, d.loopStart, d.loopLen = m.pos, m.loopStart, m.loopLen
		}
		t.decks[id] = d
	}
	return d
}

// ids are the decks in a fixed order.
func (t *transport) ids() []string {
	return slices.Sorted(maps.Keys(t.decks))
}

func (t *transport) advance(sec float64) {
	if !t.playing {
		return
	}
	for id, d := range t.decks {
		rate := t.master
		if id != "" {
			rate *= d.tempo
		}
		d.pos += sec * rate
		if d.loopLen > 0 && d.pos >= d.loopStart+d.loopLen {
			d.pos = d.loopStart + math.Mod(d.pos-d.loopStart, d.loopLen)
		}
	}
}

// decksOf are the playheads a control on target moves.
func (t *transport) decksOf(target string) []*deck {
	if isStream(target) {
		return []*deck{t.deck(target)}
	}
	out := []*deck{}
	for _, id := range t.ids() {
		out = append(out, t.decks[id])
	}
	return out
}

// isStream says whether a target names a stream: "a", "b" or "s<n>".
func isStream(target string) bool {
	if target == "a" || target == "b" {
		return true
	}
	n, ok := strings.CutPrefix(target, "s")
	if !ok || n == "" {
		return false
	}
	_, err := strconv.Atoi(n)
	return err == nil
}

// deckID is the stream a lane's "to" event names: 1 = "a", 2 = "b", n = "s<n>".
func deckID(n float64) string {
	switch v := int(math.Round(n)); v {
	case 1:
		return "a"
	case 2:
		return "b"
	default:
		return "s" + strconv.Itoa(v)
	}
}

func (t *transport) apply(target, control string, v float64) {
	switch control {
	case "play":
		t.playing = v >= 0.5
	case "tempo":
		if isStream(target) {
			t.deck(target).tempo = v
		} else {
			t.master = v
		}
	case "jump":
		for _, d := range t.decksOf(target) {
			d.pos = math.Max(0, v)
			if d.loopLen > 0 {
				d.loopStart = d.pos
			}
		}
	case "loop":
		for _, d := range t.decksOf(target) {
			if d.loopLen == 0 {
				d.loopStart = d.pos
			}
			d.loopLen = math.Max(0, v)
		}
	default:
		if isStream(target) {
			t.deck(target)
		}
	}
}

// applyCuts takes the cut stretches out. What the controls did inside a cut
// lands at its edge, and the song jumps to where it would have been.
func applyCuts(list []timed, cuts []Cut, opening []arrange.SoundEvent, controls []Control) []timed {
	tr := newTransport()
	for _, e := range opening {
		tr.apply(e.Target, e.Control, e.Value)
	}
	out := []timed{}
	clock := 0.0
	i := 0
	gone := 0.0
	seq := len(list) + 1
	step := func(ms float64) {
		tr.advance((ms - clock) / 1000)
		clock = ms
	}
	for _, c := range cuts {
		for ; i < len(list) && list[i].ms < c.StartMs; i++ {
			e := list[i]
			step(e.ms)
			tr.apply(e.target, e.control, e.value)
			e.ms -= gone
			out = append(out, e)
		}
		step(c.StartMs)
		type key struct{ target, control string }
		last := map[key]timed{}
		var order []key
		for ; i < len(list) && list[i].ms < c.EndMs; i++ {
			e := list[i]
			step(e.ms)
			tr.apply(e.target, e.control, e.value)
			if e.control == "jump" {
				continue // the landing jump below covers it
			}
			k := key{e.target, e.control}
			if _, ok := last[k]; !ok {
				order = append(order, k)
			}
			last[k] = e
		}
		step(c.EndMs)
		at := c.StartMs - gone
		for _, k := range order {
			e := last[k]
			e.ms = at
			out = append(out, e)
		}
		for _, id := range tr.ids() {
			seq++
			name := id
			if name == "" {
				name = "master"
			}
			out = append(out, timed{ms: at, seq: seq, target: name, control: "jump", value: tr.decks[id].pos, glide: jumpGlide})
		}
		gone += c.EndMs - c.StartMs
	}
	for ; i < len(list); i++ {
		e := list[i]
		e.ms -= gone
		out = append(out, e)
	}
	return out
}

// reach is the furthest any playhead gets while the version plays, in seconds
// of the song. A plan has to be at least that long: the mixer stops every
// source there, and jumps can carry the song far past the take's own length.
func reach(events []arrange.SoundEvent, lengthMs float64) float64 {
	tr := newTransport()
	at, far := 0.0, 0.0
	shift := 0.0 // the furthest ahead of its deck any moved stem reads
	note := func(sec float64) {
		tr.advance(math.Max(0, sec-at))
		at = math.Max(at, sec)
		for _, d := range tr.decks {
			far = math.Max(far, d.pos)
			if d.loopLen > 0 {
				far = math.Max(far, d.loopStart+d.loopLen)
			}
		}
	}
	for _, e := range events {
		// Look often enough that a stretch which ends in a jump back is seen.
		for at+0.1 < e.Sec {
			note(at + 0.1)
		}
		note(e.Sec)
		if e.Control == "shift" {
			shift = math.Max(shift, e.Value)
		}
		tr.apply(e.Target, e.Control, e.Value)
		note(e.Sec)
	}
	for at+0.1 < lengthMs/1000 {
		note(at + 0.1)
	}
	note(lengthMs / 1000)
	return far + shift
}

// TempoPoint is where the beat count stands from Ms on, at BPM (0 = stopped).
type TempoPoint struct {
	Ms   float64 `json:"ms"`
	Beat float64 `json:"beat"`
	BPM  float64 `json:"bpm"`
}

// TempoMap counts the performance's own beats: it runs while the sound plays,
// at whatever tempo the fader was at, and jumps don't reset it.
func TempoMap(events []arrange.SoundEvent, bpm float64) []TempoPoint {
	if bpm <= 0 {
		bpm = 120
	}
	out := []TempoPoint{{BPM: bpm}}
	ratio, playing := 1.0, true
	for _, e := range events {
		switch {
		case e.Control == "tempo" && e.Target == "master":
			ratio = e.Value
		case e.Control == "play":
			playing = e.Value >= 0.5
		default:
			continue
		}
		last := out[len(out)-1]
		ms := e.Sec * 1000
		p := TempoPoint{Ms: ms, Beat: last.Beat + (ms-last.Ms)/60000*last.BPM}
		if playing {
			p.BPM = bpm * ratio
		}
		if ms-last.Ms < 1 {
			p.Ms, p.Beat = last.Ms, last.Beat
			out[len(out)-1] = p
			continue
		}
		if p.BPM != last.BPM {
			out = append(out, p)
		}
	}
	return out
}

// Layer adds the moves of a pass as the version's next layer. A switch moves
// back to where the pass found it when the pass ends.
func Layer(v Version, log string, controls []Control, rate int, lengthMs float64) Version {
	layer := 0
	for _, g := range v.Moves {
		layer = max(layer, g.Layer)
	}
	layer++
	lines := readLog(strings.NewReader(log))
	end := 0.0
	for _, l := range lines {
		end = math.Max(end, float64(l.Frame)/float64(rate)*1000)
	}
	moves := Gestures(lines, controls, rate, math.Min(lengthMs, end))
	for i := range moves {
		moves[i].ID = fmt.Sprintf("L%d-%s", layer, moves[i].ID)
		moves[i].Layer = layer
	}
	out := v
	out.Moves = append(append([]Gesture{}, v.Moves...), moves...)
	sort.SliceStable(out.Moves, func(i, j int) bool { return out.Moves[i].StartMs < out.Moves[j].StartMs })
	return out
}
