package fixture

import (
	"bytes"
	"context"
	"image/jpeg"
	"math"
	"path/filepath"
	"testing"

	"toolbox/core/pdfium"
)

func TestSheetPDFReadsBack(t *testing.T) {
	pdf, tr := SheetPDF(SheetOptions{LogoOpacity: 0.35})
	if tr.Pages != 2 || len(tr.Cells) != 20 || len(tr.Layers) != 20 {
		t.Fatalf("truth: pages %d cells %d layers %d", tr.Pages, len(tr.Cells), len(tr.Layers))
	}
	if tr.Cells[1].Row != 1 || tr.Cells[1].Col != 2 || tr.Cells[1].Caption != "TST00002.ARW" {
		t.Fatalf("reading order: %+v", tr.Cells[1])
	}
	r := pdfium.New(filepath.Join(t.TempDir(), "cache"))
	defer r.Close()
	ctx := context.Background()
	src := pdfium.BytesSource(pdf)
	imgs, err := r.PageImages(ctx, src, "", 1, pdfium.PageImagesOptions{MinSide: 64})
	if err != nil {
		t.Fatal(err)
	}
	// 16 pictures (drawn column by column) then 16 logo layers.
	if len(imgs) != 32 {
		t.Fatalf("page 1 images = %d", len(imgs))
	}
	byRaw := map[string]bool{}
	for _, c := range tr.Cells {
		byRaw[string(c.JPEG)] = true
	}
	for i, im := range imgs[:16] {
		if !pdfium.IsJPEGOnly(im.Filters) || !byRaw[string(im.Raw)] || im.HasAlpha {
			t.Fatalf("picture %d: filters %v alpha %v raw match %v", i, im.Filters, im.HasAlpha, byRaw[string(im.Raw)])
		}
	}
	// Column-by-column: the second drawn picture is row 2, col 1.
	want := tr.Cells[4].Box
	if got := imgs[1].Box; math.Abs(got.X-want.X) > 0.5 || math.Abs(got.Y-want.Y) > 0.5 {
		t.Fatalf("second drawn box %+v, want %+v", got, want)
	}
	for _, im := range imgs[16:] {
		if !im.HasAlpha || im.RawSHA != imgs[16].RawSHA {
			t.Fatalf("logo layer: alpha %v sha %s", im.HasAlpha, im.RawSHA)
		}
	}
	words, err := r.PageWords(ctx, src, "", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(words) != 16 || words[0].Text != "TST00001.ARW" {
		t.Fatalf("words = %d, first %+v", len(words), words)
	}
	// The caption sits just under its picture.
	if c := tr.Cells[0].Box; words[0].Box.Y < c.Y+c.H || words[0].Box.Y > c.Y+c.H+20 {
		t.Fatalf("caption at %+v, picture %+v", words[0].Box, c)
	}
	if _, err := jpeg.Decode(bytes.NewReader(imgs[0].Raw)); err != nil {
		t.Fatalf("raw picture isn't a JPEG: %v", err)
	}

	// Flattened and scanned versions render.
	pages, err := RenderPages(ctx, r, pdf, 100)
	if err != nil || len(pages) != 2 {
		t.Fatalf("render: %d %v", len(pages), err)
	}
	flat := FlatPDF(pages)
	fl, err := r.PageImages(ctx, pdfium.BytesSource(flat), "", 1, pdfium.PageImagesOptions{})
	if err != nil || len(fl) != 1 {
		t.Fatalf("flat page images = %d %v", len(fl), err)
	}
	scan, fwd := Scan(pages[0], 1.2, 7)
	if scan.Bounds() != pages[0].Bounds() {
		t.Fatal("scan size")
	}
	if x, y := fwd(float64(scan.Bounds().Dx())/2, float64(scan.Bounds().Dy())/2); math.Abs(x-float64(scan.Bounds().Dx())/2) > 1e-9 || math.Abs(y-float64(scan.Bounds().Dy())/2) > 1e-9 {
		t.Fatal("centre moves")
	}
}

func TestIrregularAndLogo(t *testing.T) {
	img, boxes := Irregular()
	if len(boxes) != 13 || img.Bounds().Dx() != 1600 {
		t.Fatalf("irregular: %d boxes", len(boxes))
	}
	logo := Logo(360, 240)
	opaque, clear := 0, 0
	for i := 3; i < len(logo.Pix); i += 4 {
		switch logo.Pix[i] {
		case 255:
			opaque++
		case 0:
			clear++
		}
	}
	if opaque == 0 || clear == 0 {
		t.Fatalf("logo alpha: %d opaque, %d clear", opaque, clear)
	}
	a, b := Photo(3, 50, 50), Photo(3, 50, 50)
	if !bytes.Equal(a.Pix, b.Pix) {
		t.Fatal("Photo isn't deterministic")
	}
}
