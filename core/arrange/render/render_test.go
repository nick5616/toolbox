package render

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
)

// score is a 120 BPM piece (2 s bars) with a 4-bar drum loop, bass, pad and voice.
func score(blocks ...arrange.Block) arrange.Score {
	src := func(id string, role arrange.Role) arrange.Source {
		return arrange.Source{ID: id, Path: "/s/" + id + ".wav", Name: id, Role: role, Bars: 4, Key: "D minor", Grid: arrange.Grid{BPM: 120, Steady: true}}
	}
	return arrange.Score{
		TempoBPM: 120, Bars: 16, Key: "D minor", Seed: 7,
		Sources: []arrange.Source{src("drums", arrange.RoleDrums), src("bass", arrange.RoleBass), src("pad", arrange.RoleTexture), src("voice", arrange.RoleLeadVocal)},
		Blocks:  blocks,
	}
}

func block(id, source string, bar, bars float64) arrange.Block {
	return arrange.Block{ID: id, Source: source, Bar: bar, Bars: bars, Loop: true}
}

func set(path string) *bloom.Set {
	s := &bloom.Set{Stages: map[arrange.Stage][]bloom.Take{}}
	for _, st := range arrange.Stages {
		if st == arrange.StageBloom {
			continue
		}
		for _, v := range []string{"0", "1", "2"} {
			t := bloom.Take{File: path + "." + string(st) + v, Corr: 0.8}
			if st == arrange.StageSeed {
				t.Tail, t.TailSec = t.File+".tail", 1.5
			}
			s.Stages[st] = append(s.Stages[st], t)
		}
	}
	return s
}

func plan(t *testing.T, in Input) Result {
	t.Helper()
	r, err := Build(in)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func paths(r Result) map[string]string {
	m := map[string]string{}
	for _, b := range r.Plan.Buffers {
		m[b.ID] = b.Path
	}
	return m
}

// gainAt sums what a lane reads from buffers matching want at time sec.
func gainAt(r Result, lane int, sec float64, want string) float64 {
	p := paths(r)
	total := 0.0
	for _, c := range r.Plan.Lanes[lane].Clips {
		x := sec - c.AtSec
		if x < 0 || x >= c.Sec || !strings.Contains(p[c.Buffer], want) || strings.HasSuffix(p[c.Buffer], ".tail") {
			continue
		}
		g := 1.0
		if len(c.Env) > 0 {
			g = c.Env[0].V
			for i := 1; i < len(c.Env); i++ {
				a, z := c.Env[i-1], c.Env[i]
				if x >= a.Sec && z.Sec > a.Sec {
					g = a.V + (z.V-a.V)*math.Min(1, (x-a.Sec)/(z.Sec-a.Sec))
				}
			}
		}
		if x < c.FadeIn {
			g *= math.Sin(x / c.FadeIn * math.Pi / 2)
		}
		if rem := c.Sec - x; rem < c.FadeOut {
			g *= math.Sin(rem / c.FadeOut * math.Pi / 2)
		}
		total += g
	}
	return total
}

func TestAPlainLoopIsOneLoopingClip(t *testing.T) {
	r := plan(t, Input{Score: score(block("a", "drums", 2, 14))})
	if r.Plan.Seconds != 32 || len(r.Plan.Lanes) != 1 {
		t.Fatalf("seconds %v lanes %d", r.Plan.Seconds, len(r.Plan.Lanes))
	}
	c := r.Plan.Lanes[0].Clips
	if len(c) != 1 || c[0].AtSec != 4 || c[0].Sec != 28 || c[0].LoopSec != 8 || c[0].Rate != 1 || c[0].InSec != 0 || c[0].Env != nil {
		t.Fatalf("%+v", c)
	}
	if l := r.Lanes[0]; l.Part != "drums" || l.Source != "drums" || l.ID != "drums/drums" {
		t.Fatalf("%+v", l)
	}
}

func TestOffsetLoopBarsSpeedReverseAndGain(t *testing.T) {
	b := block("a", "pad", 0, 4)
	b.Offset, b.LoopBars, b.Speed, b.GainDB = 1, 1, 0.5, -6
	r := plan(t, Input{Score: score(b)})
	c := r.Plan.Lanes[0].Clips
	// Half speed: one bar of material lasts two.
	if len(c) != 1 || c[0].InSec != 2 || c[0].LoopSec != 2 || c[0].Rate != 0.5 || c[0].Sec != 8 {
		t.Fatalf("%+v", c)
	}
	if g := c[0].Env[0].V; math.Abs(g-0.501) > 0.01 {
		t.Fatalf("gain %v", g)
	}
	b.Speed, b.Reverse = 1, true
	c = plan(t, Input{Score: score(b)}).Plan.Lanes[0].Clips
	for _, v := range c {
		if !v.Reverse || v.InSec != 2 || v.LoopSec != 0 {
			t.Fatalf("%+v", v)
		}
	}
	if len(c) != 4 {
		t.Fatalf("reverse passes: %d", len(c))
	}
}

func TestGainCurveAndLongFades(t *testing.T) {
	b := block("a", "pad", 0, 4)
	b.Gain = []arrange.CurvePoint{{At: 0, V: 0}, {At: 4, V: -20}}
	b.FadeIn = 1
	r := plan(t, Input{Score: score(b)})
	if g := gainAt(r, 0, 1, "pad"); math.Abs(g-math.Sin(math.Pi/4)*math.Pow(10, -2.5/20)) > 0.03 {
		t.Fatalf("at 1 s: %v", g)
	}
	if g := gainAt(r, 0, 4, "pad"); math.Abs(g-math.Pow(10, -10.0/20)) > 0.01 {
		t.Fatalf("at 4 s: %v", g)
	}
}

func TestOneShotsRingWhole(t *testing.T) {
	s := score()
	s.Sources = append(s.Sources, arrange.Source{ID: "hit", Path: "/s/hit.wav", Name: "hit", Role: arrange.RoleOneShot})
	s.Blocks = []arrange.Block{{ID: "h", Source: "hit", Bar: 15.75, Bars: 0.25}}
	r := plan(t, Input{Score: s, Audio: func(id string, _ float64) (Audio, bool) { return Audio{Path: "/s/hit.wav", Sec: 3}, true }})
	c := r.Plan.Lanes[0].Clips[0]
	if c.Sec != 3 || r.Plan.Seconds != 34.5 {
		t.Fatalf("clip %v plan %v: the tail was cut", c.Sec, r.Plan.Seconds)
	}
}

func TestBloomCurveCrossfadesStagesAndVariesPasses(t *testing.T) {
	b := block("a", "pad", 0, 16)
	b.Bloom = []arrange.CurvePoint{{At: 0, V: 0}, {At: 8, V: 0}, {At: 12, V: 3}, {At: 16, V: 4}}
	r := plan(t, Input{Score: score(b), Stages: set})
	if len(r.Missing) != 0 {
		t.Fatal(r.Missing)
	}
	// Seed alone at the start, only the original at bar 12, overgrown at the end.
	if g := gainAt(r, 0, 1, ".seed"); math.Abs(g-1) > 0.01 {
		t.Fatalf("seed %v", g)
	}
	if g := gainAt(r, 0, 1, ".sprout"); g != 0 {
		t.Fatalf("sprout sounds early: %v", g)
	}
	if g := gainAt(r, 0, 24.001, "/s/pad.wav"); math.Abs(g-1) > 0.02 {
		t.Fatalf("original at bar 12: %v", g)
	}
	if g := gainAt(r, 0, 31.9, ".overgrown"); g < 0.9 {
		t.Fatalf("overgrown at the end: %v", g)
	}
	// Between two stages the sum keeps its level for the takes' likeness.
	mid := 8*2 + (4.0*2)*(0.5/3) // dial 0.5
	a, z := gainAt(r, 0, mid, ".seed"), gainAt(r, 0, mid, ".sprout")
	if p := a*a + z*z + 2*a*z*0.64; math.Abs(p-1) > 0.02 {
		t.Fatalf("level at dial 0.5: %v %v → %v", a, z, p)
	}
	// The two seed passes use different takes, and each rings out after itself.
	p := paths(r)
	var seeds, tails []string
	for _, c := range r.Plan.Lanes[0].Clips {
		switch {
		case strings.Contains(p[c.Buffer], ".tail"):
			tails = append(tails, p[c.Buffer])
			if math.Mod(c.AtSec, 8) != 0 {
				t.Fatalf("tail at %v", c.AtSec)
			}
		case strings.Contains(p[c.Buffer], ".seed"):
			seeds = append(seeds, p[c.Buffer])
		}
	}
	if len(seeds) < 2 || seeds[0] == seeds[1] || len(tails) < 2 {
		t.Fatalf("seeds %v tails %v", seeds, tails)
	}
}

func TestOffDialStageAndMissingStages(t *testing.T) {
	b := block("a", "pad", 0, 4)
	b.Stage = arrange.StageRoots
	r := plan(t, Input{Score: score(b), Stages: set})
	if p := paths(r)[r.Plan.Lanes[0].Clips[0].Buffer]; !strings.Contains(p, ".roots") {
		t.Fatal(p)
	}
	r = plan(t, Input{Score: score(b)})
	if len(r.Notes) != 1 || len(r.Missing) != 1 || paths(r)[r.Plan.Lanes[0].Clips[0].Buffer] != "/s/pad.wav" {
		t.Fatalf("%+v", r)
	}
}

func TestEveryMoveChangesThePlan(t *testing.T) {
	testDevices(t)
	base := block("a", "pad", 2, 4)
	plain := plan(t, Input{Score: score(base)})
	kinds := []arrange.MoveKind{arrange.MoveFilterBuild, arrange.MoveStutter, arrange.MoveChop, arrange.MoveCallResponse, arrange.MoveEchoOut,
		arrange.MoveReverseTail, arrange.MoveDropOut, arrange.MoveTapeStop, arrange.MoveGate, arrange.MoveWiden, arrange.MoveFog, arrange.MoveSaved}
	for _, k := range kinds {
		b := base
		m := arrange.Move{ID: "m", Kind: k, At: 2, Bars: 2, Amount: 1, Seed: 5, Ref: "x"}
		if k == arrange.MoveReverseTail {
			m.At, m.Bars = 0, 0.5
		}
		b.Moves = []arrange.Move{m}
		in := Input{Score: score(b), Saved: func(string) (Saved, bool) {
			return Saved{Bars: 2, Controls: []SavedControl{{Control: "mute", At: 1, Bars: 1, Curve: []arrange.CurvePoint{{At: 0, V: 1}}}}}, true
		}}
		r := plan(t, in)
		if reflect.DeepEqual(r.Plan.Lanes, plain.Plan.Lanes) {
			t.Errorf("%s did nothing", k)
		}
		if len(r.Notes) != 0 {
			t.Errorf("%s: %v", k, r.Notes)
		}
		for _, l := range r.Plan.Lanes {
			for _, c := range l.Clips {
				if c.AtSec < -1e-9 || c.Sec <= 0 || c.InSec < -1e-9 || c.Rate <= 0 || math.IsNaN(c.AtSec+c.Sec+c.InSec) {
					t.Errorf("%s: bad clip %+v", k, c)
				}
			}
		}
		// The same input gives the same plan.
		if a, z := mustJSON(r.Plan), mustJSON(plan(t, in).Plan); a != z {
			t.Errorf("%s is not repeatable", k)
		}
		dry := in
		dry.Dry = true
		d := plan(t, dry)
		if !d.Plan.Dry || len(d.Plan.Lanes[0].Inserts) != 0 || len(d.Plan.Lanes[0].Duck) != 0 {
			t.Errorf("%s: dry plan has devices", k)
		}
	}
}

func TestTimingMoves(t *testing.T) {
	with := func(m arrange.Move) Result {
		b := block("a", "pad", 0, 4)
		b.Moves = []arrange.Move{m}
		return plan(t, Input{Score: score(b)})
	}
	r := with(arrange.Move{Kind: arrange.MoveDropOut, At: 1, Bars: 1})
	if g := gainAt(r, 0, 3, "pad"); g != 0 {
		t.Fatalf("drop-out sounds: %v", g)
	}
	if a, z := gainAt(r, 0, 1.9, "pad"), gainAt(r, 0, 4.1, "pad"); a < 0.99 || z < 0.99 {
		t.Fatalf("around the drop: %v %v", a, z)
	}
	r = with(arrange.Move{Kind: arrange.MoveStutter, At: 2, Bars: 1, Params: map[string]float64{"div": 4}})
	in := map[float64]float64{}
	for _, c := range r.Plan.Lanes[0].Clips {
		if c.AtSec >= 4 && c.AtSec < 6 {
			in[c.AtSec] = c.InSec
		}
	}
	// Each quarter of bar 2 reads what bar 2 starts with.
	if len(in) != 4 || in[4] != 4 || in[4.5] != 4 || in[5.5] != 4 {
		t.Fatalf("stutter %v", in)
	}
	r = with(arrange.Move{ID: "c", Kind: arrange.MoveChop, At: 0, Bars: 1, Seed: 3, Amount: 1})
	var reads []float64
	for _, c := range r.Plan.Lanes[0].Clips {
		if c.AtSec < 2 {
			reads = append(reads, math.Round(c.InSec*4)/4)
		}
	}
	sorted := append([]float64(nil), reads...)
	sort.Float64s(sorted)
	if reflect.DeepEqual(sorted, reads) || len(reads) < 3 {
		t.Fatalf("chop didn't re-order: %v", reads)
	}
	r = with(arrange.Move{Kind: arrange.MoveTapeStop, At: 3, Bars: 1})
	last := 2.0
	for _, c := range r.Plan.Lanes[0].Clips {
		if c.AtSec >= 6 {
			if c.Rate >= last {
				t.Fatalf("tape stop speeds up: %v", c.Rate)
			}
			last = c.Rate
		}
	}
}

func TestLeaveAsKeepsOnlyFadesAndLevel(t *testing.T) {
	testDevices(t)
	b := block("a", "pad", 0, 8)
	b.GainDB, b.FadeOut = -3, 1
	b.Bloom = []arrange.CurvePoint{{V: 0}}
	b.Speed, b.Reverse, b.Shift = 2, true, 3
	b.Moves = []arrange.Move{{ID: "m", Kind: arrange.MoveChop, Bars: 8}, {ID: "n", Kind: arrange.MoveWiden, Bars: 8}}
	b.Effects = []arrange.EffectUse{{ID: "e", Effect: "echo"}}
	s := score(b, block("v", "voice", 0, 8), block("k", "bass", 0, 8))
	s.Sources[2].LeaveAs = true
	r := plan(t, Input{Score: s, Stages: set})
	for i, l := range r.Lanes {
		if l.Source != "pad" {
			continue
		}
		p := r.Plan.Lanes[i]
		if len(p.Inserts) != 0 || len(p.Duck) != 0 || len(p.Clips) != 1 || p.Clips[0].LoopSec != 8 || p.Clips[0].Rate != 1 || p.Clips[0].Reverse {
			t.Fatalf("%+v", p)
		}
		if paths(r)[p.Clips[0].Buffer] != "/s/pad.wav" {
			t.Fatal("not the original")
		}
	}
}

func TestOneOwnerOfTheLowEndAndDucking(t *testing.T) {
	testDevices(t)
	s := score(block("d", "drums", 0, 8), block("b", "bass", 4, 4), block("p", "pad", 0, 8), block("b2", "bass2", 4, 4), block("v", "voice", 2, 2))
	s.Sources = append(s.Sources, arrange.Source{ID: "bass2", Path: "/s/bass2.wav", Name: "bass2", Role: arrange.RoleBass, Bars: 4})
	r := plan(t, Input{Score: s})
	cuts := map[string][]string{}
	for i, l := range r.Lanes {
		for _, in := range r.Plan.Lanes[i].Inserts {
			if in.Device == "filter" {
				cuts[l.Source] = append(cuts[l.Source], mustJSON([]float64{in.FromSec, in.ToSec}))
			}
		}
		if l.Source == "pad" && (len(r.Plan.Lanes[i].Duck) != 1 || r.Plan.Lanes[i].Duck[0].Key != "lead-vocal/voice") {
			t.Fatalf("duck: %+v", r.Plan.Lanes[i].Duck)
		}
	}
	want := map[string][]string{"pad": {"[0,16]"}, "voice": {"[4,8]"}, "bass2": {"[8,16]"}}
	if !reflect.DeepEqual(cuts, want) {
		t.Fatalf("low cuts %v, want %v", cuts, want)
	}
}

func TestEffectsAndSublanes(t *testing.T) {
	testDevices(t)
	a, b := block("a", "drums", 0, 4), block("b", "drums", 2, 4)
	a.Effects = []arrange.EffectUse{{ID: "e", Effect: "echo", At: 1, Bars: 2, Params: map[string]float64{"mix": 0.5, "time": 0.5}, Curves: map[string][]arrange.CurvePoint{"feedback": {{V: 0}, {At: 2, V: 1}}}}}
	r := plan(t, Input{Score: score(a, b)})
	if len(r.Plan.Lanes) != 2 {
		t.Fatalf("overlapping blocks with devices share a lane: %d", len(r.Plan.Lanes))
	}
	in := r.Plan.Lanes[0].Inserts[0]
	if in.FromSec != 2 || in.ToSec != 6 || in.Params["mix"] != 0.5 || math.Abs(in.Params["time"]-math.Sqrt(10*2000)) > 1e-6 {
		t.Fatalf("%+v", in)
	}
	if c := in.Curves["feedback"]; len(c) != 2 || c[1].Sec != 6 || c[1].V != 0.95 {
		t.Fatalf("%+v", c)
	}
}

func TestChordsFollowTheHarmony(t *testing.T) {
	tr := &arrange.Track{Chords: []string{"Dm", "Dm", "Dm", "Dm", "Bb", "Bb", "Bb", "Bb", "F", "F", "F", "F", "C", "C", "C", "C"}}
	r := plan(t, Input{Score: score(block("p", "pad", 0, 8)), Tracks: map[string]*arrange.Track{"pad": tr}})
	c := r.Plan.Chords
	if len(c) != 8 || c[1].Sec != 2 || !reflect.DeepEqual(c[0].Notes, []int{50, 62, 65, 69}) {
		t.Fatalf("%+v", c)
	}
	r = plan(t, Input{Score: score(block("d", "drums", 0, 4))})
	if len(r.Plan.Chords) != 1 {
		t.Fatalf("the key's chord: %+v", r.Plan.Chords)
	}
}

func TestDeviceTableIsCurrent(t *testing.T) {
	files, _ := filepath.Glob("../../../frontend/src/blocks/dsp/*/dsp.ts")
	if len(files) == 0 {
		t.Skip("no devices in this checkout yet")
	}
	sort.Strings(files)
	h := sha256.New()
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		h.Write([]byte(filepath.Base(filepath.Dir(f)) + "\n" + strings.ReplaceAll(string(b), "\r\n", "\n")))
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != devices().Source {
		t.Fatal("params.json is stale: run `node scripts/dsp-params.mjs` in frontend/")
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// testDevices stands in a small device table.
func testDevices(t *testing.T) {
	old := devices
	t.Cleanup(func() { devices = old })
	p := func(id string, lo, hi float64, scale string) ParamDef {
		return ParamDef{ID: id, Min: lo, Max: hi, Scale: scale}
	}
	table := deviceTable{Devices: map[string]DeviceDef{
		"filter": {Params: []ParamDef{p("type", 0, 2, "choice"), p("cutoff", 20, 20000, "log"), p("res", 0, 1, "")}},
		"echo":   {Params: []ParamDef{p("time", 10, 2000, "log"), p("feedback", 0, .95, ""), p("mix", 0, 1, "")}},
		"width":  {Params: []ParamDef{p("width", 0, 2, "")}},
		"reverb": {Params: []ParamDef{p("size", 0, 1, ""), p("decay", .1, 20, "log"), p("mix", 0, 1, "")}},
	}}
	devices = func() deviceTable { return table }
}
