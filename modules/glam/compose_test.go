package glam

import (
	"image"
	"image/color"
	"testing"
)

func solid(w, h int, c color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	fill(img, img.Bounds(), c)
	return img
}

func TestComposeGrid(t *testing.T) {
	var tiles []image.Image
	for i := 0; i < 6; i++ {
		tiles = append(tiles, solid(40, 30, color.NRGBA{uint8(i * 40), 10, 10, 255}))
	}
	g := composeGrid(tiles, nil, 3, 40, 30)
	if g.Bounds().Dx() != gridPad*2+3*40+2*gridGap || g.Bounds().Dy() != gridPad*2+2*30+gridGap {
		t.Fatalf("size %v", g.Bounds())
	}
	g2 := composeGrid(tiles, []string{"One", "Two — ünï", "x", "", "e", "f"}, 3, 40, 30)
	if g2.Bounds().Dy() != gridPad*2+2*(30+gridLabelH)+gridGap {
		t.Fatalf("labelled size %v", g2.Bounds())
	}
	// A tile's colour lands in its cell.
	if c := g.NRGBAAt(gridPad+5, gridPad+5); c.R != 0 {
		t.Errorf("first tile = %v", c)
	}
	if c := g.NRGBAAt(gridPad+40+gridGap+5, gridPad+5); c.R != 40 {
		t.Errorf("second tile = %v", c)
	}
}

func TestComposeCompare(t *testing.T) {
	before, after := solid(100, 50, color.NRGBA{255, 0, 0, 255}), solid(100, 50, color.NRGBA{0, 0, 255, 255})
	side := composeCompare(before, after, "side")
	if side.Bounds().Dx() != 100*2+compareGap || side.Bounds().Dy() != 50 {
		t.Fatalf("side %v", side.Bounds())
	}
	if side.NRGBAAt(10, 10).R != 255 || side.NRGBAAt(150, 10).B != 255 {
		t.Error("side by side halves are wrong")
	}
	split := composeCompare(before, after, "split")
	if split.Bounds().Dx() != 100 || split.Bounds().Dy() != 50 {
		t.Fatalf("split %v", split.Bounds())
	}
	if split.NRGBAAt(5, 5).R != 255 { // top left: the original
		t.Error("top left should be the original")
	}
	if split.NRGBAAt(95, 45).B != 255 { // bottom right: the look
		t.Error("bottom right should be the look")
	}
}

func TestComposeStrip(t *testing.T) {
	for n := 2; n <= 4; n++ {
		var photos []image.Image
		for i := 0; i < n; i++ {
			photos = append(photos, solid(300+i*10, 400, color.NRGBA{uint8(60 * i), 0, 200, 255}))
		}
		s := composeStrip(photos, "Best friends 2026-12-07 — ünï")
		if s.Bounds().Dx() != StripW || s.Bounds().Dy() != StripH {
			t.Fatalf("strip %v", s.Bounds())
		}
		// The first photo's slot is filled; the text area has ink in it.
		if c := s.NRGBAAt(StripW/2, stripMargin+50); c.B != 200 {
			t.Errorf("n=%d photo slot = %v", n, c)
		}
		ink := 0
		for y := StripH - stripTextH; y < StripH; y++ {
			for x := 0; x < StripW; x++ {
				if s.NRGBAAt(x, y) == inkColor {
					ink++
				}
			}
		}
		if ink == 0 {
			t.Errorf("n=%d: no text drawn", n)
		}
	}
	if s := composeStrip(nil, ""); s.Bounds().Dy() != StripH {
		t.Error("empty strip")
	}
}

func TestDrawTextEdgeCases(t *testing.T) {
	dst := solid(60, 20, paperColor)
	drawText(dst, dst.Bounds(), "", inkColor, 4)
	drawText(dst, dst.Bounds(), "a very long text that can't possibly fit", inkColor, 4)
	drawText(dst, image.Rect(0, 0, 10, 10), "tiny", inkColor, 2)
	if asciiOnly("a—ü") != "a-?" {
		t.Errorf("asciiOnly = %q", asciiOnly("a—ü"))
	}
}

func TestEncodeImageAndNames(t *testing.T) {
	img := solid(8, 8, color.NRGBA{1, 2, 3, 255})
	for _, ext := range []string{".png", ".jpg"} {
		if b, err := encodeImage(img, ext); err != nil || len(b) == 0 {
			t.Errorf("%s: %v", ext, err)
		}
	}
	if _, err := encodeImage(img, ".webp"); err == nil {
		t.Error("webp has no pure-Go encoder")
	}
	if got := safeStem(`a:b/c"d?`, "x"); got != "abcd" {
		t.Errorf("safeStem = %q", got)
	}
	if got := safeStem("...", "fallback"); got != "fallback" {
		t.Errorf("safeStem fallback = %q", got)
	}
	for in, want := range map[string]string{"/p/a.JPG": ".jpg", "/p/a.png": ".png", "/p/a.heic": ".jpg", "/p/a.webp": ".webp", "/p/a.tif": ".jpg"} {
		if got := pictureExt(in, "same"); got != want {
			t.Errorf("pictureExt(%s) = %s, want %s", in, got, want)
		}
	}
	if pictureExt("/p/a.png", "jpg") != ".jpg" || composedExt("/p/a.webp", "same") != ".jpg" || composedExt("/p/a.png", "same") != ".png" {
		t.Error("format overrides")
	}
}
