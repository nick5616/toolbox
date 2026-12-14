package workbench

import (
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestFrameSize(t *testing.T) {
	for _, c := range []struct{ pw, ph, w, wantW, wantH int }{
		{4000, 3000, 720, 720, 540},
		{3000, 4000, 721, 720, 960},
		{1, 1, 240, 240, 240},
		{100000, 1, 240, 240, 2},
	} {
		w, h := frameSize(c.pw, c.ph, c.w)
		if w != c.wantW || h != c.wantH || w%2 != 0 || h%2 != 0 {
			t.Errorf("frameSize(%d,%d,%d) = %d×%d, want %d×%d", c.pw, c.ph, c.w, w, h, c.wantW, c.wantH)
		}
	}
}

func TestCheckTimelapse(t *testing.T) {
	ok := DefaultTimelapseOptions()
	if err := checkTimelapse(ok); err != nil {
		t.Fatal(err)
	}
	for name, mut := range map[string]func(*TimelapseOptions){
		"format": func(o *TimelapseOptions) { o.Format = "avi" },
		"fps lo": func(o *TimelapseOptions) { o.FPS = 0 },
		"fps hi": func(o *TimelapseOptions) { o.FPS = 31 },
		"w lo":   func(o *TimelapseOptions) { o.Width = 100 },
		"w hi":   func(o *TimelapseOptions) { o.Width = 4000 },
	} {
		o := ok
		mut(&o)
		if checkTimelapse(o) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestTimelapseArgs(t *testing.T) {
	gif := timelapseArgs(TimelapseOptions{Format: FormatGIF, FPS: 8}, "out.gif")
	if !slices.Contains(gif, "-filter_complex") || gif[len(gif)-1] != "out.gif" || !slices.Contains(gif, "f%04d.png") {
		t.Errorf("gif args = %v", gif)
	}
	mp4 := timelapseArgs(TimelapseOptions{Format: FormatMP4, FPS: 8}, "out.mp4")
	if !slices.Contains(mp4, "yuv420p") || !slices.Contains(mp4, "libx264") {
		t.Errorf("mp4 args = %v", mp4)
	}
}

func TestWriteFrameFitsPicture(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 40, 10))
	for y := 0; y < 10; y++ {
		for x := 0; x < 40; x++ {
			src.Set(x, y, color.NRGBA{255, 0, 0, 255})
		}
	}
	path := filepath.Join(t.TempDir(), "f.png")
	if err := writeFrame(path, src, 20, 20); err != nil {
		t.Fatal(err)
	}
	f, _ := os.Open(path)
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil || img.Bounds().Dx() != 20 || img.Bounds().Dy() != 20 {
		t.Fatalf("frame = %v %v", img, err)
	}
	if r, _, _, _ := img.At(10, 10).RGBA(); r == 0 {
		t.Error("the picture isn't in the middle")
	}
	if r, _, _, a := img.At(10, 1).RGBA(); r != 0 || a == 0 {
		t.Error("the bars should be opaque black")
	}
}

func TestReadPictureDecodesJPEG(t *testing.T) {
	p := filepath.Join(t.TempDir(), "a.jpg")
	f, _ := os.Create(p)
	_ = jpeg.Encode(f, image.NewNRGBA(image.Rect(0, 0, 8, 6)), nil)
	f.Close()
	img, err := readPicture(context.Background(), p)
	if err != nil || img.Bounds().Dx() != 8 {
		t.Fatalf("%v %v", img, err)
	}
	bad := filepath.Join(t.TempDir(), "b.jpg")
	_ = os.WriteFile(bad, []byte("nope"), 0o644)
	if _, err := readPicture(context.Background(), bad); err == nil {
		t.Error("a broken picture was accepted")
	}
}

func TestMakeTimelapseNeedsPictures(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	if _, err := f.m.MakeTimelapse(ctx, p.ID, DefaultTimelapseOptions()); err == nil {
		t.Error("no jobs service: should fail")
	}
	tm := &TimelapseModule{m: f.m}
	raw, _ := json.Marshal(DefaultTimelapseOptions())
	if err := tm.Validate([]string{"a.jpg"}, raw); err == nil {
		t.Error("one picture accepted")
	}
	if err := tm.Validate([]string{"a.jpg", "b.jpg"}, raw); err != nil {
		t.Error(err)
	}
}
