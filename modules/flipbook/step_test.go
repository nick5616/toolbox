package flipbook

import (
	"encoding/json"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/deps"
)

func stepFiles(t *testing.T, n int) []string {
	t.Helper()
	dir := t.TempDir()
	var out []string
	for i := 0; i < n; i++ {
		p := filepath.Join(dir, "pic"+string(rune('a'+i))+".jpg")
		writeJPEG(t, p, 40+i*8, 30, colorRed, 1)
		out = append(out, p)
	}
	return out
}

func runFiles(paths ...string) []core.RunFile {
	var fs []core.RunFile
	for _, p := range paths {
		fs = append(fs, core.RunFile{Path: p, Name: filepath.Base(p)})
	}
	return fs
}

func TestPrepareStepMergesIntoOneJob(t *testing.T) {
	m, _ := testModule(t)
	a := stepFiles(t, 4)
	req := core.StepRequest{
		Options: json.RawMessage(`{"fps":8,"name":"Day {n} stop-motion"}`),
		Items: []core.StepItem{
			{Index: 0, Files: runFiles(a[0], a[1]), Vars: map[string]string{"n": "3"}},
			{Index: 1, Files: runFiles(a[1], a[2], a[3]), Vars: map[string]string{"n": "4"}},
		},
	}
	jobs, err := m.PrepareStep(bg(), req)
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 {
		t.Fatalf("%d jobs, want one over every item", len(jobs))
	}
	if !reflect.DeepEqual(jobs[0].Inputs, a) {
		t.Errorf("inputs %v (duplicates dropped, order kept)", jobs[0].Inputs)
	}
	jo, ok := jobs[0].Options.(JobOptions)
	if !ok || jo.Action != ActionStep || jo.Step == nil || jo.Step.FPS != 8 || jo.Step.Name != "Day 3 stop-motion" {
		t.Fatalf("options %+v", jobs[0].Options)
	}
	raw, _ := json.Marshal(jo)
	if err := m.Validate(jobs[0].Inputs, raw); err != nil {
		t.Errorf("the prepared job doesn't validate: %v", err)
	}
	// An each-item request works too, and an empty name falls back.
	one, err := m.PrepareStep(bg(), core.StepRequest{Options: json.RawMessage(`{"name":"{missing}"}`), Item: core.StepItem{Files: runFiles(a[0])}})
	if err != nil || one[0].Options.(JobOptions).Step.Name != "Stop-motion" {
		t.Errorf("fallback name: %+v %v", one, err)
	}
	// Refusals.
	if _, err := m.PrepareStep(bg(), core.StepRequest{}); err == nil {
		t.Error("no files accepted")
	}
	txt := filepath.Join(t.TempDir(), "a.txt")
	_ = os.WriteFile(txt, []byte("x"), 0o644)
	if _, err := m.PrepareStep(bg(), core.StepRequest{Item: core.StepItem{Files: runFiles(txt)}}); err == nil {
		t.Error("a text file accepted")
	}
	if _, err := m.PrepareStep(bg(), core.StepRequest{Options: json.RawMessage(`{"overlay":"nope"}`), Item: core.StepItem{Files: runFiles(a[0])}}); err == nil {
		t.Error("a missing overlay accepted")
	}
	if _, err := m.PrepareStep(bg(), core.StepRequest{Options: json.RawMessage(`{"fps":7}`), Item: core.StepItem{Files: runFiles(a[0])}}); err == nil {
		t.Error("bad fps accepted")
	}
}

func TestStepOutputsRolesAndVars(t *testing.T) {
	m, _ := testModule(t)
	res, err := m.StepOutputs(core.Job{
		Outputs:    []core.Output{{ID: "o1", Path: "/lib/Flipbooks/Day.mp4", Name: "Day.mp4", Kind: core.KindVideo}},
		ResultJSON: `{"frames":24,"seconds":2.5}`,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Files) != 1 || res.Files[0].Role != RoleVideo || res.Files[0].OutputID != "o1" {
		t.Fatalf("%+v", res.Files)
	}
	if res.Vars["frames"] != "24" || res.Vars["seconds"] != "2.5" {
		t.Errorf("vars %v", res.Vars)
	}
	gif, _ := m.StepOutputs(core.Job{Outputs: []core.Output{{Path: "/x/a.GIF", Kind: core.KindImage}}, ResultJSON: `{"frames":3,"seconds":0.3333}`})
	if gif.Files[0].Role != RoleImage || gif.Files[0].Name != "a.GIF" || gif.Vars["seconds"] != "0.33" {
		t.Errorf("gif %+v %v", gif.Files, gif.Vars)
	}
	// No result yet: files only, no variables.
	if none, _ := m.StepOutputs(core.Job{}); len(none.Vars) != 0 || len(none.Files) != 0 {
		t.Errorf("%+v", none)
	}
	// Every variable DescribeStep promises is one StepOutputs can fill.
	info, _ := m.DescribeStep(nil)
	for _, v := range info.Vars {
		if _, ok := res.Vars[v.Name]; !ok {
			t.Errorf("var %s is never filled", v.Name)
		}
	}
}

func TestStepSizeAndPingPong(t *testing.T) {
	for _, c := range []struct {
		size   string
		first  core.Size
		w, h   int
		wantOK bool
	}{
		{"hd", core.Size{}, 1280, 720, true},
		{"pocket", core.Size{}, 320, 240, true},
		{"source", core.Size{W: 801, H: 601}, 800, 600, true},
		{"source", core.Size{W: 4000, H: 3000}, 1440, 1080, true},
		{"source", core.Size{W: 3000, H: 4000}, 810, 1080, true},
		{"source", core.Size{W: 20, H: 20}, 64, 64, true},
		{"source", core.Size{}, 0, 0, false},
		{"nope", core.Size{}, 0, 0, false},
	} {
		w, h, err := StepSize(c.size, c.first)
		if (err == nil) != c.wantOK || (c.wantOK && (w != c.w || h != c.h)) {
			t.Errorf("%s %+v = %dx%d %v, want %dx%d", c.size, c.first, w, h, err, c.w, c.h)
		}
	}
	if got := PingPong(4); !reflect.DeepEqual(got, []int{0, 1, 2, 3, 2, 1}) {
		t.Errorf("pingpong %v", got)
	}
	if got := PingPong(2); !reflect.DeepEqual(got, []int{0, 1}) {
		t.Errorf("pingpong 2 %v", got)
	}
}

func TestOverlayInkCoversNearestNeighbour(t *testing.T) {
	od, _ := NewDocSized(64, 64, 8, "#ffffff")
	od.Layers[1].Hidden = true // layer b
	layers := map[string]InkBitmap{
		"c": {W: 64, H: 64, Data: make([]byte, 64*64)},
		"b": {W: 64, H: 64, Data: make([]byte, 64*64)},
		"a": {W: 64, H: 64, Data: make([]byte, 64*64)},
	}
	layers["c"].Data[32*64+10] = 1 // dot at (10, 32), bottom layer
	layers["b"].Data[32*64+20] = 2 // hidden layer
	layers["a"].Data[32*64+10] = 3 // top layer replaces the bottom one there
	dst := image.NewRGBA(image.Rect(0, 0, 320, 240))
	for i := range dst.Pix {
		dst.Pix[i] = 7
	}
	overlayInk(dst, od, layers)
	// 64 x 64 covering 320 x 240: scale 5, centred (40 px cropped top and bottom).
	if c := pickColor(dst, 52, 122); c != hexRGB(od.Inks[2]) {
		t.Errorf("dot %v want %v", c, hexRGB(od.Inks[2]))
	}
	if c := pickColor(dst, 49, 122); c != [3]uint8{7, 7, 7} {
		t.Errorf("outside the dot: %v (the picture shows through)", c)
	}
	if c := pickColor(dst, 102, 122); c != [3]uint8{7, 7, 7} {
		t.Errorf("hidden layer drawn: %v", c)
	}
	if got := dst.Pix[3]; got != 7 {
		t.Errorf("untouched pixels changed")
	}
}

func fakeStepEnv(t *testing.T, frames, w, h int) string {
	t.Helper()
	logDir := useFakeFFmpeg(t)
	if frames > 0 {
		t.Setenv("FAKE_FF_FRAMES", itoa(frames))
		t.Setenv("FAKE_FF_W", itoa(w))
		t.Setenv("FAKE_FF_H", itoa(h))
	}
	return logDir
}

func itoa(n int) string { return strconv.Itoa(n) }

func TestRunStepMakesTheVideo(t *testing.T) {
	logDir := fakeStepEnv(t, 0, 0, 0)
	m, _ := testModule(t)
	pics := stepFiles(t, 3)
	hashes := []string{fileHash(t, pics[0]), fileHash(t, pics[1]), fileHash(t, pics[2])}
	o := DefaultStepOptions()
	o.Size, o.FPS, o.Hold, o.Loops, o.Name = "pocket", 12, 2, 2, "My step"
	job, rec := newJobCtx(t, pics, JobOptions{Action: ActionStep, Step: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	calls := readFakeCalls(t, logDir)
	if len(calls) != 1 || calls[0].Cwd != job.TempDir {
		t.Fatalf("calls %+v", calls)
	}
	a := strings.Join(calls[0].Args, " ")
	// MP4 rate for 12 fps is 24; 3 pictures x 2 ticks x 2 loops at 12 fps = 1 s.
	if !strings.Contains(a, "fps=24:round=near,scale=iw*4:ih*4:flags=neighbor") || !strings.Contains(a, "-t 1.000000") || strings.Contains(a, "-tune animation") || strings.Contains(a, "-i mix") {
		t.Errorf("args: %s", a)
	}
	list, _ := os.ReadFile(filepath.Join(job.TempDir, "frames.ffconcat"))
	if !strings.Contains(string(list), "duration 0.166667") || strings.Count(string(list), "file '") != 7 {
		t.Errorf("list:\n%s", list)
	}
	f, _ := os.Open(filepath.Join(job.TempDir, "f0001.png"))
	img, err := png.Decode(f)
	f.Close()
	if err != nil || img.Bounds().Dx() != 320 || img.Bounds().Dy() != 240 {
		t.Fatalf("frame: %v %v", err, img)
	}
	if len(rec.Outputs) != 1 || filepath.Base(rec.Outputs[0]) != "My step.mp4" {
		t.Fatalf("outputs %v", rec.Outputs)
	}
	if got := rec.lineageOf(rec.Outputs[0]); !reflect.DeepEqual(got, pics) {
		t.Errorf("lineage %v", got)
	}
	var res exportResult
	_ = json.Unmarshal(rec.Result, &res)
	if res.Frames != 6 || res.Seconds != 1 {
		t.Errorf("result %+v", res)
	}
	for i, p := range pics {
		if fileHash(t, p) != hashes[i] {
			t.Errorf("input %d was modified", i)
		}
	}
	// FFmpeg is needed for a video.
	job2, _ := newJobCtx(t, pics, JobOptions{Action: ActionStep, Step: &o}, nil)
	if err := m.Run(bg(), job2); !isCode(err, core.CodeDependencyMissing) {
		t.Errorf("no ffmpeg: %v", err)
	}
}

func TestRunStepSortPingPongAndOverlay(t *testing.T) {
	logDir := fakeStepEnv(t, 0, 0, 0)
	m, ovID, _, ovDir := inkedProject(t)
	_ = ovDir
	pics := stepFiles(t, 3) // pica, picb, picc
	o := DefaultStepOptions()
	o.Size, o.Sort, o.PingPong, o.Overlay, o.Format = "pocket", SortInput, true, ovID, FormatGIF
	// Given order reversed: the first picture is picc.
	given := []string{pics[2], pics[0], pics[1]}
	job, rec := newJobCtx(t, given, JobOptions{Action: ActionStep, Step: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	// 3 pictures ping-pong into 4 frames: 1 2 3 2.
	n := 0
	for i := 0; i < 8; i++ {
		if exists(filepath.Join(job.TempDir, FrameFileName(i))) {
			n++
		}
	}
	if n != 4 {
		t.Fatalf("%d frames, want 4", n)
	}
	a := strings.Join(readFakeCalls(t, logDir)[0].Args, " ")
	if !strings.Contains(a, "-/filter_complex gif.txt") || !strings.Contains(a, "-loop 0") {
		t.Errorf("gif args: %s", a)
	}
	if len(rec.Outputs) != 1 || filepath.Ext(rec.Outputs[0]) != ".gif" {
		t.Errorf("outputs %v", rec.Outputs)
	}
}

// The overlay's dot lands where the maths says in the finished frame.
func TestRunStepOverlayLandsOnThePicture(t *testing.T) {
	fakeStepEnv(t, 0, 0, 0)
	m, ovID, doc, dir := testProject(t)
	// A dot well inside: overlay (10, 32) with ink 3 on layer a on every frame.
	for _, f := range doc.Frames {
		saveInk(t, m, ovID, f.ID, "a", inkBytes(t, 64, 64, map[[2]int]byte{{10, 32}: 3}))
	}
	for i := range doc.Frames {
		doc.Frames[i].Inked = []string{"a"}
	}
	if err := m.saveDoc(bg(), ovID, "Overlay", doc); err != nil {
		t.Fatal(err)
	}
	_ = dir
	pics := stepFiles(t, 4) // 4 pictures over 3 overlay frames: the cycle wraps
	o := DefaultStepOptions()
	o.Size, o.Overlay = "pocket", ovID
	job, _ := newJobCtx(t, pics, JobOptions{Action: ActionStep, Step: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	want := hexRGB(doc.Inks[2])
	for i := 0; i < 4; i++ {
		f, _ := os.Open(filepath.Join(job.TempDir, FrameFileName(i)))
		img, err := png.Decode(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		// Overlay x 10 -> 50..54, overlay y 32 -> 160-40=120..124.
		if c := pickColor(img, 52, 122); c != want {
			t.Errorf("frame %d dot %v want %v", i, c, want)
		}
		if c := pickColor(img, 60, 122); c == want {
			t.Errorf("frame %d: the dot is too wide", i)
		}
	}
}

func TestRunStepVideoInput(t *testing.T) {
	logDir := fakeStepEnv(t, 3, 320, 240)
	m, _ := testModule(t)
	video := filepath.Join(t.TempDir(), "clip.mp4")
	_ = os.WriteFile(video, []byte("pretend"), 0o644)
	pic := stepFiles(t, 1)[0]
	o := DefaultStepOptions()
	o.Size, o.Sort = "pocket", SortInput
	job, rec := newJobCtx(t, []string{pic, video}, JobOptions{Action: ActionStep, Step: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	calls := readFakeCalls(t, logDir)
	if len(calls) != 2 {
		t.Fatalf("%d runs (one to cut the video, one to encode)", len(calls))
	}
	if !strings.HasSuffix(filepath.ToSlash(calls[0].Cwd), "/v1") || !strings.Contains(strings.Join(calls[0].Args, " "), "fps=12,scale=320:240") {
		t.Errorf("cut run: %+v", calls[0])
	}
	if calls[1].Cwd != job.TempDir {
		t.Errorf("encode cwd %q", calls[1].Cwd)
	}
	list, _ := os.ReadFile(filepath.Join(job.TempDir, "frames.ffconcat"))
	if n := strings.Count(string(list), "file '"); n != 5 { // 1 picture + 3 video frames + the repeat
		t.Errorf("%d files:\n%s", n, list)
	}
	var res exportResult
	_ = json.Unmarshal(rec.Result, &res)
	if res.Frames != 4 {
		t.Errorf("frames %d", res.Frames)
	}
}
