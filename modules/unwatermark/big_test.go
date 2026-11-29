package unwatermark

import (
	"image"
	"os"
	"path/filepath"
	"testing"
	"time"

	"toolbox/core/contactsheet/fixture"
)

// TestPreviewSpeedOn24MP times a preview of a 6000×4000 JPEG (the goal is
// under 1.5 s). Skipped with -short: the picture takes a few seconds to make.
func TestPreviewSpeedOn24MP(t *testing.T) {
	if testing.Short() {
		t.Skip("makes a 24 MP picture")
	}
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 24, 600, 400, box, 0.4)
	m := newModule(t)
	ref := learned(t, m, b)

	// A 24 MP picture from a small photo, scaled up and marked at ×10.
	small := fixture.Photo(5, 600, 400)
	big := image.NewRGBA(image.Rect(0, 0, 6000, 4000))
	for y := 0; y < 4000; y++ {
		for x := 0; x < 6000; x++ {
			o := small.PixOffset(x/10, y/10)
			copy(big.Pix[big.PixOffset(x, y):], small.Pix[o:o+4])
		}
	}
	logo := fixture.Logo(1600, 1000)
	fixture.Composite(big, logo, image.Rect(2200, 1500, 3800, 2500), 0.4)
	p := filepath.Join(t.TempDir(), "24mp.jpg")
	if err := os.WriteFile(p, fixture.JPEG(big, 90), 0o644); err != nil {
		t.Fatal(err)
	}
	opts := DefaultOptions()
	opts.Watermark = ref
	start := time.Now()
	res, err := NewService(nil, m).Preview(p, opts)
	el := time.Since(start)
	if err != nil || !res.Found {
		t.Fatalf("%v %+v", err, res.Found)
	}
	t.Logf("preview of a 24 MP JPEG: %v (score %.2f)", el, res.Score)
	if el > 4*time.Second {
		t.Errorf("preview took %v", el)
	}
}
