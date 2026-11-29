package pdfium

import (
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	"image/color"
	"math"
	"sort"
	"strings"

	"github.com/klippa-app/go-pdfium"
	"github.com/klippa-app/go-pdfium/enums"
	"github.com/klippa-app/go-pdfium/references"
	"github.com/klippa-app/go-pdfium/requests"

	"toolbox/core"
)

// Box is a rectangle in PDF points with a top-left origin (y grows down), on
// the unrotated page.
type Box struct {
	X, Y, W, H float64
}

// PageImage is one image object of a page, in drawing order (Phase 23).
type PageImage struct {
	Index   int      // the object's index among the page's objects
	Box     Box      // where it is drawn
	PixelW  int      // the image's own pixel size
	PixelH  int      //
	Filters []string // e.g. ["DCTDecode"]; empty for an unfiltered stream
	// Raw is the encoded stream exactly as embedded (a JPEG file for a
	// DCTDecode-only image).
	Raw []byte
	// RawSHA is the hex SHA-256 of Raw (the same picture drawn twice has the
	// same hash).
	RawSHA     string
	Colorspace string // "DeviceRGB", "DeviceGray", "DeviceCMYK", "ICCBased", "Indexed", … ("" unknown)
	// HasAlpha reports whether the object is drawn with transparency (a soft
	// mask, a constant alpha or a non-normal blend).
	HasAlpha bool
	// Decoded is the image's pixels as stored (no soft mask, no page
	// transform), decoded by PDFium. Nil when decoding failed.
	Decoded image.Image
}

// TextRun is a run of text on one line with its box (points, top-left
// origin).
type TextRun struct {
	Text string
	Box  Box
}

// PageImagesOptions controls what PageImages returns.
type PageImagesOptions struct {
	// Decode fills PageImage.Decoded for every image whose filters aren't
	// exactly ["DCTDecode"] (and for those too when DecodeAll).
	Decode    bool
	DecodeAll bool
	// MinSide skips images whose short pixel side is below it (0 = keep all).
	MinSide int
}

func colorspaceName(cs enums.FPDF_COLORSPACE) string {
	switch cs {
	case enums.FPDF_COLORSPACE_DEVICEGRAY:
		return "DeviceGray"
	case enums.FPDF_COLORSPACE_DEVICERGB:
		return "DeviceRGB"
	case enums.FPDF_COLORSPACE_DEVICECMYK:
		return "DeviceCMYK"
	case enums.FPDF_COLORSPACE_CALGRAY:
		return "CalGray"
	case enums.FPDF_COLORSPACE_CALRGB:
		return "CalRGB"
	case enums.FPDF_COLORSPACE_LAB:
		return "Lab"
	case enums.FPDF_COLORSPACE_ICCBASED:
		return "ICCBased"
	case enums.FPDF_COLORSPACE_SEPARATION:
		return "Separation"
	case enums.FPDF_COLORSPACE_DEVICEN:
		return "DeviceN"
	case enums.FPDF_COLORSPACE_INDEXED:
		return "Indexed"
	case enums.FPDF_COLORSPACE_PATTERN:
		return "Pattern"
	}
	return ""
}

// withPage loads page (1-based) once and runs fn with a by-reference Page.
func (r *Renderer) withPage(ctx context.Context, src Source, password string, page int, fn func(inst pdfium.Pdfium, d references.FPDF_DOCUMENT, p requests.Page, w, h float64) error) error {
	if page < 1 {
		return core.ValidationError("Page numbers start at 1", nil)
	}
	return r.with(ctx, src, password, func(inst pdfium.Pdfium, d references.FPDF_DOCUMENT) error {
		pc, err := pageCount(inst, d)
		if err != nil {
			return err
		}
		if page > pc {
			return core.ValidationError(fmt.Sprintf("Page %d doesn't exist (the document has %d)", page, pc), nil)
		}
		w, h, err := pageSize(inst, d, page-1)
		if err != nil {
			return err
		}
		lp, err := inst.FPDF_LoadPage(&requests.FPDF_LoadPage{Document: d, Index: page - 1})
		if err != nil {
			return fmt.Errorf("load page %d: %w", page, err)
		}
		defer func() { _, _ = inst.FPDF_ClosePage(&requests.FPDF_ClosePage{Page: lp.Page}) }()
		return fn(inst, d, requests.Page{ByReference: &lp.Page}, w, h)
	})
}

// PageImages lists the page's (1-based) image objects in drawing order, with
// their placement and their embedded bytes.
func (r *Renderer) PageImages(ctx context.Context, src Source, password string, page int, opts PageImagesOptions) ([]PageImage, error) {
	out := []PageImage{}
	err := r.withPage(ctx, src, password, page, func(inst pdfium.Pdfium, d references.FPDF_DOCUMENT, p requests.Page, _, ph float64) error {
		cnt, err := inst.FPDFPage_CountObjects(&requests.FPDFPage_CountObjects{Page: p})
		if err != nil {
			return fmt.Errorf("count objects: %w", err)
		}
		for i := 0; i < cnt.Count; i++ {
			if err := ctx.Err(); err != nil {
				return err
			}
			obj, err := inst.FPDFPage_GetObject(&requests.FPDFPage_GetObject{Page: p, Index: i})
			if err != nil {
				return fmt.Errorf("object %d: %w", i, err)
			}
			typ, err := inst.FPDFPageObj_GetType(&requests.FPDFPageObj_GetType{PageObject: obj.PageObject})
			if err != nil || typ.Type != enums.FPDF_PAGEOBJ_IMAGE {
				continue
			}
			pi, ok, err := readImage(inst, d, p, obj.PageObject, ph, opts)
			if err != nil {
				return fmt.Errorf("image %d: %w", i, err)
			}
			if !ok {
				continue
			}
			pi.Index = i
			out = append(out, pi)
		}
		return nil
	})
	return out, err
}

func readImage(inst pdfium.Pdfium, d references.FPDF_DOCUMENT, p requests.Page, obj references.FPDF_PAGEOBJECT, ph float64, opts PageImagesOptions) (PageImage, bool, error) {
	var pi PageImage
	b, err := inst.FPDFPageObj_GetBounds(&requests.FPDFPageObj_GetBounds{PageObject: obj})
	if err != nil {
		return pi, false, fmt.Errorf("bounds: %w", err)
	}
	pi.Box = Box{X: float64(b.Left), Y: ph - float64(b.Top), W: float64(b.Right - b.Left), H: float64(b.Top - b.Bottom)}
	if sz, err := inst.FPDFImageObj_GetImagePixelSize(&requests.FPDFImageObj_GetImagePixelSize{ImageObject: obj}); err == nil {
		pi.PixelW, pi.PixelH = int(sz.Width), int(sz.Height)
	}
	if md, err := inst.FPDFImageObj_GetImageMetadata(&requests.FPDFImageObj_GetImageMetadata{ImageObject: obj, Page: p}); err == nil {
		if pi.PixelW == 0 {
			pi.PixelW, pi.PixelH = int(md.ImageMetadata.Width), int(md.ImageMetadata.Height)
		}
		pi.Colorspace = colorspaceName(md.ImageMetadata.Colorspace)
	}
	if opts.MinSide > 0 && min(pi.PixelW, pi.PixelH) < opts.MinSide {
		return pi, false, nil
	}
	pi.Filters = []string{}
	if fc, err := inst.FPDFImageObj_GetImageFilterCount(&requests.FPDFImageObj_GetImageFilterCount{ImageObject: obj}); err == nil {
		for k := 0; k < fc.Count; k++ {
			if f, err := inst.FPDFImageObj_GetImageFilter(&requests.FPDFImageObj_GetImageFilter{ImageObject: obj, Index: k}); err == nil {
				pi.Filters = append(pi.Filters, f.ImageFilter)
			}
		}
	}
	if t, err := inst.FPDFPageObj_HasTransparency(&requests.FPDFPageObj_HasTransparency{PageObject: obj}); err == nil {
		pi.HasAlpha = t.HasTransparency
	}
	raw, err := inst.FPDFImageObj_GetImageDataRaw(&requests.FPDFImageObj_GetImageDataRaw{ImageObject: obj})
	if err != nil {
		return pi, false, fmt.Errorf("raw data: %w", err)
	}
	pi.Raw = append([]byte(nil), raw.Data...)
	sum := sha256.Sum256(pi.Raw)
	pi.RawSHA = fmt.Sprintf("%x", sum)
	if opts.Decode && (opts.DecodeAll || !IsJPEGOnly(pi.Filters)) {
		if img, err := decodeImageObject(inst, obj); err == nil {
			pi.Decoded = img
		}
	}
	return pi, true, nil
}

// IsJPEGOnly reports whether a stream with these filters is a plain JPEG file.
func IsJPEGOnly(filters []string) bool {
	return len(filters) == 1 && filters[0] == "DCTDecode"
}

// decodeImageObject returns the image's stored pixels (no soft mask) as RGBA.
func decodeImageObject(inst pdfium.Pdfium, obj references.FPDF_PAGEOBJECT) (image.Image, error) {
	bm, err := inst.FPDFImageObj_GetBitmap(&requests.FPDFImageObj_GetBitmap{ImageObject: obj})
	if err != nil {
		return nil, fmt.Errorf("get bitmap: %w", err)
	}
	defer func() { _, _ = inst.FPDFBitmap_Destroy(&requests.FPDFBitmap_Destroy{Bitmap: bm.Bitmap}) }()
	return bitmapToRGBA(inst, bm.Bitmap)
}

func bitmapToRGBA(inst pdfium.Pdfium, bm references.FPDF_BITMAP) (image.Image, error) {
	w, err := inst.FPDFBitmap_GetWidth(&requests.FPDFBitmap_GetWidth{Bitmap: bm})
	if err != nil {
		return nil, err
	}
	h, err := inst.FPDFBitmap_GetHeight(&requests.FPDFBitmap_GetHeight{Bitmap: bm})
	if err != nil {
		return nil, err
	}
	st, err := inst.FPDFBitmap_GetStride(&requests.FPDFBitmap_GetStride{Bitmap: bm})
	if err != nil {
		return nil, err
	}
	f, err := inst.FPDFBitmap_GetFormat(&requests.FPDFBitmap_GetFormat{Bitmap: bm})
	if err != nil {
		return nil, err
	}
	buf, err := inst.FPDFBitmap_GetBuffer(&requests.FPDFBitmap_GetBuffer{Bitmap: bm})
	if err != nil {
		return nil, err
	}
	W, H, S := w.Width, h.Height, st.Stride
	if W <= 0 || H <= 0 || len(buf.Buffer) < S*(H-1)+W {
		return nil, fmt.Errorf("bitmap %dx%d stride %d: short buffer", W, H, S)
	}
	img := image.NewRGBA(image.Rect(0, 0, W, H))
	for y := 0; y < H; y++ {
		row := buf.Buffer[y*S:]
		for x := 0; x < W; x++ {
			var c color.RGBA
			switch f.Format {
			case enums.FPDF_BITMAP_FORMAT_GRAY:
				g := row[x]
				c = color.RGBA{g, g, g, 255}
			case enums.FPDF_BITMAP_FORMAT_BGR:
				c = color.RGBA{row[3*x+2], row[3*x+1], row[3*x], 255}
			case enums.FPDF_BITMAP_FORMAT_BGRX:
				c = color.RGBA{row[4*x+2], row[4*x+1], row[4*x], 255}
			case enums.FPDF_BITMAP_FORMAT_BGRA:
				// Straight alpha from PDFium; image.RGBA is premultiplied.
				a := uint32(row[4*x+3])
				c = color.RGBA{uint8(uint32(row[4*x+2]) * a / 255), uint8(uint32(row[4*x+1]) * a / 255), uint8(uint32(row[4*x]) * a / 255), uint8(a)}
			default:
				return nil, fmt.Errorf("unsupported bitmap format %d", f.Format)
			}
			img.SetRGBA(x, y, c)
		}
	}
	return img, nil
}

// PageWords returns the page's (1-based) text as runs with boxes, sorted
// top to bottom, then left to right. Runs on the same line that touch (gap
// under half the line height) are joined with a space when there's a gap.
func (r *Renderer) PageWords(ctx context.Context, src Source, password string, page int) ([]TextRun, error) {
	out := []TextRun{}
	err := r.withPage(ctx, src, password, page, func(inst pdfium.Pdfium, _ references.FPDF_DOCUMENT, p requests.Page, _, ph float64) error {
		res, err := inst.GetPageTextStructured(&requests.GetPageTextStructured{Page: p, Mode: requests.GetPageTextStructuredModeRects})
		if err != nil {
			return fmt.Errorf("page %d text: %w", page, err)
		}
		for _, rc := range res.Rects {
			if rc == nil {
				continue
			}
			t := strings.TrimSpace(rc.Text)
			if t == "" {
				continue
			}
			pp := rc.PointPosition
			// PDFium reports text in page space (y up); flip to top-left.
			hi, lo := math.Max(pp.Top, pp.Bottom), math.Min(pp.Top, pp.Bottom)
			out = append(out, TextRun{Text: t, Box: Box{X: pp.Left, Y: ph - hi, W: pp.Right - pp.Left, H: hi - lo}})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return MergeRuns(out), nil
}

// MergeRuns sorts runs into lines and joins neighbours on a line (exported
// for tests and for callers that build runs themselves).
func MergeRuns(in []TextRun) []TextRun {
	runs := append([]TextRun(nil), in...)
	sort.SliceStable(runs, func(i, j int) bool {
		a, b := runs[i].Box, runs[j].Box
		if math.Abs((a.Y+a.H/2)-(b.Y+b.H/2)) > math.Min(a.H, b.H)/2 {
			return a.Y < b.Y
		}
		return a.X < b.X
	})
	out := []TextRun{}
	for _, r := range runs {
		if n := len(out); n > 0 {
			last := &out[n-1]
			lh := math.Max(last.Box.H, r.Box.H)
			sameLine := math.Abs((last.Box.Y+last.Box.H/2)-(r.Box.Y+r.Box.H/2)) <= math.Min(last.Box.H, r.Box.H)/2
			gap := r.Box.X - (last.Box.X + last.Box.W)
			if sameLine && gap >= -lh/4 && gap < lh/2 {
				sep := ""
				if gap > lh/8 {
					sep = " "
				}
				last.Text += sep + r.Text
				x0, y0 := math.Min(last.Box.X, r.Box.X), math.Min(last.Box.Y, r.Box.Y)
				x1 := math.Max(last.Box.X+last.Box.W, r.Box.X+r.Box.W)
				y1 := math.Max(last.Box.Y+last.Box.H, r.Box.Y+r.Box.H)
				last.Box = Box{X: x0, Y: y0, W: x1 - x0, H: y1 - y0}
				continue
			}
		}
		out = append(out, r)
	}
	return out
}

// PageSize returns the page's (1-based) size in points.
func (r *Renderer) PageSize(ctx context.Context, src Source, password string, page int) (w, h float64, err error) {
	err = r.withPage(ctx, src, password, page, func(_ pdfium.Pdfium, _ references.FPDF_DOCUMENT, _ requests.Page, pw, ph float64) error {
		w, h = pw, ph
		return nil
	})
	return w, h, err
}

// PageCountFrom is PageCount for a Source.
func (r *Renderer) PageCountFrom(ctx context.Context, src Source, password string) (int, error) {
	var n int
	err := r.with(ctx, src, password, func(inst pdfium.Pdfium, d references.FPDF_DOCUMENT) (err error) {
		n, err = pageCount(inst, d)
		return err
	})
	return n, err
}

// RenderDPIFrom renders one page (1-based) of a Source at dpi.
func (r *Renderer) RenderDPIFrom(ctx context.Context, src Source, password string, page, dpi int) (image.Image, error) {
	var out image.Image
	err := r.withPage(ctx, src, password, page, func(inst pdfium.Pdfium, _ references.FPDF_DOCUMENT, p requests.Page, w, h float64) error {
		if px := w * h / 5184 * float64(dpi) * float64(dpi); px > maxRenderPixels {
			return core.ValidationError(fmt.Sprintf("Page %d is too large to render at %d dpi", page, dpi), nil)
		}
		res, err := inst.RenderPageInDPI(&requests.RenderPageInDPI{DPI: dpi, Page: p})
		if err != nil {
			return fmt.Errorf("render page %d: %w", page, err)
		}
		defer res.Cleanup()
		out = copyImage(res.Result.Image)
		return nil
	})
	return out, err
}

// FileSource is a Source for a file on disk: the key is the path with its
// size and modification time, so a changed file is read again.
func FileSource(path string, size int64, modUnixNano int64, load func() ([]byte, error)) Source {
	return Source{Key: fmt.Sprintf("file:%s:%d:%d", path, size, modUnixNano), Load: load}
}

// DecodeImages decodes the page's (1-based) image objects with the given
// object indexes (PageImage.Index) and returns them by index. Use it after
// PageImages to decode only what a caller needs: decoding every image of a
// page can cost gigabytes when it carries big overlay layers.
func (r *Renderer) DecodeImages(ctx context.Context, src Source, password string, page int, indexes []int) (map[int]image.Image, error) {
	out := map[int]image.Image{}
	if len(indexes) == 0 {
		return out, nil
	}
	err := r.withPage(ctx, src, password, page, func(inst pdfium.Pdfium, _ references.FPDF_DOCUMENT, p requests.Page, _, _ float64) error {
		for _, i := range indexes {
			if err := ctx.Err(); err != nil {
				return err
			}
			obj, err := inst.FPDFPage_GetObject(&requests.FPDFPage_GetObject{Page: p, Index: i})
			if err != nil {
				return fmt.Errorf("object %d: %w", i, err)
			}
			img, err := decodeImageObject(inst, obj.PageObject)
			if err != nil {
				continue // the caller falls back (e.g. Go's JPEG decoder)
			}
			out[i] = img
		}
		return nil
	})
	return out, err
}
