package jam

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core/arrange"
)

const rate = 48000

var table = []Control{
	{Target: "c1", ID: "filter", EngineTarget: "c1", Engine: "c1/filter.amount", Min: -1, Max: 1, Kind: KindKnob},
	{Target: "c1", ID: "gain", EngineTarget: "c1", Engine: "gain", Min: -60, Max: 6, Kind: KindKnob},
	{Target: "c1", ID: "mute", EngineTarget: "c1", Engine: "mute", Min: 0, Max: 1, Kind: KindSwitch},
	{Target: "master", ID: "jump", EngineTarget: "master", Engine: "jump", Min: 0, Max: 3600, Kind: KindJump},
	{Target: "master", ID: "tempo", EngineTarget: "master", Engine: "tempo", Min: 0.5, Max: 2, Neutral: 1, Initial: 1, Kind: KindKnob},
}

func line(sec float64, target, control string, v float64) LogLine {
	f := int(math.Round(sec * rate))
	return LogLine{Sec: sec, Session: sec, Frame: f, Target: target, Control: control, Value: v, Glide: 0.01}
}

// sweep is the spec's example: 50% to 100% over 2.1 s from 74.08 s, as a knob
// reports it, sixty times a second.
func sweep() []LogLine {
	out := []LogLine{}
	n := 126
	for i := 0; i <= n; i++ {
		x := float64(i) / float64(n)
		out = append(out, line(74.08+2.1*x, "c1", "c1/filter.amount", x*x)) // norm 0.5 → 1
	}
	return out
}

func TestMoveFromSweep(t *testing.T) {
	g := Gestures(sweep(), table, rate, 90_000)
	if len(g) != 1 {
		t.Fatalf("moves = %d", len(g))
	}
	m := g[0]
	if math.Abs(m.StartMs-74080) > 10 || math.Abs(m.DurationMs-2100) > 10 {
		t.Errorf("start %.1f, duration %.1f", m.StartMs, m.DurationMs)
	}
	if math.Abs(m.From-0.5) > 0.01 || math.Abs(m.To-1) > 0.01 {
		t.Errorf("%.3f to %.3f", m.From, m.To)
	}
	if len(m.Curve) >= len(m.Raw)/3 || len(m.Curve) < 4 {
		t.Errorf("curve %d of %d points", len(m.Curve), len(m.Raw))
	}
	worst := 0.0
	for _, p := range m.Raw {
		for i := 1; i < len(m.Curve); i++ {
			if p.T >= m.Curve[i-1].T && p.T <= m.Curve[i].T {
				worst = math.Max(worst, math.Abs(p.V-lerpAt(m.Curve[i-1], m.Curve[i], p.T)))
				break
			}
		}
	}
	if worst > SimplifyError+1e-9 {
		t.Errorf("simplified path strays %.4f", worst)
	}
	if !faithful(m.Curve, m.Raw) {
		t.Error("a fresh curve should play the raw path")
	}
	if faithful([]Point{{0, 0.5}, {1, 1}}, m.Raw) {
		t.Error("a straight line is not this curve")
	}
}

func TestStillnessSplitsAndTouchStartsAMove(t *testing.T) {
	log := []LogLine{
		line(1, "c1", "c1/filter.amount", 0),   // a touch, nothing changes
		line(1.1, "c1", "c1/filter.amount", 1), // first change
		line(1.2, "c1", "c1/filter.amount", 0.5),
		line(1.5, "c1", "c1/filter.amount", 0), // 300 ms later: a new move
		line(3, "c1", "mute", 1),
		line(7, "c1", "mute", 0),
		line(8, "c1", "mute", 1), // never let go
		line(9, "master", "jump", 2),
	}
	g := Gestures(log, table, rate, 12_000)
	if len(g) != 5 {
		t.Fatalf("moves: %+v", g)
	}
	if g[0].StartMs != 1000 || math.Abs(g[0].DurationMs-200) > 0.01 || g[0].From != 0.5 || g[0].To != 0.75 {
		t.Errorf("first %+v", g[0])
	}
	if g[1].StartMs != 1500 || g[1].DurationMs != 0 || g[1].From != 0.75 {
		t.Errorf("second %+v", g[1])
	}
	if g[2].Control != "mute" || g[2].StartMs != 3000 || g[2].DurationMs != 4000 || g[2].To != 1 {
		t.Errorf("mute %+v", g[2])
	}
	if g[3].StartMs != 8000 || g[3].DurationMs != 4000 {
		t.Errorf("held mute %+v", g[3])
	}
	if g[4].Control != "jump" || math.Abs(g[4].From-9.0/3600) > 1e-9 || math.Abs(g[4].To-2.0/3600) > 1e-9 {
		t.Errorf("jump %+v", g[4])
	}
}

func same(t *testing.T, got []arrange.SoundEvent, log []LogLine) {
	t.Helper()
	if len(got) != len(log) {
		t.Fatalf("%d events for %d lines: %+v", len(got), len(log), got)
	}
	for i, e := range got {
		l := log[i]
		if math.Abs(e.Sec-l.Session) > 1e-6 || e.Target != l.Target || e.Control != l.Control || math.Abs(e.Value-l.Value) > 1e-9 {
			t.Errorf("event %d = %+v, want %+v", i, e, l)
		}
	}
}

func TestUneditedMovesGiveBackTheLog(t *testing.T) {
	log := append([]LogLine{line(2, "c1", "mute", 1), line(3, "c1", "mute", 0), line(5, "master", "jump", 0)}, sweep()...)
	g := Gestures(log, table, rate, 90_000)
	events, length := VersionEvents(nil, g, nil, table, 90_000)
	if length != 90_000 {
		t.Errorf("length %v", length)
	}
	same(t, events, log)
}

func TestEditsCutsAndLayers(t *testing.T) {
	g := Gestures(sweep(), table, rate, 90_000)
	edited := g[0]
	edited.Curve = []Point{{0, 0.5}, {1, 1}} // a straight line now
	ev, _ := VersionEvents(nil, []Gesture{edited}, nil, table, 90_000)
	if len(ev) < 150 || math.Abs(ev[len(ev)-1].Sec-76.18) > 1e-6 || math.Abs(ev[len(ev)/2].Value-0.5) > 0.02 {
		t.Errorf("an edited curve should be followed in 10 ms steps: %d events", len(ev))
	}
	off := g[0]
	off.Off = true
	if ev, _ := VersionEvents(nil, []Gesture{off}, nil, table, 90_000); len(ev) != 0 {
		t.Error("a turned-off move played")
	}

	// Cutting 10 s: what happened inside lands at the edge, later things move up,
	// and the song jumps to where it would have been.
	log := []LogLine{line(5, "c1", "mute", 1), line(12, "c1", "mute", 0), line(30, "c1", "mute", 1)}
	moves := Gestures(log, table, rate, 40_000)
	ev, length := VersionEvents(nil, moves, []Cut{{StartMs: 10_000, EndMs: 20_000}}, table, 40_000)
	if length != 30_000 {
		t.Fatalf("length %v", length)
	}
	var released, landed, later bool
	for _, e := range ev {
		switch {
		case e.Control == "mute" && e.Value == 0:
			released = released || e.Sec == 10
		case e.Control == "jump" && e.Target == "master":
			landed = e.Sec == 10 && math.Abs(e.Value-20) < 0.02
		case e.Control == "mute" && e.Sec == 20:
			later = true
		}
	}
	if !released || !landed || !later {
		t.Errorf("cut: %+v", ev)
	}

	// Punch-in: a higher layer replaces the same control while it moves.
	base := []Gesture{
		{ID: "1", Control: "filter", Target: "c1", StartMs: 1000, DurationMs: 500, Raw: []Point{{0, 1}}},
		{ID: "2", Control: "filter", Target: "c1", StartMs: 5000, Raw: []Point{{0, 0.2}}},
		{ID: "3", Control: "mute", Target: "c1", StartMs: 1100, DurationMs: 100, Raw: []Point{{0, 1}}},
	}
	v := Layer(Version{Moves: base}, `{"frame":57600,"target":"c1","control":"c1/filter.amount","value":-1}`, table, rate, 40_000)
	got := resolveLayers(v.Moves)
	ids := []string{}
	for _, m := range got {
		ids = append(ids, m.ID)
	}
	if strings.Join(ids, ",") != "3,L1-m1,2" {
		t.Errorf("layers: %v", ids)
	}
}

func testModule(t *testing.T) *Module {
	dir := t.TempDir()
	return New(Config{StateDir: filepath.Join(dir, "arrange"), LibraryDir: func() string { return filepath.Join(dir, "lib") }})
}

func pcm(frames int) string {
	b := make([]byte, frames*frameBytes)
	for i := range b {
		if i%3 == 2 {
			b[i] = 0x20
		}
	}
	return base64.StdEncoding.EncodeToString(b)
}

func TestCrashKeepsTheRecording(t *testing.T) {
	m := testModule(t)
	s := NewService(m)
	take, err := s.BeginSession(BeginSpec{SampleRate: rate, TempoBPM: 100, Controls: table, Plan: arrange.SoundPlan{}})
	if err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		if err := s.AppendAudio(take.Token, i, pcm(rate)); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.AppendAudio(take.Token, 1, pcm(rate)); err != nil {
		t.Errorf("a repeat should be ignored: %v", err)
	}
	if err := s.AppendAudio(take.Token, 7, pcm(rate)); err == nil {
		t.Error("a gap should be refused")
	}
	b, _ := json.Marshal(line(1, "c1", "mute", 1))
	if err := s.AppendLog(take.Token, 0, string(b)); err != nil {
		t.Fatal(err)
	}
	// The header is already right, mid-session.
	path := filepath.Join(m.sessionsDir(), take.ID, "recording.wav")
	raw, _ := os.ReadFile(path)
	if string(raw[:44]) != string(wavHeader(rate, 3*rate)) || len(raw) != 44+3*rate*6 {
		t.Fatalf("header or length wrong mid-session: %d", len(raw))
	}
	// The app dies half way through writing a piece and a log line.
	f, _ := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	_, _ = f.Write(make([]byte, 6*100+5))
	_ = f.Close()
	l, _ := os.OpenFile(filepath.Join(m.sessionsDir(), take.ID, "log.jsonl"), os.O_APPEND|os.O_WRONLY, 0)
	_, _ = l.WriteString(`{"frame":99,"cont`)
	_ = l.Close()

	m2 := New(m.cfg)
	list := NewService(m2).Sessions("")
	if len(list) != 1 || !list[0].Recovered || list[0].Open {
		t.Fatalf("not recovered: %+v", list)
	}
	if want := float64(3*rate+100) / rate * 1000; math.Abs(list[0].LengthMs-want) > 0.1 {
		t.Errorf("length %v, want %v", list[0].LengthMs, want)
	}
	p, err := NewService(m2).Performance(take.ID)
	if err != nil || len(p.AsPlayed) != 1 {
		t.Fatalf("performance: %v %+v", err, p.AsPlayed)
	}

	// Kept sessions survive the week; others don't.
	if n := m2.PruneSessions(time.Now().Add(6 * 24 * time.Hour)); n != 0 {
		t.Error("pruned too soon")
	}
	kept, err := NewService(m2).KeepSession(take.ID)
	if err != nil || !kept.Session.Kept || !strings.Contains(kept.File.Path, "Jams") {
		t.Fatalf("keep: %v %+v", err, kept)
	}
	if again, err := NewService(m2).ExportRecording(take.ID); err != nil || again.Path != kept.File.Path {
		t.Errorf("a kept recording was copied a second time: %v %q", err, again.Path)
	}
	if n := m2.PruneSessions(time.Now().Add(30 * 24 * time.Hour)); n != 0 {
		t.Error("pruned a kept session")
	}
}

func TestUnkeptPrunedAndEmptyDiscarded(t *testing.T) {
	m := testModule(t)
	take, _ := m.begin(BeginSpec{SampleRate: rate})
	info, err := m.end(take.Token)
	if err != nil || info.ID != "" || len(m.all()) != 0 {
		t.Errorf("an empty session stayed: %v %+v", err, info)
	}
	take, _ = m.begin(BeginSpec{SampleRate: rate})
	_ = m.appendAudio(take.Token, 0, pcm(rate))
	if info, _ = m.end(take.Token); info.ID == "" || info.Peaks[0] <= 0 {
		t.Fatalf("session: %+v", info)
	}
	if n := m.PruneSessions(time.Now().Add(8 * 24 * time.Hour)); n != 1 {
		t.Errorf("pruned %d", n)
	}
}

func TestPathAndSavedMoves(t *testing.T) {
	plan := arrange.SoundPlan{
		TempoBPM: 120, Buffers: []arrange.SoundBuffer{{ID: "c1", Path: "/x/drums.wav"}},
		Lanes: []arrange.SoundLane{{ID: "c1", Name: "drums", Side: "a", Clips: []arrange.SoundClip{{Buffer: "c1", Sec: 3600, LoopSec: 8, Rate: 1}}}},
		Events: []arrange.SoundEvent{
			{Sec: 4, Target: "c1", Control: "mute", Value: 1},
			{Sec: 6, Target: "c1", Control: "mute", Value: 0},
			{Sec: 10, Target: "a", Control: "jump", Value: 2},
		},
	}
	p := performancePath(plan, "x", 12_000)
	got := []string{}
	for _, b := range p.Blocks {
		got = append(got, strings.TrimSpace(strings.Join([]string{ff(b.Bar), ff(b.Bars), ff(b.Offset)}, " ")))
	}
	// 2 s a bar; the source is 4 bars and loops.
	if strings.Join(got, ",") != "0 2 0,3 2 3,5 1 1" {
		t.Errorf("blocks: %v", got)
	}

	m := testModule(t)
	g := Gestures(sweep(), table, rate, 90_000)
	s, err := m.SaveMove(SavedMove{Name: " Open up ", TempoBPM: 120, Moves: g})
	if err != nil || s.Moves[0].StartMs != 0 || s.Name != "Open up" || s.Bars != 1.25 {
		t.Fatalf("save: %v %+v", err, s)
	}
	r, ok := m.Resolve(s.ID)
	if !ok || r.Bars != s.Bars || r.Controls[0].Control != "filter" || math.Abs(r.Controls[0].Bars-1.05) > 0.01 {
		t.Errorf("resolve: %+v", r)
	}
	if err := m.DeleteMove(s.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := m.Resolve(s.ID); ok {
		t.Error("still there")
	}
}

func ff(v float64) string { b, _ := json.Marshal(v); return string(b) }

// A jump can carry the song past the take's length; the plan must reach there.
func TestReachCoversJumps(t *testing.T) {
	events := []arrange.SoundEvent{
		{Sec: 0, Target: "master", Control: "play", Value: 1},
		{Sec: 2, Target: "a", Control: "jump", Value: 55},
		{Sec: 4, Target: "a", Control: "jump", Value: 1},
	}
	if got := reach(events, 10000); got < 57 || got > 57.2 {
		t.Fatalf("reach %.3f, want about 57", got)
	}
}
