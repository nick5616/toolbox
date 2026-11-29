package sheetsplit

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"math"

	cs "toolbox/core/contactsheet"
	"toolbox/core/pdfium"
)

// planPDFPage lists the page's pictures and layers (SPEC §4.2). decode asks
// PDFium to decode pictures that aren't plain JPEG (needed to write them).
func (m *Module) planPDFPage(ctx context.Context, s *sheetSrc, page int, opts Options, decode bool) (*pagePlanData, error) {
	w, h, err := m.d.PDF.PageSize(ctx, s.src, "", page)
	if err != nil {
		return nil, err
	}
	imgs, err := m.d.PDF.PageImages(ctx, s.src, "", page, pdfium.PageImagesOptions{MinSide: opts.MinSide})
	if err != nil {
		return nil, err
	}
	p := &pagePlanData{page: page, mode: cs.ModePDFPictures, unit: "pt", w: w, h: h}
	pics, layers := classifyImages(imgs)
	if decode {
		// Decode only pictures that aren't plain JPEG, never layers (a page can
		// carry a dozen 7200 × 4800 logo overlays).
		var need []int
		for _, i := range pics {
			if !pdfium.IsJPEGOnly(imgs[i].Filters) {
				need = append(need, imgs[i].Index)
			}
		}
		dec, err := m.d.PDF.DecodeImages(ctx, s.src, "", page, need)
		if err != nil {
			return nil, err
		}
		for _, i := range pics {
			if img, ok := dec[imgs[i].Index]; ok {
				imgs[i].Decoded = img
			}
		}
	}
	for k, i := range pics {
		im := imgs[i]
		p.cells = append(p.cells, cell{id: i, Box: fromBox(im.Box), Pic: &imgs[pics[k]], Mode: cs.ModePDFPictures, CapSource: cs.CaptionNone})
	}
	byIdx := map[int]int{} // image index → cell id (the same)
	for _, i := range pics {
		byIdx[i] = i
	}
	for _, l := range layers {
		ly := layer{Box: fromBox(imgs[l.index].Box), Hash: imgs[l.index].RawSHA}
		for _, pi := range l.over {
			ly.Over = append(ly.Over, byIdx[pi])
		}
		p.layers = append(p.layers, ly)
	}
	if opts.Captions && len(p.cells) > 0 {
		runs, err := m.d.PDF.PageWords(ctx, s.src, "", page)
		if err != nil {
			return nil, err
		}
		p.hasText = len(runs) > 0
		assignPDFCaptions(p.cells, runs)
	}
	orderCells(p.cells, w, h)
	return p, nil
}

type layerRef struct {
	index int   // index into imgs
	over  []int // image indexes of the pictures it covers
}

// classifyImages splits a page's images (drawing order) into pictures and
// layers. An image is a layer when it lies inside an earlier-drawn image
// (≥ 95 % of its area) and is at most 60 % of that image's area, or when it
// has alpha and the same stream appears at least twice on the page over other
// pictures.
func classifyImages(imgs []pdfium.PageImage) (pics []int, layers []layerRef) {
	boxes := make([]cs.Rect, len(imgs))
	for i, im := range imgs {
		boxes[i] = fromBox(im.Box)
	}
	alphaCount := map[string]int{}
	for _, im := range imgs {
		if im.HasAlpha {
			alphaCount[im.RawSHA]++
		}
	}
	isLayer := make([]bool, len(imgs))
	for i := range imgs {
		a := rectArea(boxes[i])
		if a <= 0 {
			isLayer[i] = false
			continue
		}
		for j := 0; j < i; j++ {
			if rectInter(boxes[i], boxes[j]) >= 0.95*a && a <= 0.6*rectArea(boxes[j]) {
				isLayer[i] = true
				break
			}
		}
		if !isLayer[i] && imgs[i].HasAlpha && alphaCount[imgs[i].RawSHA] >= 2 {
			cx, cy := boxes[i].X+boxes[i].W/2, boxes[i].Y+boxes[i].H/2
			for j := range imgs {
				if j != i && imgs[j].RawSHA != imgs[i].RawSHA && inside(boxes[j], cx, cy) {
					isLayer[i] = true
					break
				}
			}
		}
	}
	for i := range imgs {
		if rectArea(boxes[i]) <= 0 {
			continue
		}
		if !isLayer[i] {
			pics = append(pics, i)
		}
	}
	for i := range imgs {
		if !isLayer[i] {
			continue
		}
		l := layerRef{index: i}
		a := rectArea(boxes[i])
		for _, j := range pics {
			if j < i && rectInter(boxes[i], boxes[j]) >= 0.5*a {
				l.over = append(l.over, j)
			}
		}
		if len(l.over) == 0 {
			cx, cy := boxes[i].X+boxes[i].W/2, boxes[i].Y+boxes[i].H/2
			for _, j := range pics {
				if inside(boxes[j], cx, cy) {
					l.over = append(l.over, j)
					break
				}
			}
		}
		layers = append(layers, l)
	}
	return pics, layers
}

func inside(r cs.Rect, x, y float64) bool {
	return x >= r.X && x <= r.X+r.W && y >= r.Y && y <= r.Y+r.H
}

// jpegInfo reads a JPEG's size and whether it is gray or colour (not CMYK).
func jpegInfo(raw []byte) (w, h int, rgbOrGray bool) {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return 0, 0, false
	}
	return cfg.Width, cfg.Height, cfg.ColorModel == color.YCbCrModel || cfg.ColorModel == color.GrayModel
}

// isExactJPEG reports whether the picture's embedded bytes are a JPEG file
// that can be written unchanged: DCT only, in RGB, gray or ICC-based RGB.
func isExactJPEG(im *pdfium.PageImage) bool {
	if im == nil || !pdfium.IsJPEGOnly(im.Filters) {
		return false
	}
	switch im.Colorspace {
	case "DeviceRGB", "DeviceGray", "ICCBased", "CalRGB", "CalGray", "":
	default:
		return false
	}
	_, _, ok := jpegInfo(im.Raw)
	return ok
}

// pictureSize is the pixel size a picture is written at.
func pictureSize(im *pdfium.PageImage) (int, int) {
	if isExactJPEG(im) {
		if w, h, ok := jpegInfo(im.Raw); ok {
			return w, h
		}
	}
	if im.Decoded != nil {
		b := im.Decoded.Bounds()
		return b.Dx(), b.Dy()
	}
	return im.PixelW, im.PixelH
}

// decodePicture returns the picture's pixels: PDFium's decode, or Go's JPEG
// decoder for a DCT stream PDFium didn't decode (CMYK).
func decodePicture(im *pdfium.PageImage) (image.Image, bool) {
	if im.Decoded != nil {
		return im.Decoded, true
	}
	if pdfium.IsJPEGOnly(im.Filters) {
		if img, err := jpeg.Decode(bytes.NewReader(im.Raw)); err == nil {
			return img, true
		}
	}
	return nil, false
}

// cropRect crops img to r (rounded to whole pixels, clamped to the image).
func cropRect(img image.Image, r cs.Rect) *image.RGBA {
	b := img.Bounds()
	x0 := clampInt(int(math.Round(r.X)), 0, b.Dx())
	y0 := clampInt(int(math.Round(r.Y)), 0, b.Dy())
	x1 := clampInt(int(math.Round(r.X+r.W)), x0, b.Dx())
	y1 := clampInt(int(math.Round(r.Y+r.H)), y0, b.Dy())
	out := image.NewRGBA(image.Rect(0, 0, x1-x0, y1-y0))
	if rgba, ok := img.(*image.RGBA); ok {
		for y := y0; y < y1; y++ {
			copy(out.Pix[(y-y0)*out.Stride:(y-y0)*out.Stride+(x1-x0)*4], rgba.Pix[(y+b.Min.Y-rgba.Rect.Min.Y)*rgba.Stride+(x0+b.Min.X-rgba.Rect.Min.X)*4:])
		}
		return out
	}
	for y := y0; y < y1; y++ {
		for x := x0; x < x1; x++ {
			out.Set(x-x0, y-y0, img.At(x+b.Min.X, y+b.Min.Y))
		}
	}
	return out
}

func clampInt(v, lo, hi int) int { return min(max(v, lo), hi) }
