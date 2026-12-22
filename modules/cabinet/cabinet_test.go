package cabinet

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
)

// fakeHost "renders" a float32 WAV of the plan's length plus a second of tail.
type fakeHost struct {
	plans []arrange.SoundPlan
	err   error
}

func (h *fakeHost) HostError() error { return h.err }

func (h *fakeHost) RenderSound(_ context.Context, job *core.JobContext, p arrange.SoundPlan) (arrange.SoundResult, error) {
	if h.err != nil {
		return arrange.SoundResult{}, h.err
	}
	h.plans = append(h.plans, p)
	frames := int((p.Seconds + 1) * float64(p.SampleRate))
	b := wavHeader(p.SampleRate, 0)
	binary.LittleEndian.PutUint16(b[20:], 3)
	binary.LittleEndian.PutUint16(b[34:], 32)
	binary.LittleEndian.PutUint16(b[32:], 8)
	binary.LittleEndian.PutUint32(b[40:], uint32(frames*8))
	for i := 0; i < frames*2; i++ {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(0.5))
	}
	path := filepath.Join(job.TempDir, "mix.wav")
	return arrange.SoundResult{Mix: path}, os.WriteFile(path, b, 0o644)
}

func fixedSeconds(t *testing.T, s float64) {
	t.Helper()
	old := probeSeconds
	probeSeconds = func(context.Context, *Module, string) (float64, error) { return s, nil }
	t.Cleanup(func() { probeSeconds = old })
}

func TestPresetsAreExported(t *testing.T) {
	for _, id := range []string{"geode", "black-hole"} {
		e, ok := effectInfo(id)
		if !ok {
			t.Fatalf("%s is missing from presets.json", id)
		}
		if len(e.Presets) < 12 || len(e.Params) == 0 {
			t.Errorf("%s: %d presets, %d knobs", id, len(e.Presets), len(e.Params))
		}
		for _, p := range e.Presets {
			got, err := params(e, Slot{Effect: id, Preset: p.ID})
			if err != nil {
				t.Fatal(err)
			}
			for _, k := range e.Params {
				if v := got[k.ID]; v < k.Min || v > k.Max {
					t.Errorf("%s/%s: %s = %v outside %v..%v", id, p.ID, k.ID, v, k.Min, k.Max)
				}
			}
		}
	}
}

func TestRunThroughAnEffect(t *testing.T) {
	fixedSeconds(t, 2)
	tests := []struct {
		name string
		o    Options
		want []string // devices
		bad  string
	}{
		{name: "defaults", o: DefaultOptions(), want: []string{"geode"}},
		{name: "preset and curve", o: Options{Effect: "black-hole", Preset: "slow-orbit", CurvesJSON: `{"pull":[{"at":1,"v":1},{"at":0,"v":0}]}`, Tail: 2}, want: []string{"black-hole"}},
		{name: "a rack, one asleep", o: Options{Rack: []Slot{{ID: "a", Effect: "geode"}, {ID: "b", Effect: "black-hole", Off: true}, {ID: "c", Effect: "black-hole"}}}, want: []string{"geode", "black-hole"}},
		{name: "unknown effect", o: Options{Effect: "kettle"}, bad: "no effect called"},
		{name: "unknown preset", o: Options{Effect: "geode", Preset: "nowhere"}, bad: "no preset"},
		{name: "unknown knob", o: Options{Effect: "geode", CurvesJSON: `{"wobble":[]}`}, bad: "no knob"},
		{name: "broken curves", o: Options{Effect: "geode", CurvesJSON: `{`}, bad: "don't read"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			host := &fakeHost{}
			m := New(Config{Host: host})
			raw, err := json.Marshal(tt.o)
			if err != nil {
				t.Fatal(err)
			}
			var made []string
			job := core.NewJobContext(core.JobContext{
				ID: "j", ModuleID: ModuleID, Inputs: []string{filepath.Join(dir, "song.wav")}, Options: raw,
				OutputDir: filepath.Join(dir, "Cabinet"), TempDir: dir,
			}, core.JobHooks{Output: func(p string) (core.Output, error) { made = append(made, p); return core.Output{Path: p}, nil }})
			err = m.Run(context.Background(), job)
			if tt.bad != "" {
				if err == nil || !strings.Contains(err.Error(), tt.bad) {
					t.Fatalf("error = %v, want %q", err, tt.bad)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			p := host.plans[0]
			got := []string{}
			for _, in := range p.Lanes[0].Inserts {
				got = append(got, in.Device)
			}
			if strings.Join(got, ",") != strings.Join(tt.want, ",") {
				t.Errorf("devices = %v, want %v", got, tt.want)
			}
			if b, _ := json.Marshal(p); strings.Contains(string(b), "null") {
				t.Errorf("the plan has a null where the window wants a list: %s", b)
			}
			if tt.name == "preset and curve" {
				c := p.Lanes[0].Inserts[0].Curves["pull"]
				if len(c) != 2 || c[0].Sec != 0 || c[1].Sec != 2 || c[1].V != 1 {
					t.Errorf("curve = %+v", c)
				}
			}
			if len(made) != 1 {
				t.Fatalf("outputs = %v", made)
			}
			f, err := os.Open(made[0])
			if err != nil {
				t.Fatal(err)
			}
			defer f.Close()
			info, err := readWavInfo(f)
			if err != nil {
				t.Fatal(err)
			}
			want := int(p.Seconds*renderRate) * 6
			if info.bits != 24 || int(info.data) != want {
				t.Errorf("wrote %d bits, %d bytes; want 24, %d", info.bits, info.data, want)
			}
		})
	}
}

func TestAWaitingWindowStopsTheStep(t *testing.T) {
	m := New(Config{Host: &fakeHost{err: core.Errorf(core.CodeWaiting, "Open the window")}})
	_, err := m.PrepareStep(context.Background(), core.StepRequest{Item: core.StepItem{Files: []core.RunFile{{Path: "/a.wav"}}}, Options: []byte(`{}`)})
	if err == nil {
		t.Fatal("want the host's error")
	}
}

func TestRecording(t *testing.T) {
	lib := t.TempDir()
	m := New(Config{StateDir: t.TempDir(), LibraryDir: func() string { return lib }})
	id, err := m.recordStart(48000)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte{}
	for _, v := range []float32{1, -1, 0.5, float32(math.NaN())} {
		raw = binary.LittleEndian.AppendUint32(raw, math.Float32bits(v))
	}
	if err := m.recordChunk(id, base64.StdEncoding.EncodeToString(raw)); err != nil {
		t.Fatal(err)
	}
	if err := m.recordChunk(id, "abc"); err == nil {
		t.Error("half a frame was accepted")
	}
	out, err := m.recordStop(context.Background(), id, `My: "take"`)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(out.Path) != filepath.Join(lib, OutputSubdir) || !strings.HasPrefix(out.Name, "My- -take-") {
		t.Errorf("saved as %s", out.Path)
	}
	b, err := os.ReadFile(out.Path)
	if err != nil {
		t.Fatal(err)
	}
	if len(b) != wavHeaderLen+12 || b[wavHeaderLen+2] != 0x7f || b[len(b)-1] != 0 {
		t.Errorf("bytes = %x", b[wavHeaderLen:])
	}
	if _, err := m.recordStop(context.Background(), id, "again"); err == nil {
		t.Error("a finished take was saved twice")
	}
	empty, _ := m.recordStart(48000)
	if _, err := m.recordStop(context.Background(), empty, "x"); err == nil {
		t.Error("an empty take was saved")
	}
}

func TestStateAndRacks(t *testing.T) {
	m := New(Config{StateDir: t.TempDir()})
	if s, err := m.loadState(); err != nil || s != "" {
		t.Fatalf("first load = %q, %v", s, err)
	}
	if err := m.saveState("not json"); err == nil {
		t.Error("junk was remembered")
	}
	if err := m.saveState(`{"a":1}`); err != nil {
		t.Fatal(err)
	}
	if s, _ := m.loadState(); s != `{"a":1}` {
		t.Errorf("state = %q", s)
	}
	if _, err := m.saveRack(Rack{Name: " ", Slots: []Slot{{}}}); err == nil {
		t.Error("a nameless rack was saved")
	}
	a, err := m.saveRack(Rack{Name: "Cave", Slots: []Slot{{ID: "1", Effect: "geode"}}})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := m.saveRack(Rack{Name: "Drop", Slots: []Slot{{ID: "2", Effect: "black-hole"}}})
	a.Name = "Cave two"
	if _, err := m.saveRack(a); err != nil {
		t.Fatal(err)
	}
	all, _ := m.listRacks()
	if len(all) != 2 || all[0].Name != "Cave two" {
		t.Errorf("racks = %+v", all)
	}
	if err := m.deleteRack(b.ID); err != nil {
		t.Fatal(err)
	}
	if all, _ = m.listRacks(); len(all) != 1 {
		t.Errorf("racks after delete = %+v", all)
	}
}
