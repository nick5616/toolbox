package flipbook

import (
	"bytes"
	"image"
	"image/color"
	"image/gif"
	"reflect"
	"strings"
	"testing"
)

func TestConcatList(t *testing.T) {
	got := ConcatList([]string{"f0001.png", "f0002.png", "f0003.png"}, []int{1, 2, 1}, 8, 1)
	want := `ffconcat version 1.0
file 'f0001.png'
option framerate 1000
duration 0.125000
file 'f0002.png'
option framerate 1000
duration 0.250000
file 'f0003.png'
option framerate 1000
duration 0.125000
file 'f0003.png'
option framerate 1000
`
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
	// Loops repeat the list; the last file is still repeated once at the end.
	two := ConcatList([]string{"a.png", "b.png"}, []int{3, 1}, 3, 2)
	if n := strings.Count(two, "file '"); n != 5 {
		t.Errorf("2 loops of 2 frames + the repeat = 5 files, got %d", n)
	}
	if n, f := strings.Count(two, "option framerate 1000"), strings.Count(two, "file '"); n != f {
		t.Errorf("every file needs the option: %d vs %d", n, f)
	}
	if !strings.HasSuffix(two, "file 'b.png'\noption framerate 1000\n") {
		t.Errorf("tail: %q", two)
	}
	// Names are plain relative names: nothing a Windows path would add.
	if strings.ContainsAny(got, `\`) || strings.Contains(got, ":/") {
		t.Error("paths in the list")
	}
	if TotalSeconds([]int{1, 2, 1}, 8, 3) != "1.500000" {
		t.Errorf("total %s", TotalSeconds([]int{1, 2, 1}, 8, 3))
	}
}

func TestPadSizeAndAutoScale(t *testing.T) {
	cases := []struct {
		w, h  int
		shape string
		pw    int
		ph    int
	}{
		{640, 480, "", 640, 480},
		{640, 480, "16:9", 854, 480}, // 853.3 -> 854 (even)
		{640, 360, "16:9", 640, 360},
		{480, 480, "16:9", 854, 480},
		{360, 640, "9:16", 360, 640},
		{640, 480, "9:16", 640, 1138}, // 1137.8 -> 1138
		{640, 480, "1:1", 640, 640},
		{320, 240, "1:1", 320, 320},
	}
	for _, c := range cases {
		if pw, ph := PadSize(c.w, c.h, c.shape); pw != c.pw || ph != c.ph {
			t.Errorf("%dx%d %q = %dx%d, want %dx%d", c.w, c.h, c.shape, pw, ph, c.pw, c.ph)
		}
	}
	for _, c := range []struct{ w, h, mp4, gif int }{
		{320, 240, 4, 2}, {640, 480, 2, 1}, {1920, 1080, 1, 1}, {64, 64, 16, 10}, {360, 640, 1, 1}, {1280, 720, 1, 1},
	} {
		if g := AutoScaleMP4(c.w, c.h); g != c.mp4 {
			t.Errorf("mp4 %dx%d = %d, want %d", c.w, c.h, g, c.mp4)
		}
		if g := AutoScaleGIF(c.w, c.h); g != c.gif {
			t.Errorf("gif %dx%d = %d, want %d", c.w, c.h, g, c.gif)
		}
	}
}

func TestMP4VideoFilterAndArgs(t *testing.T) {
	if got, want := MP4VideoFilter(24, 320, 240, 4, "", "#ffffff"), "fps=24:round=near,scale=iw*4:ih*4:flags=neighbor,format=yuv420p"; got != want {
		t.Errorf("got %s", got)
	}
	// 1280x960 padded to 16:9: 1707x960 -> 1708 wide; the picture sits centred on an even offset.
	got := MP4VideoFilter(30, 320, 240, 4, "16:9", "#f6f1e3")
	if want := "fps=30:round=near,scale=iw*4:ih*4:flags=neighbor,pad=1708:960:214:0:color=0xf6f1e3,format=yuv420p"; got != want {
		t.Errorf("got %s", got)
	}
	// A shape the picture already has adds no pad.
	if got := MP4VideoFilter(24, 640, 360, 1, "16:9", "#ffffff"); strings.Contains(got, "pad=") {
		t.Errorf("needless pad: %s", got)
	}
	args := MP4VideoArgs("frames.ffconcat", "VF", "1.500000", "mix.m4a", false, "out.mp4")
	j := strings.Join(args, " ")
	for _, want := range []string{"-f concat", "-i frames.ffconcat", "-i mix.m4a", "-map 1:a:0 -c:a copy", "-vf VF", "-fps_mode cfr", "-crf 18", "-t 1.500000", "-map_metadata -1", "out.mp4"} {
		if !strings.Contains(j, want) {
			t.Errorf("missing %q in %s", want, j)
		}
	}
	if strings.Contains(j, "-tune animation") {
		t.Error("tune animation with photos")
	}
	silent := strings.Join(MP4VideoArgs("l", "VF", "1", "", true, "o.mp4"), " ")
	if !strings.Contains(silent, "-an") || !strings.Contains(silent, "-tune animation") || strings.Contains(silent, "-map 1:a") {
		t.Errorf("silent ink-only: %s", silent)
	}
}

func audioDoc() FlipDoc {
	d, _ := NewDocSized(64, 64, 8, "#ffffff")
	d.Frames = []FlipFrame{{ID: "aaaaaaa1", Hold: 2}, {ID: "aaaaaaa2", Hold: 2}, {ID: "aaaaaaa3", Hold: 4}}
	d.Sounds = []FlipSound{
		{ID: "sssssss1", Name: "boing", Kind: SoundKit, KitID: "boing", DurationMs: 1000},
		{ID: "sssssss2", Name: "pop", Kind: SoundKit, KitID: "pop", DurationMs: 100},
	}
	d.Cues = []FlipCue{
		{ID: "ccccccc1", Lane: 0, Frame: "aaaaaaa1", Sound: "sssssss1", Gain: 0},
		{ID: "ccccccc2", Lane: 0, Frame: "aaaaaaa2", Sound: "sssssss2", Gain: -6},
		{ID: "ccccccc3", Lane: 1, Frame: "aaaaaaa2", Sound: "sssssss1", Gain: 3.5},
	}
	return d
}

func soundPath(id string) string { return "sounds/" + id + ".wav" }

func TestPlanAudio(t *testing.T) {
	d := audioDoc()
	// 8 fps, holds 2,2,4: frame starts 0, 250, 500 ms.
	plan, err := PlanAudio(d, 0, 2, 1, soundPath, "")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(plan.Files, []string{"sounds/sssssss1.wav", "sounds/sssssss2.wav"}) {
		t.Errorf("files %v", plan.Files)
	}
	want := []AudioCue{
		{File: 0, AtMs: 0, GainDB: 0, CutMs: 250, Lane: 0},   // cut off by the next cue on lane 0
		{File: 1, AtMs: 250, GainDB: -6, CutMs: 0, Lane: 0},  // 100 ms sound ends before anything else on its lane
		{File: 0, AtMs: 250, GainDB: 3.5, CutMs: 0, Lane: 1}, // other lane: nothing cuts it
	}
	if !reflect.DeepEqual(plan.Cues, want) {
		t.Errorf("cues %+v", plan.Cues)
	}
	// Loops: cues repeat on each loop and the last cue of a lane is cut by the first of the next loop.
	two, err := PlanAudio(d, 0, 2, 2, soundPath, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(two.Cues) != 6 {
		t.Fatalf("2 loops -> %d cues", len(two.Cues))
	}
	if two.Cues[3].AtMs != 1000 || two.Cues[4].AtMs != 1250 || two.Cues[5].AtMs != 1250 {
		t.Errorf("loop 2 times %+v", two.Cues[3:])
	}
	// Sub-range: times are relative to the range's start, and the song starts where the range does.
	d.Music = &FlipMusic{File: "music/s.mp3", DurationMs: 60000, OffsetMs: 1000, Gain: -3}
	rng, err := PlanAudio(d, 1, 2, 1, soundPath, "C:/p/music/s.mp3")
	if err != nil {
		t.Fatal(err)
	}
	if len(rng.Cues) != 2 || rng.Cues[0].AtMs != 0 || rng.Music == nil || rng.Music.OffsetMs != 1250 || rng.Music.GainDB != -3 {
		t.Errorf("range %+v music %+v", rng.Cues, rng.Music)
	}
	// Two cues at the same time on a lane: the later one wins, the first is silenced.
	d.Cues = append(d.Cues, FlipCue{ID: "ccccccc4", Lane: 0, Frame: "aaaaaaa1", Sound: "sssssss2"})
	tie, _ := PlanAudio(d, 0, 2, 1, soundPath, "")
	atZero := 0
	for _, c := range tie.Cues {
		if c.Lane == 0 && c.AtMs == 0 {
			atZero++
		}
	}
	if atZero != 1 {
		t.Errorf("a lane plays one sound at a time: %d cues start at 0 (%+v)", atZero, tie.Cues)
	}
	// Too many cue instances is refused.
	d.Cues = nil
	for i := 0; i < 400; i++ {
		d.Cues = append(d.Cues, FlipCue{ID: NewID(), Lane: i % 4, Frame: "aaaaaaa1", Sound: "sssssss1"})
	}
	if _, err := PlanAudio(d, 0, 2, 20, soundPath, ""); err == nil {
		t.Error("8000 cue instances accepted")
	}
}

func TestBuildAudioGraph(t *testing.T) {
	d := audioDoc()
	plan, _ := PlanAudio(d, 0, 2, 1, soundPath, "")
	graph, label, err := BuildAudioGraph(plan)
	if err != nil {
		t.Fatal(err)
	}
	if label != "[aout]" {
		t.Errorf("label %s", label)
	}
	// Sound 0 has 2 cues (asplit=2), sound 1 has 1 (asplit=1).
	for _, want := range []string{
		"[0:a]asplit=2[s0_0][s0_1]",
		"[1:a]asplit=1[s1_0]",
		"[s0_0]atrim=end=0.250,adelay=0:all=1,volume=0dB,",
		"[s0_1]adelay=250:all=1,volume=3.5dB,",
		"[s1_0]adelay=250:all=1,volume=-6dB,",
		"[c0][c1][c2]amix=inputs=3:normalize=0:duration=longest,alimiter=limit=0.95[aout]",
	} {
		if !strings.Contains(graph, want) {
			t.Errorf("missing %q in\n%s", want, graph)
		}
	}
	if strings.Count(graph, "atrim") != 1 {
		t.Errorf("only the cut-off cue is trimmed:\n%s", graph)
	}
	// No Windows paths anywhere in a graph: file names live in -i args, not here.
	if strings.Contains(graph, `\`) || strings.Contains(graph, ".wav") || strings.Contains(graph, ":/") {
		t.Errorf("paths in the graph:\n%s", graph)
	}
	// With music: it joins the mix.
	d.Music = &FlipMusic{File: "music/s.mp3", DurationMs: 60000, OffsetMs: 2000, Gain: -9}
	withMusic, _ := PlanAudio(d, 0, 2, 1, soundPath, "C:\\Users\\me\\p\\music\\s.mp3")
	g2, _, err := BuildAudioGraph(withMusic)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"[2:a]atrim=start=2.000,asetpts=PTS-STARTPTS,volume=-9dB,", "[c0][c1][c2][mus]amix=inputs=4:normalize=0"} {
		if !strings.Contains(g2, want) {
			t.Errorf("missing %q in\n%s", want, g2)
		}
	}
	if strings.Contains(g2, `\`) {
		t.Error("the music path leaked into the graph")
	}
	// Music alone is a mix of one.
	only := AudioPlan{Files: []string{"m.mp3"}, Music: &AudioMusic{File: 0}}
	g3, _, err := BuildAudioGraph(only)
	if err != nil || !strings.Contains(g3, "[0:a]volume=0dB,") || !strings.Contains(g3, "amix=inputs=1") {
		t.Errorf("music only: %v\n%s", err, g3)
	}
	if _, _, err := BuildAudioGraph(AudioPlan{}); err == nil {
		t.Error("an empty plan should not build")
	}
	args := strings.Join(AudioMixArgs([]string{"a.wav", "b.wav"}, "audio.txt", "[aout]", "2.000000", "mix.m4a"), " ")
	for _, want := range []string{"-i a.wav", "-i b.wav", "-/filter_complex audio.txt", "-map [aout]", "-c:a aac -b:a 192k", "-t 2.000000", "mix.m4a"} {
		if !strings.Contains(args, want) {
			t.Errorf("missing %q in %s", want, args)
		}
	}
}

func TestGIFGraphAndArgs(t *testing.T) {
	g := GIFGraph(3)
	for _, want := range []string{"scale=iw*3:ih*3:flags=neighbor", "palettegen=stats_mode=diff", "paletteuse=dither=bayer:bayer_scale=3", "[out]"} {
		if !strings.Contains(g, want) {
			t.Errorf("missing %q in %s", want, g)
		}
	}
	if j := strings.Join(GIFArgs("gif.txt", true, "out.gif"), " "); !strings.Contains(j, "-loop 0") || !strings.Contains(j, "-/filter_complex gif.txt") || !strings.Contains(j, "f%04d.png") {
		t.Errorf("loop: %s", j)
	}
	if j := strings.Join(GIFArgs("gif.txt", false, "out.gif"), " "); !strings.Contains(j, "-loop -1") {
		t.Errorf("once: %s", j)
	}
}

func TestPatchGIFDelays(t *testing.T) {
	pal := color.Palette{color.RGBA{0, 0, 0, 255}, color.RGBA{255, 255, 255, 255}}
	g := &gif.GIF{LoopCount: 0}
	for i := 0; i < 4; i++ {
		img := image.NewPaletted(image.Rect(0, 0, 3, 3), pal)
		img.SetColorIndex(i%3, 0, 1)
		g.Image = append(g.Image, img)
		g.Delay = append(g.Delay, 10)
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, g); err != nil {
		t.Fatal(err)
	}
	patched, n := PatchGIFDelays(buf.Bytes(), []int{13, 25, 12, 300})
	if n != 4 {
		t.Fatalf("found %d frames", n)
	}
	back, err := gif.DecodeAll(bytes.NewReader(patched))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(back.Delay, []int{13, 25, 12, 300}) {
		t.Errorf("delays %v", back.Delay)
	}
	// The original bytes are untouched and garbage is left alone.
	if orig, _ := gif.DecodeAll(bytes.NewReader(buf.Bytes())); orig.Delay[0] != 10 {
		t.Error("patched in place")
	}
	if _, n := PatchGIFDelays([]byte("not a gif at all"), []int{1}); n != 0 {
		t.Error("garbage patched")
	}
}
