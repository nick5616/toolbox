package sheetsplit

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

// planRequest says how deep a page is planned.
type planRequest struct {
	cache  bool   // keep the rendered page for the preview
	decode bool   // PDF pictures: decode the ones that aren't plain JPEG (to write them)
	ocr    bool   // read caption bands through OCR
	tmp    string // scratch dir for OCR crops
}

const gridMessage = "Couldn't find a grid on page %d. Use Grid to draw it."

// planPage plans one page (1-based) in the effective mode, applies the user's
// edits and reads OCR captions.
func (m *Module) planPage(ctx context.Context, s *sheetSrc, page int, opts Options, rq planRequest) (*pagePlanData, error) {
	mode := opts.Mode
	if mode == cs.ModePDFPictures && !s.pdf {
		return nil, core.ValidationError("Pictures can only be taken out of PDFs. Switch to Find on page.", map[string]string{"mode": "Not a PDF"})
	}
	var p *pagePlanData
	var err error
	switch {
	case mode == cs.ModePDFPictures, mode == cs.ModeAuto && s.pdf:
		p, err = m.planPDFPage(ctx, s, page, opts, rq.decode)
		if err != nil {
			return nil, err
		}
		if mode == cs.ModeAuto && len(p.cells) < 2 {
			p, err = m.planFindPage(ctx, s, page, opts, rq, false)
		}
	case mode == cs.ModeGrid:
		p, err = m.planFindPage(ctx, s, page, opts, rq, true)
	default:
		p, err = m.planFindPage(ctx, s, page, opts, rq, false)
	}
	if err != nil {
		return nil, err
	}
	if p.mode == cs.ModePDFPictures {
		w, h := p.w, p.h
		p.renderScale = float64(effectiveDPI(w, h, opts.DPI)) / 72
		applyEdits(p, editsFor(opts.Edits, page))
		if len(p.cells) == 0 {
			p.warning = "No pictures on page " + fmt.Sprint(page)
		}
		return p, nil
	}
	applyEdits(p, editsFor(opts.Edits, page))
	markSmall(p.cells, float64(opts.MinSide))
	if rq.ocr && opts.Captions && p.hasBand && m.ocrReady() && p.img != nil {
		if err := m.readOCRCaptions(ctx, p.img.img, p.cells, rq.tmp); err != nil {
			return nil, err
		}
	}
	if opts.Captions && p.hasBand && !m.ocrReady() {
		p.warning = strings.TrimSpace(p.warning + " " + ocrInstallHint + ".")
	}
	return p, nil
}

// planFindPage is Find on page (grid false) or the user's grid (true).
func (m *Module) planFindPage(ctx context.Context, s *sheetSrc, page int, opts Options, rq planRequest, grid bool) (*pagePlanData, error) {
	pi, err := m.loadPage(ctx, s, page, opts.DPI, rq.cache)
	if err != nil {
		return nil, err
	}
	fp := findParams{Sensitivity: opts.Sensitivity, Trim: opts.Trim}
	var boxes []foundBox
	img := toRGBA(pi.img)
	mode := cs.ModeFind
	if grid {
		mode = cs.ModeGrid
		boxes, img, err = gridPage(ctx, img, opts.Grid, fp)
	} else {
		var res findResult
		res, err = findBoxes(ctx, img, fp)
		boxes, img = res.boxes, res.img
	}
	if err != nil {
		return nil, err
	}
	w, h := float64(img.Rect.Dx()), float64(img.Rect.Dy())
	p := &pagePlanData{page: page, mode: mode, unit: "px", w: w, h: h, img: &pageImage{img: img, scale: pi.scale}, renderScale: 1}
	for i, b := range boxes {
		c := cell{id: i, Box: b.box, CapBox: b.capBox, Mode: mode, CapSource: cs.CaptionNone}
		if b.capBox.W > 0 {
			p.hasBand = true
		}
		p.cells = append(p.cells, c)
	}
	orderCells(p.cells, w, h)
	if len(p.cells) <= 1 && !grid {
		p.warning = fmt.Sprintf(gridMessage, page)
	}
	return p, nil
}

// uniqueDir creates parent/stem, or parent/stem (2), (3)…, and returns it.
func uniqueDir(parent, stem string) (string, error) {
	stem = sanitizeName(stem)
	if stem == "" {
		stem = "Contact sheet"
	}
	for i := 1; ; i++ {
		name := stem
		if i > 1 {
			name = fmt.Sprintf("%s (%d)", stem, i)
		}
		dir := filepath.Join(parent, name)
		err := os.Mkdir(dir, 0o755)
		if err == nil {
			return dir, nil
		}
		if !os.IsExist(err) {
			if mk := os.MkdirAll(parent, 0o755); mk != nil {
				return "", fmt.Errorf("create output folder: %w", mk)
			}
			if err2 := os.Mkdir(dir, 0o755); err2 == nil {
				return dir, nil
			} else if !os.IsExist(err2) {
				return "", fmt.Errorf("create output folder: %w", err2)
			}
		}
	}
}
