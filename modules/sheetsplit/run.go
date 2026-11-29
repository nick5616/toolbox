package sheetsplit

import (
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
	"toolbox/core/par"
)

// partFile is a picture written under a temporary name until the whole
// sheet's numbering is known.
type partFile struct {
	path     string
	ext      string
	w, h     int
	exact    bool
	hasPart  bool // written (a skipped cell has none)
	warnText string
}

type pageOut struct {
	plan  *pagePlanData
	files []partFile // parallel to plan.cells
}

// Run implements core.Module: one sheet in, a folder of pictures and a
// sheet.json out.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	opts, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	if err := opts.Validate(); err != nil {
		return err
	}
	if len(job.Inputs) != 1 {
		return core.ValidationError("Give one contact sheet per job", nil)
	}
	path := job.Inputs[0]
	s, err := m.open(ctx, path)
	if err != nil {
		return err
	}
	job.SetTitle(filepath.Base(path))
	job.Progress(core.IndeterminateProgress, "Reading "+filepath.Base(path))

	folder, err := uniqueDir(job.OutputDir, s.stem())
	if err != nil {
		return err
	}
	ocrTmp := filepath.Join(job.TempDir, "ocr")

	results := make([]*pageOut, s.pages)
	var done, total atomic.Int64
	limit := par.CPUHalf()
	if opts.Mode == cs.ModePDFPictures {
		limit = 2
	}
	werr := par.ForEach(ctx, s.pages, limit, func(ctx context.Context, i int) error {
		po, err := m.runPage(ctx, s, i+1, opts, folder, ocrTmp)
		if err != nil {
			return err
		}
		results[i] = po
		if n := total.Add(int64(len(po.plan.cells))); n > MaxCells {
			return core.ValidationError(fmt.Sprintf("This sheet holds more than %d pictures", MaxCells), nil)
		}
		job.Progress(float64(done.Add(1))/float64(s.pages), fmt.Sprintf("Page %d of %d", done.Load(), s.pages))
		return nil
	})
	cancelled := werr != nil && ctx.Err() != nil
	if werr != nil && !cancelled {
		cleanupParts(results)
		_ = os.RemoveAll(folder)
		return werr
	}

	res, merr := m.finish(ctx, job, s, opts, folder, results, cancelled)
	removeParts(folder)
	if merr != nil {
		return merr
	}
	if err := job.SetResult(res); err != nil {
		return err
	}
	if cancelled {
		return ctx.Err()
	}
	return nil
}

// runPage plans one page and writes its pictures under temporary names.
func (m *Module) runPage(ctx context.Context, s *sheetSrc, page int, opts Options, folder, ocrTmp string) (*pageOut, error) {
	p, err := m.planPage(ctx, s, page, opts, planRequest{decode: true, ocr: true, tmp: ocrTmp})
	if err != nil {
		return nil, err
	}
	po := &pageOut{plan: p, files: make([]partFile, len(p.cells))}
	var rendered *pageImage // the page rendered once, for cells cropped from it
	for k := range p.cells {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		c := &p.cells[k]
		if c.Skipped != "" {
			continue
		}
		part := filepath.Join(folder, fmt.Sprintf(".part-%d-%d", page, k))
		var pf partFile
		switch {
		case p.mode == cs.ModePDFPictures && c.Pic != nil && !c.Edited && !opts.IncludeLayers:
			pf, err = writePicture(part, c, opts.Format)
		default:
			var src image.Image
			var scale float64
			if p.mode == cs.ModePDFPictures {
				if rendered == nil {
					pi, err := m.loadPage(ctx, s, page, opts.DPI, false)
					if err != nil {
						return nil, err
					}
					rendered = &pi
				}
				src, scale = rendered.img, rendered.scale
			} else {
				src, scale = p.img.img, 1
			}
			crop := cropRect(src, scaleRect(c.Box, scale))
			if crop.Bounds().Dx() < 1 || crop.Bounds().Dy() < 1 {
				c.Skipped = "too-small"
				continue
			}
			pf, err = writeImage(part, crop, opts.Format, false)
		}
		if err != nil {
			return nil, err
		}
		po.files[k] = pf
	}
	p.img = nil // let the page go
	return po, nil
}

// writePicture writes an embedded PDF picture: unchanged when it is a plain
// JPEG file (Format not PNG), else decoded.
func writePicture(part string, c *cell, format OutFormat) (partFile, error) {
	im := c.Pic
	if format != FormatPNG && isExactJPEG(im) {
		w, h := pictureSize(im)
		if err := os.WriteFile(part+".jpg", im.Raw, 0o644); err != nil {
			return partFile{}, fmt.Errorf("write picture: %w", err)
		}
		return partFile{path: part + ".jpg", ext: ".jpg", w: w, h: h, exact: true, hasPart: true}, nil
	}
	img, ok := decodePicture(im)
	if !ok {
		return partFile{}, core.Errorf(core.CodeValidation, "Couldn't decode a picture on page (%s)", strings.Join(im.Filters, ","))
	}
	return writeImage(part, img, format, true)
}

// writeImage encodes img: PNG, or JPEG q 95. Format keep means JPEG for
// crops of the page and PNG for pictures decoded from the PDF.
func writeImage(part string, img image.Image, format OutFormat, embedded bool) (partFile, error) {
	asPNG := format == FormatPNG || (format == FormatKeep && embedded)
	ext := ".jpg"
	if asPNG {
		ext = ".png"
	}
	f, err := os.Create(part + ext)
	if err != nil {
		return partFile{}, fmt.Errorf("write picture: %w", err)
	}
	if asPNG {
		err = (&png.Encoder{CompressionLevel: png.DefaultCompression}).Encode(f, img)
	} else {
		err = jpeg.Encode(f, flatten(img), &jpeg.Options{Quality: 95})
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(part + ext)
		return partFile{}, fmt.Errorf("write picture: %w", err)
	}
	b := img.Bounds()
	return partFile{path: part + ext, ext: ext, w: b.Dx(), h: b.Dy(), hasPart: true}, nil
}

// flatten composites img over white when it has transparency (JPEG has none).
func flatten(img image.Image) image.Image {
	if o, ok := img.(interface{ Opaque() bool }); ok && o.Opaque() {
		return img
	}
	b := img.Bounds()
	out := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(out, out.Bounds(), &image.Uniform{color.White}, image.Point{}, draw.Src)
	draw.Draw(out, out.Bounds(), img, b.Min, draw.Over)
	return out
}

// removeParts deletes temporary picture files left in folder (by pages that
// were cancelled half way).
func removeParts(folder string) {
	if left, err := filepath.Glob(filepath.Join(folder, ".part-*")); err == nil {
		for _, f := range left {
			_ = os.Remove(f)
		}
	}
}

func cleanupParts(results []*pageOut) {
	for _, po := range results {
		if po == nil {
			continue
		}
		for _, f := range po.files {
			if f.hasPart {
				_ = os.Remove(f.path)
			}
		}
	}
}

// finish numbers and names the pictures of the pages that completed, moves
// them into place and writes the manifest.
func (m *Module) finish(ctx context.Context, job *core.JobContext, s *sheetSrc, opts Options, folder string, results []*pageOut, partial bool) (Result, error) {
	var pages []*pageOut
	total := 0
	for _, po := range results {
		if po != nil {
			pages = append(pages, po)
			total += len(po.plan.cells)
		}
	}
	written := 0
	for _, po := range pages {
		for _, f := range po.files {
			if f.hasPart {
				written++
			}
		}
	}
	if written == 0 && !partial {
		cleanupParts(results)
		_ = os.RemoveAll(folder)
		return Result{}, m.nothingFound(s, opts, pages, total)
	}
	if !partial && total <= 1 && opts.Mode != cs.ModeGrid && opts.Mode != cs.ModePDFPictures && pages[0].plan.mode == cs.ModeFind {
		cleanupParts(results)
		_ = os.RemoveAll(folder)
		return Result{}, core.ValidationError(fmt.Sprintf(gridMessage, pages[0].plan.page), nil)
	}

	man := cs.Manifest{
		Version: cs.ManifestVersion, Source: s.path, Pages: s.pages, Partial: partial,
		CreatedAt: time.Now().UnixMilli(), Mode: opts.Mode,
	}
	if sum, err := fileSHA(s.path); err == nil {
		man.SourceSHA = sum
	}
	nm := newNamer()
	var outputs []string
	named, skipped := 0, 0
	warns := []string{}
	n := 0
	for _, po := range pages {
		p := po.plan
		if p.warning != "" && !contains(warns, p.warning) {
			warns = append(warns, p.warning)
		}
		ids := map[int]int{} // cell id → manifest N
		for k := range p.cells {
			ids[p.cells[k].id] = n + k + 1
		}
		for k := range p.cells {
			c := p.cells[k]
			n++
			stem := stemFor(c)
			mc := cs.Cell{N: n, Page: p.page, Row: c.Row, Col: c.Col, Mode: p.mode, Box: c.Box, Caption: c.Caption,
				Stem: stem, CaptionSource: c.CapSource, Skipped: c.Skipped}
			if c.Caption == "" {
				mc.CaptionSource = cs.CaptionNone
			}
			if f := po.files[k]; f.hasPart && c.Skipped == "" {
				name := nm.unique(fileStem(opts.Name, opts.Pattern, nameInfo{
					Sheet: s.stem(), Page: p.page, Row: c.Row, Col: c.Col, N: n, Total: total, Caption: stem,
				}), f.ext)
				if err := os.Rename(f.path, filepath.Join(folder, name)); err != nil {
					cleanupParts(results)
					return Result{}, fmt.Errorf("name picture: %w", err)
				}
				mc.File, mc.Width, mc.Height, mc.Exact = name, f.w, f.h, f.exact
				outputs = append(outputs, filepath.Join(folder, name))
				if stem != "" && opts.Name == NameCaptions {
					named++
				}
			} else if c.Skipped != "" {
				skipped++
			}
			man.Cells = append(man.Cells, mc)
		}
		for _, l := range p.layers {
			ly := cs.Layer{Page: p.page, Box: l.Box, Hash: l.Hash, Over: []int{}}
			for _, id := range l.Over {
				if v, ok := ids[id]; ok {
					ly.Over = append(ly.Over, v)
				}
			}
			man.Overlays = append(man.Overlays, ly)
		}
	}
	man.Mode = resolvedMode(pages, opts.Mode)
	for _, p := range outputs {
		if _, err := job.OutputFrom(p, s.path); err != nil {
			return Result{}, err
		}
	}
	if err := cs.Write(folder, man); err != nil {
		return Result{}, err
	}
	manifest := filepath.Join(folder, cs.ManifestName)
	if _, err := job.OutputFrom(manifest, s.path); err != nil {
		return Result{}, err
	}
	if len(warns) > 3 {
		warns = append(warns[:3], fmt.Sprintf("and %d more pages", len(warns)-3))
	}
	return Result{Folder: folder, Manifest: manifest, Written: len(outputs), Skipped: skipped, Pages: s.pages,
		Mode: man.Mode, Named: named, Warning: strings.Join(warns, " ")}, nil
}

func contains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}

// resolvedMode is the mode a manifest records: PDF pictures when any page
// used it, else the mode the pages were found in.
func resolvedMode(pages []*pageOut, asked cs.SplitMode) cs.SplitMode {
	var first cs.SplitMode
	for _, po := range pages {
		if po.plan.mode == cs.ModePDFPictures {
			return cs.ModePDFPictures
		}
		if first == "" {
			first = po.plan.mode
		}
	}
	if first != "" {
		return first
	}
	if asked == cs.ModeAuto {
		return cs.ModeFind
	}
	return asked
}

// nothingFound is the error when no picture was written at all.
func (m *Module) nothingFound(s *sheetSrc, opts Options, pages []*pageOut, total int) error {
	if len(pages) > 0 {
		if pages[0].plan.mode == cs.ModePDFPictures && total == 0 {
			return core.ValidationError("This PDF has no embedded pictures. Switch to Find on page.", map[string]string{"mode": "No embedded pictures"})
		}
		if total > 0 {
			return core.ValidationError("Every picture on this sheet was left out or is too small", nil)
		}
		if w := pages[0].plan.warning; w != "" {
			return core.ValidationError(w, nil)
		}
	}
	return core.ValidationError("No pictures were found on this sheet. Try Grid to draw it.", nil)
}

func fileSHA(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}
