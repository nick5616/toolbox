package viz

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
)

func soundPlan(t *testing.T) arrange.SoundPlan {
	t.Helper()
	wav := filepath.Join(t.TempDir(), "drums.wav")
	if err := os.WriteFile(wav, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	return arrange.SoundPlan{
		Version: arrange.SoundPlanVersion, SampleRate: 44100, Seconds: 1, Stems: true, Mix: true,
		Buffers: []arrange.SoundBuffer{{ID: "d", Path: wav}},
		Lanes: []arrange.SoundLane{
			{ID: "drums", Clips: []arrange.SoundClip{{Buffer: "d", Sec: 1, Rate: 1}}},
			{ID: "../odd:name"},
		},
	}
}

type soundRun struct {
	res arrange.SoundResult
	err error
}

func startSound(h *harness, ctx context.Context, plan arrange.SoundPlan) <-chan soundRun {
	h.send(hostToken, "up")
	ch := make(chan soundRun, 1)
	go func() {
		res, err := h.b.RenderSound(ctx, h.job, plan)
		ch <- soundRun{res, err}
	}()
	return ch
}

func floats(v float32, frames int) []byte {
	out := make([]byte, 0, frames*8)
	for range frames * 2 {
		out = binary.LittleEndian.AppendUint32(out, math.Float32bits(v))
	}
	return out
}

const soundStart = `start|{"encoder":"wav-f32","sampleRate":44100,"outputs":["mix","drums","../odd:name"]}`

func TestRenderSoundWritesFloatWAVs(t *testing.T) {
	ackEvery = 1000
	defer func() { ackEvery = 4 << 20 }()
	h := newHarness(t)
	plan := soundPlan(t)
	ch := startSound(h, context.Background(), plan)
	st := h.em.waitStart(t)
	if st.Kind != "sound" {
		t.Fatalf("kind %q", st.Kind)
	}
	raw, err := os.ReadFile(onlyMatch(t, filepath.Join(h.job.TempDir, "sound-*", "sound-plan.json")))
	if err != nil {
		t.Fatal(err)
	}
	var sent soundPlanFile
	if err := json.Unmarshal(raw, &sent); err != nil {
		t.Fatal(err)
	}
	if sent.Kind != "sound" || sent.Sound.Buffers[0].Path != "/media/x/drums.wav" {
		t.Fatalf("plan for the window: %+v", sent.Sound.Buffers)
	}

	h.send(st.Token, soundStart)
	seq, total := 0, 0
	send := func(output int, data []byte) {
		h.send(st.Token, fmt.Sprintf("data|%d|%d|%s", seq, output, base64.StdEncoding.EncodeToString(data)))
		seq++
		total += len(data)
	}
	// Interleaved chunks, with silence past the end that Go trims.
	for i, v := range []float32{0.5, 0.25, 0.25} {
		send(i, floats(v, 300))
	}
	for i := range 3 {
		if i == 1 { // silence can be said instead of sent
			h.send(st.Token, fmt.Sprintf("data|%d|1|~1600", seq))
			seq, total = seq+1, total+1600
			continue
		}
		send(i, floats(0, 200))
	}
	h.send(st.Token, "progress|1|2")
	h.send(st.Token, fmt.Sprintf(`done|{"frames":400,"bytes":%d,"peak":0.5}`, total))
	got := <-ch
	if got.err != nil {
		t.Fatal(got.err)
	}
	if got.res.Seconds != 400.0/44100 || math.Abs(got.res.PeakDB+6.0206) > 0.001 || len(got.res.Stems) != 2 {
		t.Fatalf("result %+v", got.res)
	}
	odd := filepath.Base(got.res.Stems["../odd:name"])
	if filepath.Dir(filepath.Dir(got.res.Stems["../odd:name"])) != h.job.TempDir || strings.ContainsAny(odd, ":/") {
		t.Fatalf("stem path %q", got.res.Stems["../odd:name"])
	}
	for path, v := range map[string]float32{got.res.Mix: 0.5, got.res.Stems["drums"]: 0.25} {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if len(data) != 58+400*8 || string(data[:4]) != "RIFF" || binary.LittleEndian.Uint16(data[20:]) != 3 ||
			binary.LittleEndian.Uint32(data[24:]) != 44100 || binary.LittleEndian.Uint32(data[54:]) != 400*8 {
			t.Fatalf("bad wav %s: %d bytes", path, len(data))
		}
		if math.Float32frombits(binary.LittleEndian.Uint32(data[58:])) != v || math.Float32frombits(binary.LittleEndian.Uint32(data[58+350*8:])) != 0 {
			t.Fatalf("bad samples in %s", path)
		}
	}
	if len(h.em.named(EventRenderAck)) == 0 {
		t.Error("no acks")
	}
}

func TestRenderSoundFailures(t *testing.T) {
	shortWait(t)
	for name, tc := range map[string]struct {
		msgs []string
		want string
	}{
		"window error":   {[]string{soundStart, `error|{"message":"Couldn't read the sound in drums.wav"}`}, "Couldn't read the sound in drums.wav"},
		"wrong setup":    {[]string{`start|{"encoder":"wav-f32","sampleRate":48000,"outputs":["mix"]}`}, "set up differently"},
		"out of order":   {[]string{soundStart, "data|3|0|AAAA", "data|3|0|AAAA"}, "out of order"},
		"odd silence":    {[]string{soundStart, "data|0|0|~7"}, "damaged"},
		"bad output":     {[]string{soundStart, "data|0|9|AAAA"}, "isn't there"},
		"short":          {[]string{soundStart, `done|{"frames":10,"bytes":0}`}, "didn't arrive intact"},
		"bytes mismatch": {[]string{soundStart, `done|{"frames":10,"bytes":80}`}, "didn't arrive intact"},
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			ch := startSound(h, context.Background(), soundPlan(t))
			st := h.em.waitStart(t)
			for _, m := range tc.msgs {
				h.send(st.Token, m)
			}
			got := <-ch
			if got.err == nil || !strings.Contains(appErr(t, got.err).Message, tc.want) {
				t.Fatalf("got %v, want %q", got.err, tc.want)
			}
			if left, _ := filepath.Glob(filepath.Join(h.job.TempDir, "*", "*.wav")); len(left) != 0 {
				t.Errorf("left %v", left)
			}
		})
	}
}

func TestRenderSoundCancelAndHost(t *testing.T) {
	h := newHarness(t)
	if _, err := h.b.RenderSound(context.Background(), h.job, soundPlan(t)); err == nil || appErr(t, err).Message != ErrNoHost().Message {
		t.Fatalf("without a window: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	ch := startSound(h, ctx, soundPlan(t))
	st := h.em.waitStart(t)
	h.send(st.Token, soundStart)
	cancel()
	h.send(st.Token, "cancelled")
	if got := <-ch; !errors.Is(got.err, context.Canceled) {
		t.Fatalf("cancel: %v", got.err)
	}
	if len(h.em.named(EventRenderCancel)) != 1 {
		t.Error("the window wasn't told to stop")
	}

	bad := soundPlan(t)
	bad.Buffers[0].Path = filepath.Join(t.TempDir(), "gone.wav")
	_, err := h.b.RenderSound(context.Background(), h.job, bad)
	var ae *core.AppError
	if !errors.As(err, &ae) || !strings.Contains(ae.Message, "gone.wav") {
		t.Fatalf("missing file: %v", err)
	}
}

// onlyMatch is the one file a pattern finds. Each render has its own folder, so
// an export's dry render never lands on the wet one.
func onlyMatch(t *testing.T, pattern string) string {
	t.Helper()
	m, err := filepath.Glob(pattern)
	if err != nil || len(m) != 1 {
		t.Fatalf("%s: %v %v", pattern, m, err)
	}
	return m[0]
}

// Big messages and tiny ones for silence, all at once from many goroutines,
// the way Wails delivers them: every sample still lands where it belongs.
func TestRenderSoundAllAtOnce(t *testing.T) {
	h := newHarness(t)
	ch := startSound(h, context.Background(), soundPlan(t))
	st := h.em.waitStart(t)
	const rounds, frames = 60, 500
	msgs := []string{soundStart}
	seq := 0
	for i := range rounds {
		for out := range 3 {
			body := fmt.Sprintf("~%d", frames*8)
			if (i+out)%3 != 0 {
				body = base64.StdEncoding.EncodeToString(floats(float32(i*3+out+1), frames))
			}
			msgs = append(msgs, fmt.Sprintf("data|%d|%d|%s", seq, out, body))
			seq++
		}
	}
	msgs = append(msgs, fmt.Sprintf(`done|{"frames":%d,"bytes":%d,"peak":0.5}`, rounds*frames, rounds*3*frames*8))
	rand.Shuffle(len(msgs), func(i, j int) { msgs[i], msgs[j] = msgs[j], msgs[i] })
	for _, m := range msgs {
		go h.send(st.Token, m)
	}
	got := <-ch
	if got.err != nil {
		t.Fatal(got.err)
	}
	for out, path := range []string{got.res.Mix, got.res.Stems["drums"], got.res.Stems["../odd:name"]} {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		for i := range rounds {
			want := float32(0)
			if (i+out)%3 != 0 {
				want = float32(i*3 + out + 1)
			}
			if v := math.Float32frombits(binary.LittleEndian.Uint32(data[58+i*frames*8:])); v != want {
				t.Fatalf("track %d, piece %d is %v, want %v", out, i, v, want)
			}
		}
	}
}
