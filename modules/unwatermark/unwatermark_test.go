package unwatermark

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/contactsheet/fixture"
)

// batch is a synthetic proof batch: clean photos, the same logo composited
// at a fixed box, and the true opacity map.
type batch struct {
	paths  []string
	cleans []*image.RGBA
	box    image.Rectangle
	truth  [][]float64
	w, h   int
}

func savePNG(t *testing.T, path string, img image.Image) {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

func makeBatch(t *testing.T, n, w, h int, box image.Rectangle, opacity float64) batch {
	t.Helper()
	dir := t.TempDir()
	logo := fixture.Logo(box.Dx(), box.Dy())
	b := batch{box: box, w: w, h: h}
	for i := 0; i < n; i++ {
		clean := fixture.Photo(i+1, w, h)
		marked := image.NewRGBA(clean.Rect)
		copy(marked.Pix, clean.Pix)
		b.truth = fixture.Composite(marked, logo, box, opacity)
		p := filepath.Join(dir, fmt.Sprintf("pic%03d.png", i))
		savePNG(t, p, marked)
		b.paths = append(b.paths, p)
		b.cleans = append(b.cleans, clean)
	}
	return b
}

func newModule(t *testing.T) *Module {
	t.Helper()
	return New(Deps{Dir: filepath.Join(t.TempDir(), "watermarks"), TmpDir: t.TempDir()})
}

func iou(a, b image.Rectangle) float64 {
	in := a.Intersect(b)
	if in.Empty() {
		return 0
	}
	ia := float64(in.Dx() * in.Dy())
	return ia / (float64(a.Dx()*a.Dy()) + float64(b.Dx()*b.Dy()) - ia)
}

func tplBox(o estimateOutcome) image.Rectangle {
	return image.Rect(int(o.Tpl.Box.X), int(o.Tpl.Box.Y), int(o.Tpl.Box.X+o.Tpl.Box.W), int(o.Tpl.Box.Y+o.Tpl.Box.H))
}

// alphaMAE compares the estimated opacity with the truth over the pixels
// where either is non-zero.
func alphaMAE(o estimateOutcome, b batch) float64 {
	eb := tplBox(o)
	var sum float64
	var n int
	for y := b.box.Min.Y - 4; y < b.box.Max.Y+4; y++ {
		for x := b.box.Min.X - 4; x < b.box.Max.X+4; x++ {
			var tr, es float64
			if image.Pt(x, y).In(b.box) {
				tr = b.truth[y-b.box.Min.Y][x-b.box.Min.X]
			}
			if image.Pt(x, y).In(eb) {
				es = float64(o.Tpl.Logo.NRGBAAt(x-eb.Min.X, y-eb.Min.Y).A) / 255
			}
			if tr > 0 || es > 0.05 {
				sum += math.Abs(tr - es)
				n++
			}
		}
	}
	return sum / float64(max(n, 1))
}

func TestEstimateRecoversLogo(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 60, 600, 400, box, 0.4)
	m := newModule(t)
	start := time.Now()
	out, err := m.estimate(context.Background(), b.paths, EstimateOptions{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("estimate of 60 pictures took %v", time.Since(start))
	if !out.Found {
		t.Fatalf("not found: %+v", out.Message)
	}
	mae := alphaMAE(out, b)
	eb := tplBox(out)
	{
		var nz, nzHi, nIn int
		var sIn float64
		for y := box.Min.Y; y < box.Max.Y; y++ {
			for x := box.Min.X; x < box.Max.X; x++ {
				tr := b.truth[y-box.Min.Y][x-box.Min.X]
				es := 0.0
				if image.Pt(x, y).In(eb) {
					es = float64(out.Tpl.Logo.NRGBAAt(x-eb.Min.X, y-eb.Min.Y).A) / 255
				}
				if tr == 0 {
					nz++
					if es > 0.1 {
						nzHi++
					}
				} else if tr > 0.3 {
					nIn++
					sIn += es / tr
				}
			}
		}
		var eIn, eEdge float64
		var cIn, cEdge int
		for y := box.Min.Y; y < box.Max.Y; y++ {
			for x := box.Min.X; x < box.Max.X; x++ {
				tr := b.truth[y-box.Min.Y][x-box.Min.X]
				es := 0.0
				if image.Pt(x, y).In(eb) {
					es = float64(out.Tpl.Logo.NRGBAAt(x-eb.Min.X, y-eb.Min.Y).A) / 255
				}
				if tr >= 0.39 {
					eIn += math.Abs(es - tr)
					cIn++
				} else if tr > 0 {
					eEdge += math.Abs(es - tr)
					cEdge++
				}
			}
		}
		t.Logf("alpha error: interior %.4f (%d px), edge %.4f (%d px)", eIn/float64(max(cIn, 1)), cIn, eEdge/float64(max(cEdge, 1)), cEdge)
		t.Logf("outside logo: %d px, %d with alpha>0.05; inside: mean est/true %.3f over %d px", nz, nzHi, sIn/float64(max(nIn, 1)), nIn)
	}
	t.Logf("quality %.2f aligned %d/%d box %v (truth %v) IoU %.3f alpha MAE %.4f W=(%d,%d,%d) anchor %s",
		out.Quality, out.Aligned, out.Sampled, eb, b.tight(), iou(eb, b.tight()), mae,
		out.Tpl.Logo.Pix[0], out.Tpl.Logo.Pix[1], out.Tpl.Logo.Pix[2], out.Tpl.Anchor)
	if mae > 0.04 {
		t.Errorf("alpha MAE %.4f > 0.04", mae)
	}
	if iou(eb, b.tight()) < 0.9 {
		t.Errorf("box IoU %.3f < 0.9", iou(eb, b.tight()))
	}
	for c, want := range [3]uint8{238, 238, 236} { // fixture.Logo is one colour
		if got := out.Tpl.Logo.Pix[c]; math.Abs(float64(got)-float64(want)) > 3 {
			t.Errorf("W channel %d: got %d want %d", c, got, want)
		}
	}
	if out.Tpl.Anchor != AnchorCenter {
		t.Errorf("anchor %s, want center", out.Tpl.Anchor)
	}
}

// tight is the bounds of the true opacity map (where it is non-zero).
func (b batch) tight() image.Rectangle {
	r := image.Rectangle{}
	for y, row := range b.truth {
		for x, a := range row {
			if a > 0 {
				p := image.Rect(b.box.Min.X+x, b.box.Min.Y+y, b.box.Min.X+x+1, b.box.Min.Y+y+1)
				if r.Empty() {
					r = p
				} else {
					r = r.Union(p)
				}
			}
		}
	}
	return r
}

func psnrBox(got *image.NRGBA, want *image.RGBA, box image.Rectangle) float64 {
	var se float64
	var n int
	for y := box.Min.Y; y < box.Max.Y; y++ {
		for x := box.Min.X; x < box.Max.X; x++ {
			g := got.NRGBAAt(x, y)
			w := want.RGBAAt(x, y)
			for _, d := range [3]float64{float64(g.R) - float64(w.R), float64(g.G) - float64(w.G), float64(g.B) - float64(w.B)} {
				se += d * d
				n++
			}
		}
	}
	mse := se / float64(n)
	if mse == 0 {
		return 99
	}
	return 10 * math.Log10(255*255/mse)
}

type jobRec struct {
	mu       sync.Mutex
	outputs  []string
	progress []float64
	result   json.RawMessage
	logs     []string
}

func (r *jobRec) ctxFor(inputs []string, opts Options, outDir, tmp string, tools map[string]string) *core.JobContext {
	raw, _ := json.Marshal(opts)
	return core.NewJobContext(core.JobContext{Inputs: inputs, Options: raw, OutputDir: outDir, TempDir: tmp}, core.JobHooks{
		Progress: func(p float64, _ string) { r.mu.Lock(); r.progress = append(r.progress, p); r.mu.Unlock() },
		Log:      func(_ core.LogStream, l string) { r.mu.Lock(); r.logs = append(r.logs, l); r.mu.Unlock() },
		Output:   func(p string) (core.Output, error) { return r.out(p) },
		OutputFrom: func(p string, _ []string) (core.Output, error) {
			return r.out(p)
		},
		Tool: func(id string) (string, error) {
			if p, ok := tools[id]; ok {
				return p, nil
			}
			return "", core.ErrDependencyMissing(id, "no")
		},
		Result: func(b json.RawMessage) { r.mu.Lock(); r.result = b; r.mu.Unlock() },
	})
}

func (r *jobRec) out(p string) (core.Output, error) {
	r.mu.Lock()
	r.outputs = append(r.outputs, p)
	r.mu.Unlock()
	return core.Output{Path: p}, nil
}

func (r *jobRec) res(t *testing.T) Result {
	t.Helper()
	var res Result
	if err := json.Unmarshal(r.result, &res); err != nil {
		t.Fatalf("result: %v (%s)", err, r.result)
	}
	return res
}

func learned(t *testing.T, m *Module, b batch) WatermarkRef {
	t.Helper()
	out, err := m.estimate(context.Background(), b.paths, EstimateOptions{}, nil)
	if err != nil || !out.Found {
		t.Fatalf("estimate: %v %+v", err, out.Message)
	}
	return WatermarkRef{TempID: m.store.PutTemp(out.Tpl)}
}

func TestRemoveUnblend(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 40, 600, 400, box, 0.4)
	m := newModule(t)
	opts := DefaultOptions()
	opts.Watermark = learned(t, m, b)
	opts.BatchName = "Proofs"
	rec := &jobRec{}
	outDir := t.TempDir()
	start := time.Now()
	if err := m.Run(context.Background(), rec.ctxFor(b.paths, opts, outDir, t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	t.Logf("removal of 40 pictures took %v", time.Since(start))
	res := rec.res(t)
	if filepath.Base(res.Folder) != "Proofs" || filepath.Dir(res.Folder) != outDir {
		t.Fatalf("folder %s", res.Folder)
	}
	if len(res.Files) != len(b.paths) || len(rec.outputs) != len(b.paths) {
		t.Fatalf("files %d outputs %d", len(res.Files), len(rec.outputs))
	}
	var sumPSNR, sumScore float64
	minPSNR := 99.0
	for i, fr := range res.Files {
		if fr.Output != rec.outputs[i] || filepath.Base(fr.Output) != filepath.Base(b.paths[i]) {
			t.Fatalf("order/name: %s vs %s", fr.Output, b.paths[i])
		}
		if !fr.Found || fr.Error != "" {
			t.Fatalf("%d: %+v", i, fr)
		}
		img := decodeFile(t, fr.Output)
		p := psnrBox(img, b.cleans[i], box)
		sumPSNR += p
		minPSNR = math.Min(minPSNR, p)
		sumScore += fr.Score
		if p < 38 {
			t.Errorf("picture %d PSNR %.1f < 37", i, p)
		}
	}
	n := float64(len(res.Files))
	t.Logf("PSNR in the logo box: mean %.1f dB, min %.1f dB; mean clean score %.3f", sumPSNR/n, minPSNR, sumScore/n)
	if sumPSNR/n < 38 {
		t.Errorf("mean PSNR %.1f < 38", sumPSNR/n)
	}
	if sumScore/n < 0.8 {
		t.Errorf("mean score %.3f < 0.8", sumScore/n)
	}
	if len(res.NeedsLook) != 0 {
		t.Errorf("needs a look: %v", res.NeedsLook)
	}
}

func decodeFile(t *testing.T, path string) *image.NRGBA {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	return asNRGBA0(img)
}
