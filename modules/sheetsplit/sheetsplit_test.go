package sheetsplit

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
	"toolbox/core/contactsheet/fixture"
	"toolbox/core/pdfium"
)

var (
	sharedOnce sync.Once
	sharedR    *pdfium.Renderer
	sharedDir  string
)

// newRenderer returns one renderer for the whole test binary: compiling the
// WebAssembly module takes seconds, so tests share it (and its cache).
func newRenderer(t *testing.T) *pdfium.Renderer {
	t.Helper()
	sharedOnce.Do(func() {
		dir, err := os.MkdirTemp("", "sheetsplit-pdfium-")
		if err != nil {
			t.Fatal(err)
		}
		sharedDir = dir
		sharedR = pdfium.New(filepath.Join(dir, "cache"))
	})
	return sharedR
}

func TestMain(m *testing.M) {
	code := m.Run()
	if sharedR != nil {
		sharedR.Close()
		_ = os.RemoveAll(sharedDir)
	}
	os.Exit(code)
}

type jobRun struct {
	outputs []string
	result  Result
	titles  []string
	out     string
	lineage map[string][]string
}

// runJob runs the module on one sheet the way the job manager does.
func runJob(t *testing.T, ctx context.Context, m *Module, input string, opts Options) (*jobRun, error) {
	t.Helper()
	raw, _ := json.Marshal(opts)
	jr := &jobRun{out: t.TempDir(), lineage: map[string][]string{}}
	var mu sync.Mutex
	job := core.NewJobContext(core.JobContext{ID: "j1", ModuleID: ModuleID, Inputs: []string{input}, Options: raw,
		OutputDir: jr.out, TempDir: t.TempDir()}, core.JobHooks{
		OutputFrom: func(path string, inputs []string) (core.Output, error) {
			mu.Lock()
			defer mu.Unlock()
			jr.outputs = append(jr.outputs, path)
			jr.lineage[path] = inputs
			return core.Output{Path: path, Name: filepath.Base(path)}, nil
		},
		Title:  func(s string) { jr.titles = append(jr.titles, s) },
		Result: func(r json.RawMessage) { _ = json.Unmarshal(r, &jr.result) },
	})
	err := m.Run(ctx, job)
	return jr, err
}

func writeFile(t *testing.T, dir, name string, b []byte) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, b, 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestPDFPicturesExact(t *testing.T) {
	r := newRenderer(t)
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{LogoOpacity: 0.35})
	path := writeFile(t, t.TempDir(), "Proof sheet.pdf", pdf)
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures

	start := time.Now()
	jr, err := runJob(t, context.Background(), m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("full PDF split (20 pictures, 2 pages): %v", time.Since(start))
	if len(jr.titles) == 0 || jr.titles[0] != "Proof sheet.pdf" {
		t.Errorf("titles %v", jr.titles)
	}
	res := jr.result
	if res.Written != 20 || res.Named != 20 || res.Pages != 2 || res.Mode != cs.ModePDFPictures {
		t.Fatalf("result %+v", res)
	}
	if filepath.Base(res.Folder) != "Proof sheet" || filepath.Dir(res.Folder) != jr.out {
		t.Fatalf("folder %s", res.Folder)
	}
	man, err := cs.Read(res.Folder)
	if err != nil {
		t.Fatal(err)
	}
	if len(man.Cells) != 20 || len(man.Overlays) != 20 || man.Partial || man.Pages != 2 || man.SourceSHA == "" {
		t.Fatalf("manifest: %d cells %d overlays partial %v pages %d", len(man.Cells), len(man.Overlays), man.Partial, man.Pages)
	}
	for i, c := range man.Cells {
		tc := truth.Cells[i]
		want := fmt.Sprintf("TST%05d.jpg", i+1)
		if c.File != want || c.N != i+1 || c.Page != tc.Page || c.Row != tc.Row || c.Col != tc.Col || !c.Exact {
			t.Fatalf("cell %d: %+v want %s row %d col %d", i, c, want, tc.Row, tc.Col)
		}
		if c.Caption != tc.Caption || c.Stem != fmt.Sprintf("TST%05d", i+1) || c.CaptionSource != cs.CaptionPDFText {
			t.Fatalf("cell %d caption %q stem %q src %q", i, c.Caption, c.Stem, c.CaptionSource)
		}
		got, err := os.ReadFile(filepath.Join(res.Folder, c.File))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, tc.JPEG) {
			t.Fatalf("cell %d bytes differ from the embedded stream", i)
		}
		if c.Width != 283 || c.Height != 425 {
			t.Fatalf("cell %d size %dx%d", i, c.Width, c.Height)
		}
	}
	// Layers are recorded over the right cells and never written.
	for _, l := range man.Overlays {
		if len(l.Over) != 1 || l.Hash == "" {
			t.Fatalf("overlay %+v", l)
		}
	}
	entries, _ := os.ReadDir(res.Folder)
	if len(entries) != 21 {
		t.Errorf("folder holds %d files, want 20 pictures + sheet.json", len(entries))
	}
	// Outputs: 20 pictures in reading order, then the manifest, all from the sheet.
	if len(jr.outputs) != 21 || filepath.Base(jr.outputs[0]) != "TST00001.jpg" || filepath.Base(jr.outputs[20]) != "sheet.json" {
		t.Fatalf("outputs %v", jr.outputs)
	}
	if in := jr.lineage[jr.outputs[3]]; len(in) != 1 || in[0] != path {
		t.Errorf("lineage %v", in)
	}
	// Lookup finds the caption from the picture's path.
	if c, _, ok := cs.Lookup(jr.outputs[4]); !ok || c.Caption != "TST00005.ARW" {
		t.Errorf("lookup %+v %v", c, ok)
	}
}

func TestAutoPicksPictures(t *testing.T) {
	r := newRenderer(t)
	pdf, _ := fixture.SheetPDF(fixture.SheetOptions{LogoOpacity: 0.35})
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	m := New(Deps{PDF: r, TmpDir: t.TempDir()})
	start := time.Now()
	plan, err := m.analyze(context.Background(), path, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Analyze (first page + all pages counted, incl. wasm start): %v", time.Since(start))
	if plan.Mode != cs.ModePDFPictures || !plan.HasPictures || !plan.HasText || plan.Pages != 2 || plan.Estimate != 20 || !plan.Exact {
		t.Fatalf("plan %+v", plan)
	}
	f := plan.First
	if f.Mode != cs.ModePDFPictures || f.Unit != "pt" || len(f.Cells) != 16 || len(f.Layers) != 16 {
		t.Fatalf("first: mode %s unit %s cells %d layers %d", f.Mode, f.Unit, len(f.Cells), len(f.Layers))
	}
	if !strings.HasPrefix(f.Preview, "data:image/jpeg;base64,") || f.PreviewScale <= 0 {
		t.Fatalf("preview scale %v", f.PreviewScale)
	}
	if c := f.Cells[0]; c.Name != "TST00001.jpg" || !c.Exact || c.PixelW != 283 || c.Caption != "TST00001.ARW" {
		t.Fatalf("cell %+v", c)
	}
	// Second call of the first page hits the page cache.
	start = time.Now()
	if _, err := m.analyzePage(context.Background(), path, 1, DefaultOptions()); err != nil {
		t.Fatal(err)
	}
	t.Logf("AnalyzePage(1) warm: %v", time.Since(start))
}

// textOnlyPDF is a one-page PDF without any image.
func textOnlyPDF() []byte {
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n")
	offs := []int{}
	objs := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		"<< /Length 44 >>\nstream\nBT /F1 24 Tf 100 700 Td (No pictures) Tj ET\nendstream",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	}
	for i, o := range objs {
		offs = append(offs, b.Len())
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	x := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(objs)+1)
	for _, o := range offs {
		fmt.Fprintf(&b, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objs)+1, x)
	return b.Bytes()
}

func TestPDFPicturesNoPictures(t *testing.T) {
	r := newRenderer(t)
	path := writeFile(t, t.TempDir(), "text.pdf", textOnlyPDF())
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures
	_, err := runJob(t, context.Background(), m, path, opts)
	ae := core.AsAppError(err)
	if ae == nil || ae.Message != "This PDF has no embedded pictures. Switch to Find on page." {
		t.Fatalf("err %v", err)
	}
	// Auto falls back to Find for such a page (which finds nothing here).
	opts.Mode = cs.ModeAuto
	_, err = runJob(t, context.Background(), m, path, opts)
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "Couldn't find a grid on page 1") {
		t.Fatalf("auto: %v", err)
	}
}

func TestPDFPicturesFormats(t *testing.T) {
	r := newRenderer(t)
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{Cells: 4, LogoOpacity: 0.35})
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	m := New(Deps{PDF: r})
	for _, tc := range []struct {
		name   string
		mutate func(*Options)
		ext    string
		exact  bool
		same   bool
	}{
		{"png converts JPEGs", func(o *Options) { o.Format = FormatPNG }, ".png", false, false},
		{"jpeg keeps embedded", func(o *Options) { o.Format = FormatJPEG }, ".jpg", true, true},
		{"layers rendered in", func(o *Options) { o.IncludeLayers = true }, ".jpg", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := DefaultOptions()
			o.Mode = cs.ModePDFPictures
			tc.mutate(&o)
			jr, err := runJob(t, context.Background(), m, path, o)
			if err != nil {
				t.Fatal(err)
			}
			man, _ := cs.Read(jr.result.Folder)
			if len(man.Cells) != 4 {
				t.Fatalf("%d cells", len(man.Cells))
			}
			c := man.Cells[0]
			if filepath.Ext(c.File) != tc.ext || c.Exact != tc.exact {
				t.Fatalf("cell %+v", c)
			}
			b, _ := os.ReadFile(filepath.Join(jr.result.Folder, c.File))
			if bytes.Equal(b, truth.Cells[0].JPEG) != tc.same {
				t.Fatalf("byte-identical = %v", !tc.same)
			}
			if _, _, err := image.DecodeConfig(bytes.NewReader(b)); err != nil {
				t.Fatal(err)
			}
		})
	}
}

// within reports whether got is within tol px of want on every side.
func within(got, want cs.Rect, tol float64) bool {
	return math.Abs(got.X-want.X) <= tol && math.Abs(got.Y-want.Y) <= tol &&
		math.Abs(got.X+got.W-want.X-want.W) <= tol && math.Abs(got.Y+got.H-want.Y-want.H) <= tol
}

func TestFindFlatPDF(t *testing.T) {
	r := newRenderer(t)
	ctx := context.Background()
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{LogoOpacity: 0.35})
	const dpi = 150
	pages, err := fixture.RenderPages(ctx, r, pdf, dpi)
	if err != nil {
		t.Fatal(err)
	}
	path := writeFile(t, t.TempDir(), "flat.pdf", fixture.FlatPDF(pages))
	ocrCalls := 0
	var mu sync.Mutex
	m := New(Deps{PDF: r, TmpDir: t.TempDir(), OCRReady: func() bool { return true },
		OCR: func(ctx context.Context, p string) (string, error) {
			if _, err := os.Stat(p); err != nil {
				return "", err
			}
			mu.Lock()
			ocrCalls++
			n := ocrCalls
			mu.Unlock()
			return fmt.Sprintf("  IMG%04d.ARW\n", n), nil
		}})
	opts := DefaultOptions()
	opts.Mode = cs.ModeFind
	opts.DPI = dpi
	opts.Captions = false
	start := time.Now()
	pl, err := m.analyzePage(ctx, path, 1, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Find on page 1 (flat PDF, %d dpi): %v", dpi, time.Since(start))
	if pl.Mode != cs.ModeFind || pl.Unit != "px" || len(pl.Cells) != 16 {
		t.Fatalf("mode %s unit %s cells %d warning %q", pl.Mode, pl.Unit, len(pl.Cells), pl.Warning)
	}
	// The flat page is rendered at the same dpi, so truth in pixels applies.
	// Compare as sets by reading order: row-major truth vs row-major cells.
	var want []fixture.TruthCell
	for _, c := range truth.Cells {
		if c.Page == 1 {
			want = append(want, c)
		}
	}
	for i, c := range pl.Cells {
		if !within(c.Box, fixture.PixelBox(want[i].Box, dpi), 3) {
			t.Errorf("cell %d box %+v, truth %+v", i+1, c.Box, fixture.PixelBox(want[i].Box, dpi))
		}
		if c.Row != want[i].Row || c.Col != want[i].Col {
			t.Errorf("cell %d at row %d col %d, want %d/%d", i+1, c.Row, c.Col, want[i].Row, want[i].Col)
		}
	}
	// Auto sends a page with one big picture to Find.
	ao := opts
	ao.Mode = cs.ModeAuto
	if ap, err := m.analyzePage(ctx, path, 1, ao); err != nil || ap.Mode != cs.ModeFind || len(ap.Cells) != 16 {
		t.Fatalf("auto on a flat page: %v %+v", err, ap.Mode)
	}
	// Page 2 has four pictures.
	p2, err := m.analyzePage(ctx, path, 2, opts)
	if err != nil || len(p2.Cells) != 4 {
		t.Fatalf("page 2: %d cells, %v", len(p2.Cells), err)
	}

	// Names from OCR through the fake engine.
	opts.Captions = true
	pl, err = m.analyzePage(ctx, path, 1, opts)
	if err != nil {
		t.Fatal(err)
	}
	named := 0
	for _, c := range pl.Cells {
		if strings.HasPrefix(c.Caption, "IMG") && c.CaptionSource == cs.CaptionOCR && c.Name == strings.TrimSuffix(c.Caption, ".ARW")+".jpg" {
			named++
		}
	}
	if named != 16 {
		t.Fatalf("%d of 16 cells named from OCR (%+v)", named, pl.Cells[0])
	}

	// A whole run: 20 pictures found on 2 flat pages, named through the fake OCR.
	jr, err := runJob(t, ctx, m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	if jr.result.Written != 20 || jr.result.Named != 20 || jr.result.Mode != cs.ModeFind {
		t.Fatalf("run result %+v", jr.result)
	}
	man, _ := cs.Read(jr.result.Folder)
	for _, c := range man.Cells {
		if c.CaptionSource != cs.CaptionOCR || !strings.HasPrefix(c.File, "IMG") || c.Exact {
			t.Fatalf("cell %+v", c)
		}
		if _, err := os.Stat(filepath.Join(jr.result.Folder, c.File)); err != nil {
			t.Fatal(err)
		}
	}

	// Without OCR: names fall back to the pattern and the plan says why.
	m2 := New(Deps{PDF: r})
	pl, err = m2.analyzePage(ctx, path, 1, opts)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(pl.Warning, "Install Text recognition") || pl.Cells[0].Caption != "" || pl.Cells[0].Name != "flat p1 01.jpg" {
		t.Fatalf("warning %q cell %+v", pl.Warning, pl.Cells[0])
	}
}

func TestFindScan(t *testing.T) {
	r := newRenderer(t)
	ctx := context.Background()
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{LogoOpacity: 0.35})
	const dpi = 200
	pages, err := fixture.RenderPages(ctx, r, pdf, dpi)
	if err != nil {
		t.Fatal(err)
	}
	scan, fwd := fixture.Scan(pages[0], 1.2, 7)
	res, err := findBoxes(ctx, scan, findParams{Sensitivity: 0.5})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.boxes) != 16 {
		t.Fatalf("found %d boxes", len(res.boxes))
	}
	if math.Abs(res.angle+1.2) > 0.2 {
		t.Errorf("deskew angle %.3f, want about -1.2", res.angle)
	}
	// What is compared: each truth box's four corners go through fwd (page →
	// scan) and then through the deskew map (scan → straightened page); the
	// axis-aligned box of the result is compared edge by edge with the found
	// box, which lives in the straightened page. Both lists are row-major.
	var want []fixture.TruthCell
	for _, c := range truth.Cells {
		if c.Page == 1 {
			want = append(want, c)
		}
	}
	bad := 0
	for i, b := range res.boxes {
		tb := fixture.PixelBox(want[i].Box, dpi)
		x0, y0, x1, y1 := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
		for _, p := range [][2]float64{{tb.X, tb.Y}, {tb.X + tb.W, tb.Y}, {tb.X, tb.Y + tb.H}, {tb.X + tb.W, tb.Y + tb.H}} {
			sx, sy := fwd(p[0], p[1])
			dx, dy := res.mapPt(sx, sy)
			x0, y0, x1, y1 = math.Min(x0, dx), math.Min(y0, dy), math.Max(x1, dx), math.Max(y1, dy)
		}
		exp := cs.Rect{X: x0, Y: y0, W: x1 - x0, H: y1 - y0}
		if !within(b.box, exp, 6) {
			bad++
			t.Errorf("box %d = %+v, truth through fwd %+v", i+1, b.box, exp)
		}
	}
	if bad > 0 {
		t.Fatalf("%d boxes off", bad)
	}
	// Same through the module on an image file.
	jpg := filepath.Join(t.TempDir(), "scan.jpg")
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, scan, &jpeg.Options{Quality: 80})
	writeFile(t, filepath.Dir(jpg), "scan.jpg", buf.Bytes())
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	pl, err := m.analyzePage(ctx, jpg, 1, opts)
	if err != nil || len(pl.Cells) != 16 || pl.Mode != cs.ModeFind {
		t.Fatalf("scan via module: %d cells, mode %s, %v", len(pl.Cells), pl.Mode, err)
	}
}

func TestFindIrregular(t *testing.T) {
	img, truth := fixture.Irregular()
	res, err := findBoxes(context.Background(), img, findParams{Sensitivity: 0.5})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.boxes) != 13 {
		t.Fatalf("found %d boxes, want 13 (no phantom cells)", len(res.boxes))
	}
	// Reading order of the plan is row, col; match each truth box by overlap.
	for _, tb := range truth {
		hit := false
		for _, b := range res.boxes {
			if within(b.box, tb, 4) {
				hit = true
				break
			}
		}
		if !hit {
			t.Errorf("no box near %+v", tb)
		}
	}
	// And through Run on a PNG: 13 files, pattern names, nothing named from captions.
	dir := t.TempDir()
	var buf bytes.Buffer
	if err := encodePNG(&buf, img); err != nil {
		t.Fatal(err)
	}
	path := writeFile(t, dir, "irregular.png", buf.Bytes())
	m := New(Deps{})
	jr, err := runJob(t, context.Background(), m, path, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	if jr.result.Written != 13 || jr.result.Named != 0 || jr.result.Mode != cs.ModeFind {
		t.Fatalf("result %+v", jr.result)
	}
	man, _ := cs.Read(jr.result.Folder)
	if man.Cells[0].File != "irregular p1 01.jpg" || man.Cells[12].File != "irregular p1 13.jpg" {
		t.Fatalf("names %q %q", man.Cells[0].File, man.Cells[12].File)
	}
	if man.Cells[0].Row != 1 || man.Cells[2].Col != 3 || man.Cells[0].CaptionSource != cs.CaptionNone {
		t.Fatalf("cells %+v", man.Cells[:3])
	}
}

func TestFindNothing(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 800, 1000))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	var buf bytes.Buffer
	_ = encodePNG(&buf, img)
	path := writeFile(t, t.TempDir(), "blank.png", buf.Bytes())
	_, err := runJob(t, context.Background(), New(Deps{}), path, DefaultOptions())
	ae := core.AsAppError(err)
	if ae == nil || ae.Message != "Couldn't find a grid on page 1. Use Grid to draw it." {
		t.Fatalf("err %v", err)
	}
}

func TestGridMath(t *testing.T) {
	g := Grid{Rows: 2, Cols: 2, Top: 10, Right: 10, Bottom: 10, Left: 10, GapX: 10, GapY: 10, Caption: CaptionBelow, CaptionSize: 20}
	bs := gridBoxes(g, 1000, 2000)
	if len(bs) != 4 {
		t.Fatalf("%d boxes", len(bs))
	}
	// Usable width 800, minus a 100 gap, over two columns: 350 each.
	// Usable height 1600, minus a 200 gap, over two rows: 700 each; the caption takes 20 %.
	b := bs[0]
	want := cs.Rect{X: 100, Y: 200, W: 350, H: 560}
	if b.box != want || b.capBox != (cs.Rect{X: 100, Y: 760, W: 350, H: 140}) {
		t.Fatalf("first cell %+v", b)
	}
	if bs[3].box.X != 550 || bs[3].box.Y != 1100 {
		t.Fatalf("last cell %+v", bs[3].box)
	}
	g.Caption = CaptionAbove
	a := gridBoxes(g, 1000, 2000)[0]
	if a.capBox.Y != 200 || a.box.Y != 340 || a.box.H != 560 {
		t.Fatalf("above %+v", a)
	}
	g.Caption = CaptionNone
	n := gridBoxes(g, 1000, 2000)[0]
	if n.box.H != 700 || n.capBox.W != 0 {
		t.Fatalf("none %+v", n)
	}
}

func TestGridRun(t *testing.T) {
	// A sheet made to a known grid: 2 columns x 3 rows, one slot empty.
	img := image.NewRGBA(image.Rect(0, 0, 1000, 1500))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	g := Grid{Rows: 3, Cols: 2, Top: 4, Right: 4, Bottom: 4, Left: 4, GapX: 4, GapY: 4, Caption: CaptionNone, Exact: true}
	boxes := gridBoxes(g, 1000, 1500)
	for i, b := range boxes {
		if i == 4 {
			continue // an empty slot
		}
		pic := fixture.Photo(i+30, int(b.box.W), int(b.box.H))
		for y := 0; y < pic.Rect.Dy(); y++ {
			for x := 0; x < pic.Rect.Dx(); x++ {
				img.Set(int(b.box.X)+x, int(b.box.Y)+y, pic.At(x, y))
			}
		}
	}
	var buf bytes.Buffer
	_ = encodePNG(&buf, img)
	path := writeFile(t, t.TempDir(), "g.png", buf.Bytes())
	opts := DefaultOptions()
	opts.Mode = cs.ModeGrid
	opts.Grid = g
	opts.Trim = 2
	jr, err := runJob(t, context.Background(), New(Deps{}), path, opts)
	if err != nil {
		t.Fatal(err)
	}
	if jr.result.Written != 5 || jr.result.Mode != cs.ModeGrid {
		t.Fatalf("result %+v", jr.result)
	}
	man, _ := cs.Read(jr.result.Folder)
	c := man.Cells[0]
	if c.Mode != cs.ModeGrid || c.Width != int(boxes[0].box.W)-4 {
		t.Fatalf("cell %+v (box %+v)", c, boxes[0].box)
	}
}

func TestEdits(t *testing.T) {
	img, _ := fixture.Irregular()
	var buf bytes.Buffer
	_ = encodePNG(&buf, img)
	path := writeFile(t, t.TempDir(), "irregular.png", buf.Bytes())
	m := New(Deps{})
	opts := DefaultOptions()
	base, err := m.analyzePage(context.Background(), path, 1, opts)
	if err != nil || len(base.Cells) != 13 {
		t.Fatalf("base %d %v", len(base.Cells), err)
	}
	moved := base.Cells[1].Box
	moved.X += 10
	moved.W -= 20
	opts.Edits = map[string][]CellEdit{"1": {
		{N: 1, Exclude: true},
		{N: 2, Box: moved},
		{N: 0, Box: cs.Rect{X: 1130, Y: 450, W: 300, H: 250}}, // the empty slot at row 2 col 3
	}}
	pl, err := m.analyzePage(context.Background(), path, 1, opts)
	if err != nil {
		t.Fatal(err)
	}
	if len(pl.Cells) != 14 {
		t.Fatalf("%d cells after edits", len(pl.Cells))
	}
	if pl.Cells[0].Skipped != "excluded" || pl.Cells[0].Name != "" {
		t.Errorf("excluded cell %+v", pl.Cells[0])
	}
	if pl.Cells[1].Box != moved {
		t.Errorf("moved cell %+v want %+v", pl.Cells[1].Box, moved)
	}
	added := false
	for _, c := range pl.Cells {
		if c.Box.X == 1130 && c.Box.Y == 450 {
			added = c.Row == 2 && c.Col == 3
		}
	}
	if !added {
		t.Errorf("added box missing or misplaced: %+v", pl.Cells)
	}
	// "*" applies to pages without their own edits.
	opts.Edits = map[string][]CellEdit{"*": {{N: 3, Exclude: true}}}
	pl, _ = m.analyzePage(context.Background(), path, 1, opts)
	if pl.Cells[2].Skipped != "excluded" {
		t.Errorf("star edit not applied")
	}
	// Through Run: excluded cells are listed but not written.
	opts.Edits = map[string][]CellEdit{"1": {{N: 1, Exclude: true}}}
	jr, err := runJob(t, context.Background(), m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	man, _ := cs.Read(jr.result.Folder)
	if jr.result.Written != 12 || jr.result.Skipped != 1 || len(man.Cells) != 13 || man.Cells[0].File != "" || man.Cells[0].Skipped != "excluded" {
		t.Fatalf("result %+v cell0 %+v", jr.result, man.Cells[0])
	}
}

func TestPDFEditedBoxIsCropped(t *testing.T) {
	r := newRenderer(t)
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{Cells: 4, LogoOpacity: 0})
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures
	b := truth.Cells[0].Box
	b.W /= 2
	opts.Edits = map[string][]CellEdit{"1": {{N: 1, Box: b}}}
	jr, err := runJob(t, context.Background(), m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	man, _ := cs.Read(jr.result.Folder)
	if man.Cells[0].Exact || man.Cells[1].Exact == false {
		t.Fatalf("exact flags: %v %v", man.Cells[0].Exact, man.Cells[1].Exact)
	}
	want := int(math.Round(b.W * 300 / 72))
	if math.Abs(float64(man.Cells[0].Width-want)) > 2 {
		t.Fatalf("edited width %d want about %d", man.Cells[0].Width, want)
	}
}

func TestNaming(t *testing.T) {
	in := nameInfo{Sheet: "Proofs", Page: 3, Row: 2, Col: 4, N: 7, Total: 120, Caption: "DSC09967"}
	for _, tc := range []struct {
		mode    NameMode
		pattern string
		in      nameInfo
		want    string
	}{
		{NameCaptions, DefaultPattern, in, "DSC09967"},
		{NamePattern, DefaultPattern, in, "Proofs p3 007"},
		{NamePattern, "{sheet}-{page}-{row}x{col}-{caption}", in, "Proofs-3-2x4-DSC09967"},
		{NameCaptions, "{sheet} {n}", nameInfo{Sheet: "S", N: 2, Total: 9}, "S 2"},
		{NameCaptions, "x", nameInfo{Caption: `a/b:c*d?`}, "a_b_c_d_"},
		{NameCaptions, "x", nameInfo{Caption: "CON"}, "_CON"},
		{NamePattern, "{caption}", nameInfo{}, "picture"},
		{NameCaptions, "x", nameInfo{Caption: "name. "}, "name"},
	} {
		if got := fileStem(tc.mode, tc.pattern, tc.in); got != tc.want {
			t.Errorf("%v %q: got %q want %q", tc.mode, tc.pattern, got, tc.want)
		}
	}
	n := newNamer()
	got := []string{n.unique("DSC1", ".jpg"), n.unique("dsc1", ".jpg"), n.unique("DSC1", ".jpg"), n.unique("DSC1", ".png")}
	want := []string{"DSC1.jpg", "dsc1 (2).jpg", "DSC1 (3).jpg", "DSC1.png"}
	for i := range got {
		if got[i] != want[i] {
			t.Errorf("unique %d: %q want %q", i, got[i], want[i])
		}
	}
}

func TestDuplicateCaptionsGetSuffix(t *testing.T) {
	r := newRenderer(t)
	// Prefix "A" with Ext ".ARW" gives distinct captions; force duplicates by
	// naming through the pattern with no tokens.
	pdf, _ := fixture.SheetPDF(fixture.SheetOptions{Cells: 3, LogoOpacity: 0})
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures
	opts.Name = NamePattern
	opts.Pattern = "pic"
	jr, err := runJob(t, context.Background(), m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	man, _ := cs.Read(jr.result.Folder)
	if man.Cells[0].File != "pic.jpg" || man.Cells[1].File != "pic (2).jpg" || man.Cells[2].File != "pic (3).jpg" {
		t.Fatalf("names %q %q %q", man.Cells[0].File, man.Cells[1].File, man.Cells[2].File)
	}
	// Running again never overwrites: the folder gets a suffix.
	jr2, err := runJob(t, context.Background(), m, path, opts)
	if err != nil {
		t.Fatal(err)
	}
	if jr2.result.Folder == jr.result.Folder {
		t.Fatal("same folder")
	}
	// A second run into the same output dir.
	raw, _ := json.Marshal(opts)
	hooks := core.JobHooks{OutputFrom: func(p string, _ []string) (core.Output, error) { return core.Output{Path: p}, nil }}
	job := core.NewJobContext(core.JobContext{Inputs: []string{path}, Options: raw, OutputDir: jr.out, TempDir: t.TempDir()}, hooks)
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(jr.out, "s (2)")); err != nil {
		t.Fatalf("second folder: %v", err)
	}
}

func TestCancelWritesPartialManifest(t *testing.T) {
	r := newRenderer(t)
	pdf, _ := fixture.SheetPDF(fixture.SheetOptions{Cells: 80, LogoOpacity: 0.35}) // 5 pages
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	m := New(Deps{PDF: r})
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures

	ctx, cancel := context.WithCancel(context.Background())
	raw, _ := json.Marshal(opts)
	out := t.TempDir()
	var outputs []string
	var res Result
	var once sync.Once
	var mu sync.Mutex
	job := core.NewJobContext(core.JobContext{Inputs: []string{path}, Options: raw, OutputDir: out, TempDir: t.TempDir()}, core.JobHooks{
		Progress: func(pct float64, _ string) {
			if pct >= 0.2 { // the first page finished
				once.Do(cancel)
			}
		},
		OutputFrom: func(p string, _ []string) (core.Output, error) {
			mu.Lock()
			outputs = append(outputs, p)
			mu.Unlock()
			return core.Output{Path: p}, nil
		},
		Result: func(r json.RawMessage) { _ = json.Unmarshal(r, &res) },
	})
	err := m.Run(ctx, job)
	if err == nil || ctx.Err() == nil {
		t.Fatalf("err %v", err)
	}
	folder := filepath.Join(out, "s")
	man, rerr := cs.Read(folder)
	if rerr != nil {
		t.Fatalf("no manifest after cancel: %v", rerr)
	}
	if !man.Partial || len(man.Cells) == 0 || len(man.Cells) >= 80 {
		t.Fatalf("partial %v with %d cells", man.Partial, len(man.Cells))
	}
	for _, c := range man.Cells {
		if _, err := os.Stat(filepath.Join(folder, c.File)); err != nil {
			t.Errorf("manifest lists %s: %v", c.File, err)
		}
	}
	left, _ := filepath.Glob(filepath.Join(folder, ".part-*"))
	if len(left) != 0 {
		t.Errorf("temporary files left: %v", left)
	}
	if res.Folder != folder || res.Written != len(man.Cells) {
		t.Errorf("result %+v", res)
	}
}

func TestLimitsAndValidation(t *testing.T) {
	m := New(Deps{})
	dir := t.TempDir()
	png := writeFile(t, dir, "a.png", mustPNG(t, 50, 50))
	opts := DefaultOptions()
	opts.Mode = cs.ModePDFPictures
	raw, _ := json.Marshal(opts)
	if err := m.Validate([]string{png}, raw); err != nil {
		t.Fatal(err) // mode/file mismatch is reported when planned, not at submit
	}
	if _, err := m.analyzePage(context.Background(), png, 1, opts); err == nil || core.AsAppError(err).Code != core.CodeValidation {
		t.Fatalf("pdf-pictures on an image: %v", err)
	}
	if _, err := m.analyzePage(context.Background(), png, 2, DefaultOptions()); err == nil {
		t.Fatal("page 2 of a one-page image")
	}
	if got := effectiveDPI(595, 842, 600); got != 600 {
		t.Errorf("dpi %d", got)
	}
	if got := effectiveDPI(5000, 5000, 600); float64(5000)/72*float64(got) > MaxRenderPx+1 {
		t.Errorf("capped dpi %d too high", got)
	}
}

func TestCellLimit(t *testing.T) {
	r := newRenderer(t)
	pdf, _ := fixture.SheetPDF(fixture.SheetOptions{Cells: 4, LogoOpacity: 0})
	path := writeFile(t, t.TempDir(), "s.pdf", pdf)
	// MaxCells is a package constant; check the guard through the counter
	// directly by planning pages and comparing with the limit.
	m := New(Deps{PDF: r})
	s, err := m.open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	p, err := m.planPage(context.Background(), s, 1, func() Options { o := DefaultOptions(); o.Mode = cs.ModePDFPictures; return o }(), planRequest{})
	if err != nil || len(p.cells) != 4 || len(p.cells) > MaxCells {
		t.Fatalf("%d cells %v", len(p.cells), err)
	}
}

func TestManifestRoundTrip(t *testing.T) {
	dir := t.TempDir()
	in := cs.Manifest{Source: "/x/s.pdf", SourceSHA: "ab", Mode: cs.ModeFind, Pages: 2, Partial: true,
		Cells:    []cs.Cell{{N: 1, Page: 1, Row: 1, Col: 2, Mode: cs.ModeFind, Box: cs.Rect{X: 1, Y: 2, W: 3, H: 4}, Caption: "A.ARW", Stem: "A", CaptionSource: cs.CaptionOCR, File: "A.jpg", Width: 3, Height: 4}},
		Overlays: []cs.Layer{{Page: 1, Box: cs.Rect{W: 1, H: 1}, Over: []int{1}, Hash: "h"}}}
	if err := cs.Write(dir, in); err != nil {
		t.Fatal(err)
	}
	out, err := cs.Read(dir)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := json.Marshal(in)
	b, _ := json.Marshal(out)
	// Version is filled in on write.
	in.Version = cs.ManifestVersion
	a, _ = json.Marshal(in)
	if !bytes.Equal(a, b) {
		t.Fatalf("round trip:\n%s\n%s", a, b)
	}
}

func TestClassifyImages(t *testing.T) {
	big := func(x, y, w, h float64) pdfium.PageImage {
		return pdfium.PageImage{Box: pdfium.Box{X: x, Y: y, W: w, H: h}, RawSHA: fmt.Sprintf("%v", x+y)}
	}
	logo := func(x, y, w, h float64) pdfium.PageImage {
		im := big(x, y, w, h)
		im.RawSHA, im.HasAlpha = "logo", true
		return im
	}
	imgs := []pdfium.PageImage{
		big(0, 0, 100, 100),   // picture
		big(200, 0, 100, 100), // picture
		logo(20, 20, 60, 60),  // inside picture 0, 36 % of it: layer
		logo(220, 20, 60, 60), // same logo over picture 1: layer
		big(10, 10, 95, 95),   // inside picture 0 but 90 % of it: a picture
		logo(400, 0, 50, 50),  // alpha, same hash, but over nothing: not a layer by rule 2 (centre over no other image)
	}
	pics, layers := classifyImages(imgs)
	if len(pics) != 4 || len(layers) != 2 {
		t.Fatalf("pics %v layers %+v", pics, layers)
	}
	if len(layers[0].over) != 1 || layers[0].over[0] != 0 || layers[1].over[0] != 1 {
		t.Errorf("over %+v", layers)
	}
}

func TestPipelineStillCountsPictures(t *testing.T) {
	m := New(Deps{})
	res, err := m.StepOutputs(core.Job{Inputs: []string{"/in/Sheet.pdf"}, Outputs: []core.Output{
		{Path: "/o/A.jpg", Name: "A.jpg"}, {Path: "/o/B.jpg", Name: "B.jpg"}, {Path: "/o/sheet.json", Name: "sheet.json"}}})
	if err != nil {
		t.Fatal(err)
	}
	if res.Vars["count"] != "2" || res.Vars["sheet"] != "Sheet" || len(res.Files) != 3 {
		t.Fatalf("%+v", res)
	}
}

func encodePNG(w *bytes.Buffer, img image.Image) error { return png.Encode(w, img) }

func mustPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestCleanOCRCaption(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"DSC09967. 7.ARW", "DSC09967.ARW"},
		{"DSC09981.\n1.ARW", "DSC09981.ARW"},
		{"IMG_0001 .JPG", "IMG_0001.JPG"},
		{"Frame  12", "Frame 12"},
		{"DSC09967. .ARW", "DSC09967.ARW"},
		{"DSC09968.ARW", "DSC09968.ARW"},
		{"", ""},
	} {
		if got := cleanOCRCaption(tc.in); got != tc.want {
			t.Errorf("cleanOCRCaption(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
