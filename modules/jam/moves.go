package jam

// From the raw log to moves. One source of truth: the window asks Go.
//
// A move starts when a control changes and ends after 150 ms of stillness. Its
// path is simplified to a few points (never further than SimplifyError from
// what was played), and the raw path is kept: while the curve is still a
// faithful simplification of the raw one, the raw one is what plays.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"sort"
)

// StillMs ends a move.
const StillMs = 150.0

// SimplifyError is how far a simplified path may stray from the played one,
// in 0..1 of the control.
const SimplifyError = 0.005

// Control kinds.
const (
	KindKnob   = "knob"   // holds where you leave it
	KindSwitch = "switch" // held, then lets go: mute, solo, loop
	KindStep   = "step"   // changes and stays: play and stop, arming a device
	KindJump   = "jump"   // an instant: jumps and triggers
)

// Control says how one control of a session maps onto the mixer. The window's
// registry writes these; Go never guesses a range.
type Control struct {
	Target string `json:"target"` // the move's target: channel ID, "a", "b", "master"
	ID     string `json:"id"`     // "filter", "eq.low", "mute", "jump"
	// EngineTarget and Engine are what the mixer is told.
	EngineTarget string  `json:"engineTarget"`
	Engine       string  `json:"engine"` // "c1/filter.amount", "mute", "jump"
	Min          float64 `json:"min"`
	Max          float64 `json:"max"`
	Neutral      float64 `json:"neutral"`
	Initial      float64 `json:"initial"` // the value when the session began
	Kind         string  `json:"kind"`
	Hidden       bool    `json:"hidden"` // not shown on the map
}

func (c Control) norm(v float64) float64 {
	if c.Max <= c.Min {
		return 0
	}
	return math.Max(0, math.Min(1, (v-c.Min)/(c.Max-c.Min)))
}

func (c Control) real(n float64) float64 { return c.Min + math.Max(0, math.Min(1, n))*(c.Max-c.Min) }

// LogLine is one line of the raw log (live-audio's LoggedEvent).
type LogLine struct {
	Sec     float64 `json:"sec"`     // timeline
	Session float64 `json:"session"` // output time since the session began
	Frame   int     `json:"frame"`
	Target  string  `json:"target"`
	Control string  `json:"control"`
	Value   float64 `json:"value"`
	Glide   float64 `json:"glide"`
}

// readLog reads JSON lines, stopping quietly at a half-written last line.
func readLog(r io.Reader) []LogLine {
	out := []LogLine{}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<16), 1<<20)
	for sc.Scan() {
		var l LogLine
		if json.Unmarshal(sc.Bytes(), &l) != nil || l.Control == "" || l.Frame < 0 {
			continue
		}
		out = append(out, l)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Frame < out[j].Frame })
	return out
}

type controlKey struct{ target, control string }

func byEngine(controls []Control) map[controlKey]Control {
	m := make(map[controlKey]Control, len(controls))
	for _, c := range controls {
		m[controlKey{c.EngineTarget, c.Engine}] = c
	}
	return m
}

type openMove struct {
	c        Control
	start    float64
	last     float64 // time of the last change
	from     float64 // normalised value before the first change
	times    []float64
	values   []float64 // normalised
	released bool
}

// Gestures turns a log into moves, in the order they began. rate is the log's
// sample rate; lengthMs closes anything still held at the end.
func Gestures(log []LogLine, controls []Control, rate int, lengthMs float64) []Gesture {
	table := byEngine(controls)
	value := map[controlKey]float64{}
	anchor := map[controlKey]float64{} // the last touch that changed nothing
	open := map[controlKey]*openMove{}
	var done []*openMove
	var order []*openMove
	for _, l := range log {
		k := controlKey{l.Target, l.Control}
		c, ok := table[k]
		if !ok {
			// Something nobody registered (a trigger, say): an instant.
			c = Control{Target: l.Target, ID: l.Control, EngineTarget: l.Target, Engine: l.Control, Min: 0, Max: 1, Kind: KindJump}
			table[k] = c
		}
		at := float64(l.Frame) / float64(rate) * 1000
		prev, seen := value[k]
		if !seen {
			prev = c.Initial
		}
		v := c.norm(l.Value)
		changed := math.Abs(l.Value-prev) > 1e-9
		value[k] = l.Value
		if c.Kind == KindJump {
			from := v
			if c.ID == "jump" {
				from = c.norm(l.Sec)
			}
			m := &openMove{c: c, start: at, last: at, from: from, times: []float64{at}, values: []float64{v}}
			order = append(order, m)
			done = append(done, m)
			continue
		}
		cur := open[k]
		if cur != nil && c.Kind == KindKnob && at-cur.last > StillMs {
			delete(open, k)
			done = append(done, cur)
			cur = nil
		}
		if !changed {
			if cur != nil && at-cur.last <= StillMs {
				cur.times = append(cur.times, at)
				cur.values = append(cur.values, v)
			}
			anchor[k] = at
			continue
		}
		switch c.Kind {
		case KindStep:
			m := &openMove{c: c, start: at, last: at, from: c.norm(prev), times: []float64{at}, values: []float64{v}}
			order = append(order, m)
			done = append(done, m)
		case KindSwitch:
			if cur == nil {
				if math.Abs(l.Value-c.Neutral) < 1e-9 {
					// Letting go of something held since before the session.
					m := &openMove{c: c, start: at, last: at, from: c.norm(prev), times: []float64{at}, values: []float64{v}, released: true}
					order = append(order, m)
					done = append(done, m)
					continue
				}
				cur = &openMove{c: c, start: at, last: at, from: c.norm(c.Neutral), times: []float64{at}, values: []float64{v}}
				open[k] = cur
				order = append(order, cur)
				continue
			}
			cur.last = at
			if math.Abs(l.Value-c.Neutral) < 1e-9 {
				cur.released = true
				delete(open, k)
				done = append(done, cur)
				continue
			}
			cur.times = append(cur.times, at)
			cur.values = append(cur.values, v)
		default:
			if cur == nil {
				cur = &openMove{c: c, start: at, from: c.norm(prev)}
				if a, ok := anchor[k]; ok && at-a <= StillMs {
					// The move began with the touch.
					cur.start = a
					cur.times, cur.values = []float64{a}, []float64{cur.from}
				}
				open[k] = cur
				order = append(order, cur)
			}
			cur.last = at
			cur.times = append(cur.times, at)
			cur.values = append(cur.values, v)
		}
	}
	for _, m := range open {
		if m.c.Kind == KindSwitch && !m.released {
			m.last = math.Max(m.last, lengthMs)
		}
		done = append(done, m)
	}
	finished := map[*openMove]bool{}
	for _, m := range done {
		finished[m] = true
	}
	out := make([]Gesture, 0, len(order))
	for _, m := range order {
		if !finished[m] || len(m.values) == 0 {
			continue
		}
		dur := m.last - m.start
		raw := make([]Point, len(m.values))
		for i, v := range m.values {
			t := 0.0
			if dur > 0 {
				t = math.Max(0, math.Min(1, (m.times[i]-m.start)/dur))
			}
			raw[i] = Point{T: t, V: v}
		}
		to := m.values[len(m.values)-1]
		if m.c.Kind == KindSwitch {
			to = m.values[0]
		}
		out = append(out, Gesture{
			ID: fmt.Sprintf("m%d", len(out)+1), Control: m.c.ID, Target: m.c.Target, StartMs: m.start, DurationMs: dur,
			From: m.from, To: to, Curve: Simplify(raw, SimplifyError), Raw: raw,
		})
	}
	return out
}

// Simplify keeps the points a path needs to stay within eps of itself
// (Ramer-Douglas-Peucker on the value error). It returns a subset of raw.
func Simplify(raw []Point, eps float64) []Point {
	if len(raw) <= 2 {
		return append([]Point{}, raw...)
	}
	keep := make([]bool, len(raw))
	keep[0], keep[len(raw)-1] = true, true
	stack := [][2]int{{0, len(raw) - 1}}
	for len(stack) > 0 {
		s := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		a, b := raw[s[0]], raw[s[1]]
		worst, at := eps, -1
		for i := s[0] + 1; i < s[1]; i++ {
			if d := math.Abs(raw[i].V - lerpAt(a, b, raw[i].T)); d > worst {
				worst, at = d, i
			}
		}
		if at >= 0 {
			keep[at] = true
			stack = append(stack, [2]int{s[0], at}, [2]int{at, s[1]})
		}
	}
	out := []Point{}
	for i, k := range keep {
		if k {
			out = append(out, raw[i])
		}
	}
	return out
}

func lerpAt(a, b Point, t float64) float64 {
	if b.T <= a.T {
		return b.V
	}
	return a.V + (b.V-a.V)*math.Max(0, math.Min(1, (t-a.T)/(b.T-a.T)))
}

// faithful reports whether the curve is still a simplification of the raw path
// (the same rule as blocks/performance path.ts).
func faithful(curve, raw []Point) bool {
	if len(raw) == 0 || len(curve) == 0 || len(curve) > len(raw) {
		return false
	}
	j := 0
	for i, c := range curve {
		for j < len(raw) && (math.Abs(raw[j].T-c.T) > 1e-9 || math.Abs(raw[j].V-c.V) > 1e-9) {
			if i == 0 {
				return false
			}
			// Between two kept points the line must stay close.
			if math.Abs(raw[j].V-lerpAt(curve[i-1], c, raw[j].T)) > SimplifyError*1.2 {
				return false
			}
			j++
		}
		if j == len(raw) {
			return false
		}
		j++
	}
	return j == len(raw)
}
