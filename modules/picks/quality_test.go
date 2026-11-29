package picks

import (
	"image"
	"image/color"
	"math"
	"os"
	"path/filepath"
	"testing"

	"toolbox/core/contactsheet/fixture"
)

func TestExposureCurveAndFocusMapping(t *testing.T) {
	if exposureScore(0.005) != 1 || exposureScore(0.01) != 1 {
		t.Fatal("up to 1 % clipped must be free")
	}
	if got := exposureScore(0.06); math.Abs(got-0.9) > 1e-9 {
		t.Fatalf("6 %% clipped: %v", got)
	}
	if exposureScore(0.9) != 0 {
		t.Fatal("floor")
	}
	raw := []float64{0, 100, 200, 300, 400, 100000}
	valid := []bool{true, true, true, true, true, false}
	f := normalizeFocus(raw, valid)
	if f[5] != -1 || f[0] != 0 || f[4] != 1 || !(f[1] < f[2] && f[2] < f[3]) {
		t.Fatalf("focus %v", f)
	}
	if got := normalizeFocus([]float64{5}, []bool{true}); got[0] != 0.5 {
		t.Fatalf("single: %v", got)
	}
}

func TestLaplacianSharpVsBlurAndClipping(t *testing.T) {
	photo := fixture.Photo(3, 200, 150)
	sharp := toNRGBA(photo)
	blur := image.NewNRGBA(sharp.Bounds())
	for y := 0; y < 150; y++ { // box blur 5x5
		for x := 0; x < 200; x++ {
			var r, g, b, n int
			for dy := -2; dy <= 2; dy++ {
				for dx := -2; dx <= 2; dx++ {
					c := sharp.NRGBAAt(min(199, max(0, x+dx)), min(149, max(0, y+dy)))
					r, g, b, n = r+int(c.R), g+int(c.G), b+int(c.B), n+1
				}
			}
			blur.SetNRGBA(x, y, color.NRGBA{uint8(r / n), uint8(g / n), uint8(b / n), 255})
		}
	}
	rect := centreRect(sharp.Bounds())
	if laplacianVariance(sharp, rect) <= 4*laplacianVariance(blur, rect) {
		t.Fatalf("sharp %.1f vs blurred %.1f", laplacianVariance(sharp, rect), laplacianVariance(blur, rect))
	}
	white := image.NewNRGBA(image.Rect(0, 0, 10, 10))
	for i := range white.Pix {
		white.Pix[i] = 255
	}
	if clippedFraction(white) != 1 || clippedFraction(sharp) > 0.2 {
		t.Fatalf("clipped %v / %v", clippedFraction(white), clippedFraction(sharp))
	}
	// Face box: the region follows the largest face; tiny faces are ignored.
	b := sharp.Bounds()
	r, ok := largestFace([]Rect{{X: 0.1, Y: 0.1, W: 0.1, H: 0.1}, {X: 0.5, Y: 0.5, W: 0.3, H: 0.3}}, b)
	if !ok || r.Min.X != 100 || r.Dx() != 60 {
		t.Fatalf("%v %v", r, ok)
	}
	if _, ok := largestFace([]Rect{{X: 0, Y: 0, W: 0.01, H: 0.01}}, b); ok {
		t.Fatal("a 2 px face was used")
	}
}

// A picture that can't be read doesn't fail the job: it stays unmeasured.
func TestUnreadablePictureIsSkipped(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 1, 2)
	bad := filepath.Join(t.TempDir(), "DSC99999.jpg")
	if err := os.WriteFile(bad, []byte("not a picture"), 0o644); err != nil {
		t.Fatal(err)
	}
	id := analyzeDoc(t, m, "x", append(s.paths, bad), 1)
	d := loadDoc(t, m, id)
	if d.Analyzed == 0 || len(d.Items) != 3 {
		t.Fatalf("%+v", d)
	}
	last := d.Items[2]
	if last.Focus != -1 || last.Exposure != -1 || d.Items[0].Focus < 0 {
		t.Fatalf("unreadable item: %+v", last)
	}
	if last.Burst < 0 || last.Setup < 0 {
		t.Fatalf("unreadable item must still be grouped: %+v", last)
	}
}
