package glam

import (
	"context"
	"errors"
	"image"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/viz"
)

func runJob(t *testing.T, m *Module, inputs []string, o Options) (*core.JobContext, *recorder, error) {
	t.Helper()
	job, rec := newJob(t, inputs, o)
	return job, rec, m.Run(context.Background(), job)
}

func moduleWithHost(t *testing.T, h *fakeHost) *Module {
	m := newModule(t)
	m.cfg.Host = h
	return m
}

func imageSize(t *testing.T, path string) (int, int) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	return cfg.Width, cfg.Height
}

func TestRunSave(t *testing.T) {
	host := &fakeHost{faces: 2}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "me.jpg", 200, 150)
	o := saveOpts()
	o.Seed, o.Amount = 7, 0.8
	o.Faces = FacePick{Mode: "picked", IDs: []int{1}}
	var meta []string
	orig := copyMetaFn
	copyMetaFn = func(_ context.Context, _ *core.JobContext, src, dst string) error {
		meta = append(meta, src, dst)
		return nil
	}
	t.Cleanup(func() { copyMetaFn = orig })

	job, rec, err := runJob(t, m, []string{photo}, o)
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.outputs) != 1 {
		t.Fatalf("outputs = %v", rec.outputs)
	}
	out := rec.outputs[0]
	if filepath.Dir(out) != job.OutputDir || filepath.Base(out) != "me — Test look.jpg" {
		t.Errorf("output = %s", out)
	}
	if w, h := imageSize(t, out); w != 200 || h != 150 {
		t.Errorf("output size %dx%d", w, h)
	}
	if got := rec.lineage[out]; len(got) != 1 || got[0] != photo {
		t.Errorf("lineage = %v", got)
	}
	if len(meta) != 2 || meta[0] != photo || meta[1] != out {
		t.Errorf("metadata copy = %v", meta)
	}
	if host.finds != 1 || len(host.plans) != 1 {
		t.Fatalf("finds %d, renders %d", host.finds, len(host.plans))
	}
	p := host.plans[0]
	if p.Glam == nil || p.Edit == nil || p.Still == nil || p.Still.Format != "jpg" || p.Width != 200 || p.Height != 150 {
		t.Fatalf("plan = %+v", p)
	}
	g := p.Glam
	if g.Amount != 0.8 || g.Seed != 7 || g.Faces != "picked:1" || !strings.HasSuffix(g.FaceData, FacesFile) || !strings.HasSuffix(g.Parts, PartsFile) || g.Date == "" || g.LookJSON != testLook {
		t.Errorf("glam plan = %+v", g)
	}
	if !strings.Contains(p.Edit.ProjectJSON, `"kind":"image"`) || len(p.Edit.Images) != 1 {
		t.Errorf("edit = %+v", p.Edit)
	}
	// A second job reuses the cached faces, and the output name is unique.
	_, rec2, err := runJob(t, m, []string{photo}, o)
	if err != nil || host.finds != 1 || len(rec2.outputs) != 1 {
		t.Fatalf("second job: %v finds=%d", err, host.finds)
	}
	// The input is untouched.
	if fi, err := os.Stat(photo); err != nil || fi.Size() == 0 {
		t.Error("input changed")
	}
}

func TestRunFormats(t *testing.T) {
	host := &fakeHost{}
	m := moduleWithHost(t, host)
	dir := t.TempDir()
	photo := writePhoto(t, dir, "p.jpg", 100, 80)
	for format, want := range map[string]string{"png": ".png", "jpg": ".jpg", "same": ".jpg"} {
		o := saveOpts()
		o.Format = format
		_, rec, err := runJob(t, m, []string{photo}, o)
		if err != nil || len(rec.outputs) != 1 || filepath.Ext(rec.outputs[0]) != want {
			t.Errorf("%s: %v %v", format, err, rec.outputs)
		}
	}
	if last := host.plans[len(host.plans)-1]; last.Still.Format != "jpg" {
		t.Errorf("last still format %q", last.Still.Format)
	}
}

func TestRunNeedsAWindow(t *testing.T) {
	host := &fakeHost{down: true}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "p.jpg", 100, 80)
	_, rec, err := runJob(t, m, []string{photo}, saveOpts())
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "Open Toolbox") {
		t.Fatalf("err = %v", err)
	}
	if len(rec.outputs) != 0 {
		t.Error("output without a window")
	}
	// No broker at all.
	m2 := newModule(t)
	if _, _, err := runJob(t, m2, []string{photo}, saveOpts()); err == nil {
		t.Error("no broker, no job")
	}
}

func TestRunCancelAndRenderError(t *testing.T) {
	host := &fakeHost{}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "p.jpg", 100, 80)
	ctx, cancel := context.WithCancel(context.Background())
	host.onRender = func(viz.RenderPlan) { cancel() }
	host.renderEr = context.Canceled
	job, rec := newJob(t, []string{photo}, saveOpts())
	err := m.Run(ctx, job)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if len(rec.outputs) != 0 {
		t.Error("output after cancel")
	}
	host2 := &fakeHost{renderEr: core.Errorf(core.CodeToolFailed, "boom")}
	m.cfg.Host = host2
	if _, _, err := runJob(t, m, []string{photo}, saveOpts()); core.AsAppError(err) == nil || core.AsAppError(err).Message != "boom" {
		t.Errorf("render error = %v", err)
	}
}

func TestRunFacesNoPartsAndNoFaces(t *testing.T) {
	host := &fakeHost{noParts: true}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "p.jpg", 100, 80)
	_, rec, err := runJob(t, m, []string{photo}, saveOpts())
	if err != nil || len(rec.outputs) != 1 {
		t.Fatal(err)
	}
	if g := host.plans[0].Glam; g.FaceData != "" || g.Parts != "" {
		t.Errorf("face data without a parts map: %+v", g)
	}
	// Zero faces is still a valid, cached answer.
	host = &fakeHost{faces: 0}
	m = moduleWithHost(t, host)
	if _, _, err := runJob(t, m, []string{photo}, saveOpts()); err != nil {
		t.Fatal(err)
	}
	if st, _ := m.FaceState(photo); st.State != "ready" || st.Faces != 0 {
		t.Errorf("state = %+v", st)
	}
}

func TestRunGrid(t *testing.T) {
	host := &fakeHost{faces: 1}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "grid me.jpg", 400, 300)
	o := DefaultOptions()
	o.Action = ActionGrid
	o.Amount = 0.5
	o.Grid = &Grid{Cols: 2, Labels: true, Amounts: []float64{1, 0.2, 0.3, 1.5}}
	for _, n := range []string{"A", "B", "C", "D"} {
		o.Grid.LooksJSON = append(o.Grid.LooksJSON, lookNamed(strings.ToLower(n), n+" look"))
	}
	job, rec, err := runJob(t, m, []string{photo}, o)
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.outputs) != 1 {
		t.Fatalf("outputs = %v", rec.outputs)
	}
	out := rec.outputs[0]
	if filepath.Dir(out) != filepath.Join(job.OutputDir, "Grids") || filepath.Base(out) != "grid me — look grid.jpg" {
		t.Errorf("output = %s", out)
	}
	tw, th := fitSize(400, 300, 1024)
	w, h := imageSize(t, out)
	if w != gridPad*2+2*tw+gridGap || h != gridPad*2+2*(th+gridLabelH)+gridGap {
		t.Errorf("grid size %dx%d (tile %dx%d)", w, h, tw, th)
	}
	if len(host.plans) != 4 || host.finds != 1 {
		t.Fatalf("renders %d, finds %d", len(host.plans), host.finds)
	}
	for i, p := range host.plans {
		if p.Glam.Amount != o.Grid.Amounts[i] || p.Width != tw || p.Height != th || !strings.Contains(p.Glam.LookJSON, `"name":"`+string(rune('A'+i))+` look"`) {
			t.Errorf("plan %d = %+v / %+v", i, p.Glam, p)
		}
	}
	if rec.lineage[out][0] != photo {
		t.Errorf("lineage = %v", rec.lineage[out])
	}
}

func TestRunCompare(t *testing.T) {
	host := &fakeHost{}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "c.jpg", 300, 200)
	for layout, wantW := range map[string]int{"side": 300*2 + compareGap, "split": 300} {
		o := saveOpts()
		o.Action, o.Compare = ActionCompare, &Compare{Layout: layout}
		_, rec, err := runJob(t, m, []string{photo}, o)
		if err != nil || len(rec.outputs) != 1 {
			t.Fatalf("%s: %v", layout, err)
		}
		if w, h := imageSize(t, rec.outputs[0]); w != wantW || h != 200 {
			t.Errorf("%s size %dx%d", layout, w, h)
		}
		if !strings.HasPrefix(filepath.Base(rec.outputs[0]), "c — Test look") {
			t.Errorf("name %s", rec.outputs[0])
		}
	}
	if p := host.plans[0]; p.Still.Format != "png" || p.Width != 300 {
		t.Errorf("plan = %+v", p.Still)
	}
}

func TestRunStrip(t *testing.T) {
	host := &fakeHost{faces: 1}
	m := moduleWithHost(t, host)
	dir := t.TempDir()
	var photos []string
	for _, n := range []string{"a.jpg", "b.jpg", "c.jpg"} {
		photos = append(photos, writePhoto(t, dir, n, 240, 320))
	}
	origNow := nowFn
	nowFn = func() time.Time { return time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC) }
	t.Cleanup(func() { nowFn = origNow })
	o := saveOpts()
	o.Action, o.Strip = ActionStrip, &Strip{Text: "Us {date}"}
	_, rec, err := runJob(t, m, photos, o)
	if err != nil || len(rec.outputs) != 1 {
		t.Fatalf("strip: %v %v", err, rec.outputs)
	}
	out := rec.outputs[0]
	if filepath.Base(out) != "Photo strip 2026-12-07.jpg" {
		t.Errorf("name %s", out)
	}
	if w, h := imageSize(t, out); w != StripW || h != StripH {
		t.Errorf("strip %dx%d", w, h)
	}
	if len(host.plans) != 3 || len(rec.lineage[out]) != 3 || host.finds != 3 {
		t.Errorf("renders %d lineage %v finds %d", len(host.plans), rec.lineage[out], host.finds)
	}
}

func TestMoveArgv(t *testing.T) {
	got := moveMuxArgs("/t/stream.h264", "h264", 120, 4, "move.mp4")
	want := []string{"-hide_banner", "-y", "-nostdin", "-loglevel", "error", "-f", "h264", "-framerate", "30", "-i", "/t/stream.h264",
		"-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-an", "-t", "4.000", "-movflags", "+faststart", "move.mp4"}
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("mux args\n got %v\nwant %v", got, want)
	}
	if a := moveMuxArgs("s", "mjpeg", 0, 3, "o.mp4"); a[6] != "mjpeg" || a[len(a)-4] != "3.000" {
		t.Errorf("mjpeg/no frames args = %v", a)
	}
	gif := strings.Join(moveGIFArgs("move.mp4", "move.gif"), " ")
	for _, frag := range []string{"-i move.mp4", "palettegen", "paletteuse", "fps=15", "scale=480:-2", "-loop 0", "move.gif"} {
		if !strings.Contains(gif, frag) {
			t.Errorf("gif args %q lack %q", gif, frag)
		}
	}
	if strings.Contains(gif, `\`) || strings.Contains(gif, ":/") {
		t.Errorf("gif filter has a path: %q", gif)
	}
}

func TestRunMove(t *testing.T) {
	host := &fakeHost{faces: 1}
	m := moduleWithHost(t, host)
	photo := writePhoto(t, t.TempDir(), "mv.jpg", 2000, 1000)
	logFile := filepath.Join(t.TempDir(), "ffmpeg.log")
	t.Setenv("GLAM_FAKE_FFMPEG", "1")
	t.Setenv("GLAM_ARGS_LOG", logFile)
	o := saveOpts()
	o.Action, o.Move = ActionMove, &Move{Seconds: 5, GIF: true}
	job, rec, err := runJob(t, m, []string{photo}, o)
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.outputs) != 2 {
		t.Fatalf("outputs = %v", rec.outputs)
	}
	mp4, gif := rec.outputs[0], rec.outputs[1]
	if filepath.Dir(mp4) != filepath.Join(job.OutputDir, "Moving") || filepath.Base(mp4) != "mv — Test look.mp4" || filepath.Base(gif) != "mv — Test look.gif" {
		t.Errorf("outputs = %v", rec.outputs)
	}
	for _, p := range rec.outputs {
		if fi, err := os.Stat(p); err != nil || fi.Size() == 0 {
			t.Errorf("%s missing", p)
		}
		if rec.lineage[p][0] != photo {
			t.Errorf("lineage %s = %v", p, rec.lineage[p])
		}
	}
	p := host.plans[0]
	if p.Still != nil || p.Glam == nil || p.Width != 1080 || p.Height != 540 || p.FPS != 30 || p.EndMs != 5000 {
		t.Fatalf("stream plan = %+v", p)
	}
	logged, _ := os.ReadFile(logFile)
	lines := strings.Split(strings.TrimSpace(string(logged)), "\n")
	if len(lines) != 2 {
		t.Fatalf("ffmpeg ran %d times: %q", len(lines), logged)
	}
	first := strings.Split(lines[0], "\x1f")
	if first[len(first)-1] != "move.mp4" || !slicesContains(first, "libx264") || !slicesContains(first, "5.000") {
		t.Errorf("first ffmpeg call = %v", first)
	}
	second := strings.Split(lines[1], "\x1f")
	if second[len(second)-1] != "move.gif" || !slicesContains(second, "move.mp4") {
		t.Errorf("second ffmpeg call = %v", second)
	}
	// Without a GIF only the video is made; an FFmpeg failure is a clean error.
	o.Move.GIF = false
	_, rec, err = runJob(t, m, []string{photo}, o)
	if err != nil || len(rec.outputs) != 1 {
		t.Fatalf("no gif: %v %v", err, rec.outputs)
	}
	orig := runFFmpegFn
	runFFmpegFn = func(context.Context, string, []string, string) error { return errors.New("encoder exploded") }
	t.Cleanup(func() { runFFmpegFn = orig })
	if _, _, err := runJob(t, m, []string{photo}, o); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeToolFailed {
		t.Errorf("ffmpeg failure = %v", err)
	}
}

func TestRunMoveNeedsFFmpeg(t *testing.T) {
	m := moduleWithHost(t, &fakeHost{})
	photo := writePhoto(t, t.TempDir(), "mv.jpg", 200, 100)
	o := saveOpts()
	o.Action, o.Move = ActionMove, &Move{Seconds: 3}
	job, _ := newJob(t, []string{photo}, o)
	job2 := core.NewJobContext(*job, core.JobHooks{}) // no tools at all
	if err := m.Run(context.Background(), job2); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeDependencyMissing {
		t.Errorf("err = %v", err)
	}
}

func TestRunRejectsBadJobs(t *testing.T) {
	m := moduleWithHost(t, &fakeHost{})
	photo := writePhoto(t, t.TempDir(), "p.jpg", 100, 80)
	if _, _, err := runJob(t, m, []string{filepath.Join(t.TempDir(), "gone.jpg")}, saveOpts()); core.AsAppError(err) == nil {
		t.Error("missing photo accepted")
	}
	if _, _, err := runJob(t, m, []string{photo}, DefaultOptions()); core.AsAppError(err) == nil {
		t.Error("no look accepted")
	}
	small := writePhoto(t, t.TempDir(), "s.jpg", 40, 40)
	if _, _, err := runJob(t, m, []string{small}, saveOpts()); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeValidation {
		t.Errorf("tiny photo = %v", err)
	}
}

func slicesContains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}
