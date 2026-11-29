//go:build integration

package flipbook

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image/color"
	"image/gif"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/deps"
)

const defaultFFDir = `C:\Users\nickb\repos\toolbox\.dev\p5-research\packs\smoke\bin\ffmpeg`

func realFF(t *testing.T) (ffmpeg, ffprobe string) {
	t.Helper()
	dir := os.Getenv("TOOLBOX_FFMPEG_DIR")
	if dir == "" {
		dir = defaultFFDir
	}
	ffmpeg, ffprobe = filepath.Join(dir, "ffmpeg.exe"), filepath.Join(dir, "ffprobe.exe")
	if _, err := os.Stat(ffmpeg); err != nil {
		p1, e1 := exec.LookPath("ffmpeg")
		p2, e2 := exec.LookPath("ffprobe")
		if e1 != nil || e2 != nil {
			t.Skip("no FFmpeg available")
		}
		return p1, p2
	}
	return ffmpeg, ffprobe
}

// colourful makes a flipbook whose frames are solid, very different papers, so
// a decoded video shows exactly which frame is on screen at each output frame.
func colourful(t *testing.T, fps int, holds []int) (*Module, string) {
	t.Helper()
	m, _ := testModule(t)
	d, err := NewDocSized(64, 64, fps, "#ffffff")
	if err != nil {
		t.Fatal(err)
	}
	palette := []string{"#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#000000", "#808080"}
	d.Frames = nil
	for i, h := range holds {
		d.Frames = append(d.Frames, FlipFrame{ID: fmt.Sprintf("fffffff%d", i), Hold: h, Paper: palette[i%len(palette)], Inked: []string{}})
	}
	id, err := m.createProject(bg(), "Colours", d)
	if err != nil {
		t.Fatal(err)
	}
	return m, id
}

// decodedRuns decodes the video to one pixel per output frame and returns the
// run length of each distinct colour in order.
func decodedRuns(t *testing.T, ffmpeg, video string) []int {
	t.Helper()
	cmd := exec.Command(ffmpeg, "-v", "error", "-i", video, "-vf", "scale=1:1:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var runs []int
	var prev [3]int
	for i := 0; i+3 <= len(out); i += 3 {
		cur := [3]int{int(out[i]), int(out[i+1]), int(out[i+2])}
		if len(runs) > 0 {
			d := 0
			for k := range cur {
				if x := cur[k] - prev[k]; x < 0 {
					d -= x
				} else {
					d += x
				}
			}
			if d < 90 {
				runs[len(runs)-1]++
				continue
			}
		}
		runs = append(runs, 1)
		prev = cur
	}
	return runs
}

// The spike-(d) recipe makes every frame last exactly its hold, at every speed.
func TestRealMP4FrameTiming(t *testing.T) {
	ffmpeg, _ := realFF(t)
	for _, fps := range SpeedSteps {
		holds := []int{1, 2, 1, 3, 1, 1, 2, 4}
		m, id := colourful(t, fps, holds)
		o := DefaultExportOptions()
		o.Sound, o.Scale = false, 1
		job, rec := newJobCtx(t, nil, JobOptions{Action: ActionExport, Project: id, Export: &o}, map[string]string{deps.FFmpeg: ffmpeg})
		if err := m.Run(bg(), job); err != nil {
			t.Fatalf("%d fps: %v", fps, err)
		}
		per := OutputFramesPerTick(fps)
		runs := decodedRuns(t, ffmpeg, rec.Outputs[0])
		if len(runs) != len(holds) {
			t.Errorf("%d fps: %d runs %v, want %d", fps, len(runs), runs, len(holds))
			continue
		}
		for i, h := range holds {
			if runs[i] != h*per {
				t.Errorf("%d fps: frame %d lasts %d output frames, want %d (runs %v)", fps, i, runs[i], h*per, runs)
				break
			}
		}
	}
}

func TestRealMP4LoopsAndAudio(t *testing.T) {
	ffmpeg, ffprobe := realFF(t)
	m, id := colourful(t, 8, []int{2, 2, 4})
	s, err := m.saveSound(bg(), id, "pop", SoundKit, "pop", "", b64(wavBytes(1, 300)))
	if err != nil {
		t.Fatal(err)
	}
	song := filepath.Join(t.TempDir(), "song.wav")
	_ = os.WriteFile(song, wavBytes(2, 5000), 0o644)
	mu, err := m.setMusic(bg(), id, song)
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := m.loadDoc(bg(), id)
	doc.Sounds = []FlipSound{s}
	doc.Cues = []FlipCue{
		{ID: "ccccccc1", Lane: 0, Frame: doc.Frames[0].ID, Sound: s.ID, Gain: -3},
		{ID: "ccccccc2", Lane: 0, Frame: doc.Frames[1].ID, Sound: s.ID, Gain: 3},
		{ID: "ccccccc3", Lane: 1, Frame: doc.Frames[2].ID, Sound: s.ID},
	}
	doc.Music = &mu
	if err := m.saveDoc(bg(), id, "Colours", doc); err != nil {
		t.Fatal(err)
	}
	o := DefaultExportOptions()
	o.Loops, o.Scale = 3, 1
	job, rec := newJobCtx(t, nil, JobOptions{Action: ActionExport, Project: id, Export: &o}, map[string]string{deps.FFmpeg: ffmpeg})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(ffprobe, "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", rec.Outputs[0]).Output()
	if err != nil {
		t.Fatal(err)
	}
	var probe struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			Duration  string `json:"duration"`
		} `json:"streams"`
	}
	_ = json.Unmarshal(out, &probe)
	kinds := []string{}
	for _, s := range probe.Streams {
		kinds = append(kinds, s.CodecType)
	}
	if !bytes.Contains([]byte(strings.Join(kinds, ",")), []byte("audio")) || !bytes.Contains([]byte(strings.Join(kinds, ",")), []byte("video")) {
		t.Fatalf("streams %v", kinds)
	}
	// 8 ticks at 8 fps = 1 s, three loops = 3 s.
	for _, s := range probe.Streams {
		var d float64
		_, _ = fmt.Sscanf(s.Duration, "%f", &d)
		if d < 2.9 || d > 3.2 {
			t.Errorf("%s lasts %v s, want about 3", s.CodecType, s.Duration)
		}
	}
}

func TestRealGIFWithPhotosKeepsExactDelays(t *testing.T) {
	ffmpeg, _ := realFF(t)
	m, id := colourful(t, 8, []int{1, 2, 1})
	doc, _ := m.loadDoc(bg(), id)
	for i := range doc.Frames {
		pid := NewID()
		_ = os.MkdirAll(filepath.Join(m.docs.Dir(id), "photos"), 0o755)
		writeJPEG(t, photoPath(m.docs.Dir(id), pid), 64, 64, color.RGBA{uint8(60 * i), 80, 200, 255}, 1)
		doc.Frames[i].Photo = pid
	}
	if err := m.saveDoc(bg(), id, "Colours", doc); err != nil {
		t.Fatal(err)
	}
	o := DefaultExportOptions()
	o.Format, o.Scale = FormatGIF, 2
	job, rec := newJobCtx(t, nil, JobOptions{Action: ActionExport, Project: id, Export: &o}, map[string]string{deps.FFmpeg: ffmpeg})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(rec.Outputs[0])
	g, err := gif.DecodeAll(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	want := GIFDelaysCs([]int{1, 2, 1}, 8)
	if len(g.Delay) != 3 || g.Delay[0] != want[0] || g.Delay[1] != want[1] || g.Delay[2] != want[2] {
		t.Errorf("delays %v, want %v", g.Delay, want)
	}
	if g.Config.Width != 128 {
		t.Errorf("width %d", g.Config.Width)
	}
}

func TestRealVideoImport(t *testing.T) {
	ffmpeg, ffprobe := realFF(t)
	clip := filepath.Join(t.TempDir(), "clip.mp4")
	if out, err := exec.Command(ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=4",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", clip).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	m, _ := testModule(t)
	d, _ := NewDocSized(64, 64, 8, "#ffffff")
	id, _ := m.createProject(bg(), "From video", d)
	o := ImportVideoOptions{StartMs: 1000, EndMs: 3000, Every: 2, As: AsPhoto}
	job, _ := newJobCtx(t, []string{clip}, JobOptions{Action: ActionImportVideo, Project: id, Video: &o},
		map[string]string{deps.FFmpeg: ffmpeg, deps.FFprobe: ffprobe})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	res, _ := m.keptResult("job1")
	// 2 s at 8 fps / 2 = 4 fps -> 8 frames (the encoder may add or drop one at the ends).
	if len(res.Frames) < 7 || len(res.Frames) > 9 {
		t.Errorf("%d frames from a 2 s range at 4 fps", len(res.Frames))
	}
	for _, f := range res.Frames {
		img, err := readPhoto(photoPath(m.docs.Dir(id), f.PhotoID))
		if err != nil || img.Bounds().Dx() != 64 || img.Bounds().Dy() != 64 {
			t.Fatalf("%v %v", err, img)
		}
	}
}
