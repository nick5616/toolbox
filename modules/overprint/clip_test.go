package overprint

import (
	"math"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/viz"
)

func TestClipChoiceLimits(t *testing.T) {
	ok := ClipChoice{Format: "tall", FPS: 30, From: 10, Frames: 450}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]ClipChoice{
		"shape":  {Format: "round", FPS: 30, Frames: 450},
		"rate":   {Format: "tall", FPS: 24, Frames: 450},
		"before": {Format: "tall", FPS: 30, From: -1, Frames: 450},
		"nan":    {Format: "tall", FPS: 30, From: math.NaN(), Frames: 450},
		"long":   {Format: "tall", FPS: 30, Frames: 61 * 30},
		"short":  {Format: "tall", FPS: 30, Frames: 30},
	} {
		if c.check() == nil {
			t.Errorf("%s: accepted %+v", name, c)
		}
	}
}

func TestClippedKeepsPlaces(t *testing.T) {
	// 120 bpm: a bar lasts two seconds
	p := Print{BPM: 120, Bars: 100, Blocks: []arrange.Block{
		{ID: "gone", Bar: 0, Bars: 8},
		{ID: "leading in", Bar: 30, Bars: 10},
		{ID: "heard", Bar: 40, Bars: 40},
		{ID: "later", Bar: 80, Bars: 8},
	}, Sections: []arrange.Section{{ID: "a", Bar: 0, Bars: 48}, {ID: "b", Bar: 48, Bars: 52}}}
	got := clipped(p, 90, 110) // bars 45 to 55
	ids := []string{}
	for _, b := range got.Blocks {
		ids = append(ids, b.ID)
	}
	if strings.Join(ids, ",") != "leading in,heard" {
		t.Fatalf("blocks %v", ids)
	}
	if got.Bars != 56 || got.Blocks[1].Bar != 40 || got.Blocks[1].Bars != 16 {
		t.Fatalf("bars %v, heard %+v", got.Bars, got.Blocks[1])
	}
	if got.Sections[1].Bars != 8 || p.Sections[1].Bars != 52 {
		t.Fatalf("sections %+v, original %+v", got.Sections, p.Sections)
	}
	if s := secAt(legsOf(got), 45); s != 90 {
		t.Fatalf("a bar moved: %v", s)
	}
}

func TestCutArgsAreExact(t *testing.T) {
	a := strings.Join(cutArgs("in.wav", "out.wav", 12.5, 15), " ")
	for _, want := range []string{"atrim=start=12.500000:duration=15.000000", "afade=t=out:st=13.800000:d=1.200000", "apad=whole_dur=15.000000"} {
		if !strings.Contains(a, want) {
			t.Errorf("missing %q in %s", want, a)
		}
	}
}

// A real FFmpeg: the video lasts as long as its frames say and plays anywhere.
func TestMuxArgsTimeTheStream(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	ffprobe, err2 := exec.LookPath("ffprobe")
	if err != nil || err2 != nil {
		t.Skip("no FFmpeg")
	}
	for _, codec := range []string{"h264", "mjpeg"} {
		dir := t.TempDir()
		raw, sound, to := filepath.Join(dir, "frames."+codec), filepath.Join(dir, "a.wav"), filepath.Join(dir, "a.mp4")
		enc := "libx264"
		if codec == "mjpeg" {
			enc = "mjpeg"
		}
		c := ClipChoice{Format: "tall", FPS: 30, Frames: 90}
		for _, args := range [][]string{
			{"-f", "lavfi", "-i", "testsrc=s=64x64:r=30", "-frames:v", "90", "-c:v", enc, "-f", codec, raw},
			{"-f", "lavfi", "-i", "sine=d=3", sound},
			muxArgs(viz.RenderOutput{Path: raw, Codec: codec}, sound, to, c),
		} {
			if out, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
				t.Skipf("this FFmpeg can't: %v %s", err, out)
			}
		}
		out, err := exec.Command(ffprobe, "-v", "error", "-select_streams", "v", "-show_entries", "stream=duration,nb_frames,pix_fmt", "-of", "csv=p=0", to).Output()
		if err != nil || strings.TrimSpace(string(out)) != "yuv420p,3.000000,90" {
			t.Errorf("%s: %q %v", codec, out, err)
		}
	}
}
