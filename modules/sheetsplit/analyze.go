package sheetsplit

import (
	"bytes"
	"context"
	"encoding/base64"
	"image/jpeg"
	"math"
	"strconv"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
	"toolbox/core/par"
)

const previewLong = 1400

// prepare validates the options and the file and opens the sheet.
func (m *Module) prepare(ctx context.Context, path string, opts Options) (*sheetSrc, error) {
	if err := opts.Validate(); err != nil {
		return nil, err
	}
	if err := core.ValidateFileInputs([]string{path}, Accepts()); err != nil {
		return nil, err
	}
	return m.open(ctx, path)
}

// analyze is Service.Analyze.
func (m *Module) analyze(ctx context.Context, path string, opts Options) (SheetPlan, error) {
	s, err := m.prepare(ctx, path, opts)
	if err != nil {
		return SheetPlan{}, err
	}
	out := SheetPlan{Path: path, Pages: s.pages, Mode: opts.Mode}
	if s.pdf {
		// Does the PDF carry pictures? Look at its first pages.
		for p := 1; p <= min(s.pages, 5) && !out.HasPictures; p++ {
			pl, err := m.planPDFPage(ctx, s, p, Options{MinSide: opts.MinSide}, false)
			if err != nil {
				return SheetPlan{}, err
			}
			out.HasPictures = len(pl.cells) >= 2
		}
		if words, err := m.d.PDF.PageWords(ctx, s.src, "", 1); err == nil {
			out.HasText = len(words) > 0
		}
	}
	if out.Mode == cs.ModeAuto {
		out.Mode = cs.ModeFind
		if out.HasPictures {
			out.Mode = cs.ModePDFPictures
		}
	}
	first, err := m.analyzePageOn(ctx, s, 1, opts)
	if err != nil {
		return SheetPlan{}, err
	}
	out.First = first
	out.Warning = first.Warning

	count := func(pl PagePlan) int {
		n := 0
		for _, c := range pl.Cells {
			if c.Skipped == "" {
				n++
			}
		}
		return n
	}
	// Estimate on cheaper renders: counting doesn't need 300 dpi or OCR.
	eo := opts
	eo.DPI = min(eo.DPI, 150)
	eo.Edits = nil
	pagesFor := func(from, to int) (int, error) {
		sum := make([]int, to-from+1)
		limit := par.CPUHalf()
		if out.Mode == cs.ModePDFPictures {
			limit = 2
		}
		err := par.ForEach(ctx, len(sum), limit, func(ctx context.Context, i int) error {
			p, err := m.planPage(ctx, s, from+i, eo, planRequest{})
			if err != nil {
				return err
			}
			for _, c := range p.cells {
				if c.Skipped == "" {
					sum[i]++
				}
			}
			return nil
		})
		t := 0
		for _, n := range sum {
			t += n
		}
		return t, err
	}
	total := count(first)
	switch {
	case s.pages == 1:
		out.Estimate, out.Exact = total, true
	case out.Mode == cs.ModePDFPictures || s.pages <= 20:
		n, err := pagesFor(2, s.pages)
		if err != nil {
			return SheetPlan{}, err
		}
		out.Estimate, out.Exact = total+n, true
	default:
		n, err := pagesFor(2, 3)
		if err != nil {
			return SheetPlan{}, err
		}
		out.Estimate = int(math.Round(float64(total+n) / 3 * float64(s.pages)))
	}
	return out, nil
}

// analyzePage is Service.AnalyzePage.
func (m *Module) analyzePage(ctx context.Context, path string, page int, opts Options) (PagePlan, error) {
	s, err := m.prepare(ctx, path, opts)
	if err != nil {
		return PagePlan{}, err
	}
	return m.analyzePageOn(ctx, s, page, opts)
}

func (m *Module) analyzePageOn(ctx context.Context, s *sheetSrc, page int, opts Options) (PagePlan, error) {
	if page < 1 || page > s.pages {
		return PagePlan{}, core.ValidationError("That page doesn't exist", map[string]string{"page": "Pages are 1 to " + strconv.Itoa(s.pages)})
	}
	p, err := m.planPage(ctx, s, page, opts, planRequest{cache: true, ocr: true, tmp: m.previewTmp()})
	if err != nil {
		return PagePlan{}, err
	}
	url, scale, err := m.preview(ctx, s, p, opts)
	if err != nil {
		return PagePlan{}, err
	}
	pp := toPagePlan(p, s, opts)
	pp.Preview, pp.PreviewScale = url, scale
	return pp, nil
}

func (m *Module) previewTmp() string {
	if m.d.TmpDir == "" {
		return ""
	}
	return m.d.TmpDir
}

// preview renders the page as a JPEG data URL (≤ 1400 px) and returns how
// many of its pixels one page unit covers.
func (m *Module) preview(ctx context.Context, s *sheetSrc, p *pagePlanData, opts Options) (string, float64, error) {
	var scale float64
	var src pageImage
	if p.mode == cs.ModePDFPictures {
		dpi := int(float64(previewLong) / (math.Max(p.w, p.h) / 72))
		pi, err := m.loadPage(ctx, s, p.page, max(dpi, 36), true)
		if err != nil {
			return "", 0, err
		}
		src, scale = pi, pi.scale
	} else {
		src, scale = *p.img, 1
	}
	small, f := downscale(toRGBA(src.img), previewLong)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, small, &jpeg.Options{Quality: 82}); err != nil {
		return "", 0, err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), scale / f, nil
}

// plannedExt is the extension a cell would be written with and whether its
// bytes are the embedded stream unchanged.
func plannedExt(opts Options, p *pagePlanData, c cell) (string, bool) {
	if p.mode == cs.ModePDFPictures && c.Pic != nil && !c.Edited && !opts.IncludeLayers {
		if opts.Format != FormatPNG && isExactJPEG(c.Pic) {
			return ".jpg", true
		}
		if opts.Format == FormatJPEG {
			return ".jpg", false
		}
		return ".png", false
	}
	if opts.Format == FormatPNG {
		return ".png", false
	}
	return ".jpg", false
}

// toPagePlan converts the engine's plan to the bindings type.
func toPagePlan(p *pagePlanData, s *sheetSrc, opts Options) PagePlan {
	pp := PagePlan{Page: p.page, Mode: p.mode, Unit: p.unit, Width: p.w, Height: p.h,
		Cells: []PlanCell{}, Layers: []cs.Rect{}, Warning: p.warning}
	nm := newNamer()
	for i, c := range p.cells {
		stem := stemFor(c)
		ext, exact := plannedExt(opts, p, c)
		pc := PlanCell{N: i + 1, Row: c.Row, Col: c.Col, Box: c.Box, Caption: c.Caption, CaptionSource: c.CapSource,
			Skipped: c.Skipped, Exact: exact}
		if c.Caption == "" {
			pc.CaptionSource = cs.CaptionNone
		}
		if c.Skipped == "" {
			pc.Name = nm.unique(fileStem(opts.Name, opts.Pattern, nameInfo{
				Sheet: s.stem(), Page: p.page, Row: c.Row, Col: c.Col, N: i + 1, Total: len(p.cells), Caption: stem,
			}), ext)
		}
		if c.Pic != nil && !c.Edited && !opts.IncludeLayers {
			pc.PixelW, pc.PixelH = pictureSize(c.Pic)
		} else {
			sc := p.renderScale
			if sc <= 0 {
				sc = 1
			}
			pc.PixelW, pc.PixelH = int(math.Round(c.Box.W*sc)), int(math.Round(c.Box.H*sc))
		}
		pp.Cells = append(pp.Cells, pc)
	}
	for _, l := range p.layers {
		pp.Layers = append(pp.Layers, l.Box)
	}
	return pp
}
