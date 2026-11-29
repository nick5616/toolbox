package sheetsplit

import (
	"context"
	"fmt"
	"image"
	"image/draw"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/pdfium"
)

// sheetSrc is one opened sheet: a PDF (read through core/pdfium) or an image.
type sheetSrc struct {
	path  string
	pdf   bool
	src   pdfium.Source
	pages int
	mod   int64
	size  int64
}

func (s *sheetSrc) stem() string { return core.StemName(s.path) }

func isPDF(path string) bool { return strings.EqualFold(filepath.Ext(path), ".pdf") }

// open reads just enough of the sheet to know its page count.
func (m *Module) open(ctx context.Context, path string) (*sheetSrc, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path))
	}
	s := &sheetSrc{path: path, pdf: isPDF(path), pages: 1, mod: fi.ModTime().UnixNano(), size: fi.Size()}
	if !s.pdf {
		return s, nil
	}
	if m.d.PDF == nil {
		return nil, core.Errorf(core.CodeDependencyMissing, "PDF support isn't available")
	}
	s.src = pdfium.FileSource(path, fi.Size(), fi.ModTime().UnixNano(), func() ([]byte, error) { return os.ReadFile(path) })
	n, err := m.d.PDF.PageCountFrom(ctx, s.src, "")
	if err != nil {
		return nil, err
	}
	if n < 1 {
		return nil, core.ValidationError("This PDF has no pages", nil)
	}
	if n > MaxPages {
		return nil, core.ValidationError(fmt.Sprintf("This sheet has %d pages; the limit is %d", n, MaxPages), nil)
	}
	s.pages = n
	return s, nil
}

// effectiveDPI lowers dpi so the page's long side stays within MaxRenderPx.
func effectiveDPI(wpt, hpt float64, dpi int) int {
	long := max(wpt, hpt)
	if long <= 0 {
		return dpi
	}
	if px := long / 72 * float64(dpi); px > MaxRenderPx {
		dpi = int(float64(MaxRenderPx) / (long / 72))
	}
	return max(dpi, 36)
}

// pageImage is an upright picture of one page: the image itself, or the PDF
// page rendered at dpi (capped). scale is pixels per PDF point (1 for images).
type pageImage struct {
	img   image.Image
	scale float64
}

type cacheKey struct {
	path string
	mod  int64
	page int
	dpi  int
}

// pageCache keeps a few rendered pages so the preview doesn't render again.
type pageCache struct {
	mu      sync.Mutex
	entries []cacheEntry
}

type cacheEntry struct {
	key cacheKey
	val pageImage
}

const pageCacheSize = 3

func (c *pageCache) get(k cacheKey) (pageImage, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for i, e := range c.entries {
		if e.key == k {
			c.entries = append(append(c.entries[:i:i], c.entries[i+1:]...), e)
			return e.val, true
		}
	}
	return pageImage{}, false
}

func (c *pageCache) put(k cacheKey, v pageImage) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = append(c.entries, cacheEntry{k, v})
	for len(c.entries) > pageCacheSize {
		c.entries = c.entries[1:]
	}
}

// loadPage returns page (1-based) as pixels; cache keeps it for the preview.
func (m *Module) loadPage(ctx context.Context, s *sheetSrc, page, dpi int, cache bool) (pageImage, error) {
	k := cacheKey{path: s.path, mod: s.mod, page: page}
	if s.pdf {
		w, h, err := m.d.PDF.PageSize(ctx, s.src, "", page)
		if err != nil {
			return pageImage{}, err
		}
		dpi = effectiveDPI(w, h, dpi)
		k.dpi = dpi
	}
	if cache {
		if v, ok := m.pages.get(k); ok {
			return v, nil
		}
	}
	var out pageImage
	if s.pdf {
		img, err := m.d.PDF.RenderDPIFrom(ctx, s.src, "", page, dpi)
		if err != nil {
			return pageImage{}, err
		}
		out = pageImage{img: img, scale: float64(dpi) / 72}
	} else {
		img, err := decodeSheetImage(ctx, s.path)
		if err != nil {
			return pageImage{}, err
		}
		out = pageImage{img: img, scale: 1}
	}
	if cache {
		m.pages.put(k, out)
	}
	return out, nil
}

// decodeSheetImage reads an upright picture (HEIC converted, EXIF applied).
func decodeSheetImage(ctx context.Context, path string) (image.Image, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path))
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "%s isn't a picture this tool can read", filepath.Base(path))
	}
	if int64(cfg.Width)*int64(cfg.Height) > imaging.MaxPixels {
		return nil, core.Errorf(core.CodeValidation, "%s is too large", filepath.Base(path))
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, fmt.Errorf("rewind %s: %w", readable, err)
	}
	img, _, err := image.Decode(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "Couldn't read %s", filepath.Base(path)).WithCause(err)
	}
	if o := imaging.Orientation(readable); o > 1 {
		img = imaging.Orient(img, o)
	}
	return img, nil
}

// toRGBA returns img as an *image.RGBA with origin (0,0), copying only when
// it has to.
func toRGBA(img image.Image) *image.RGBA {
	if r, ok := img.(*image.RGBA); ok && r.Rect.Min == (image.Point{}) {
		return r
	}
	b := img.Bounds()
	out := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(out, out.Bounds(), img, b.Min, draw.Src)
	return out
}
