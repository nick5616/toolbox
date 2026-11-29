package sheetsplit

import (
	"context"
	"image"
	"image/png"
	"math"
	"os"
	"sort"
	"strings"
	"unicode"

	cs "toolbox/core/contactsheet"
	"toolbox/core/par"
	"toolbox/core/pdfium"
)

type capCandidate struct {
	cell, run int
	gap       float64
}

// assignPDFCaptions gives every picture the text run under it (SPEC §4.2):
// the nearest run whose centre is horizontally within the picture's box and
// lies below it within 1.2 × the run's height + 25 % of the picture's height;
// failing that, above it by the same rule. Runs on the same line are joined
// with a space. A run belongs to one picture only.
func assignPDFCaptions(cells []cell, runs []pdfium.TextRun) {
	if len(cells) == 0 || len(runs) == 0 {
		return
	}
	used := make([]bool, len(runs))
	for _, below := range []bool{true, false} {
		var cands []capCandidate
		for ci, c := range cells {
			if c.Caption != "" {
				continue
			}
			for ri, r := range runs {
				if used[ri] {
					continue
				}
				cx := r.Box.X + r.Box.W/2
				if cx < c.Box.X || cx > c.Box.X+c.Box.W {
					continue
				}
				var gap float64
				if below {
					gap = r.Box.Y - (c.Box.Y + c.Box.H)
				} else {
					gap = c.Box.Y - (r.Box.Y + r.Box.H)
				}
				// A little overlap is fine (text boxes include their ascent).
				if gap < -0.3*r.Box.H || gap > 1.2*r.Box.H+0.25*c.Box.H {
					continue
				}
				cands = append(cands, capCandidate{ci, ri, math.Abs(gap)})
			}
		}
		sort.SliceStable(cands, func(a, b int) bool { return cands[a].gap < cands[b].gap })
		for _, cd := range cands {
			c := &cells[cd.cell]
			if c.Caption != "" || used[cd.run] {
				continue
			}
			used[cd.run] = true
			parts := []pdfium.TextRun{runs[cd.run]}
			// More runs on the same line, still over this picture.
			for ri, r := range runs {
				if used[ri] {
					continue
				}
				first := runs[cd.run]
				if math.Abs((r.Box.Y+r.Box.H/2)-(first.Box.Y+first.Box.H/2)) > first.Box.H/2 {
					continue
				}
				if cx := r.Box.X + r.Box.W/2; cx < c.Box.X || cx > c.Box.X+c.Box.W {
					continue
				}
				used[ri] = true
				parts = append(parts, r)
			}
			sort.SliceStable(parts, func(a, b int) bool { return parts[a].Box.X < parts[b].Box.X })
			texts := make([]string, len(parts))
			for i, p := range parts {
				texts[i] = p.Text
			}
			if t := cleanCaption(strings.Join(texts, " ")); t != "" {
				c.Caption, c.CapSource = t, cs.CaptionPDFText
			}
		}
	}
}

// cleanCaption trims, collapses runs of white space and keeps one line.
func cleanCaption(s string) string {
	return strings.Join(strings.FieldsFunc(s, unicode.IsSpace), " ")
}

// readOCRCaptions reads the caption band of every cell that has one and no
// caption yet, through Deps.OCR. Bands are cropped from img and written as PNGs
// into tmp. Failures leave the cell without a caption.
func (m *Module) readOCRCaptions(ctx context.Context, img image.Image, cells []cell, tmp string) error {
	if !m.ocrReady() {
		return nil
	}
	var todo []int
	for i, c := range cells {
		if c.Caption == "" && c.CapBox.W > 0 && c.CapBox.H > 0 && c.Skipped == "" {
			todo = append(todo, i)
		}
	}
	if len(todo) == 0 {
		return nil
	}
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return nil
	}
	return par.ForEach(ctx, len(todo), 3, func(ctx context.Context, k int) error {
		i := todo[k]
		band := cropRect(img, cells[i].CapBox)
		if band.Bounds().Dx() < 4 || band.Bounds().Dy() < 4 {
			return nil
		}
		f, err := os.CreateTemp(tmp, "cap-*.png")
		if err != nil {
			return nil
		}
		path := f.Name()
		err = png.Encode(f, band)
		_ = f.Close()
		if err != nil {
			return nil
		}
		defer os.Remove(path)
		text, err := m.d.OCR(ctx, path)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return nil
		}
		if t := cleanCaption(text); t != "" {
			cells[i].Caption, cells[i].CapSource = t, cs.CaptionOCR
		}
		return nil
	})
}

func (m *Module) ocrReady() bool {
	return m.d.OCR != nil && (m.d.OCRReady == nil || m.d.OCRReady())
}

// stemFor is the caption's stem ("" without a caption).
func stemFor(c cell) string {
	if c.Caption == "" {
		return ""
	}
	return cs.StemOf(c.Caption)
}

const ocrInstallHint = "Install Text recognition to name pictures from captions"
