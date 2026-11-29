package unwatermark

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"time"

	"toolbox/core"
)

// previewMax is the long side of before/after previews.
const previewMax = 1200

// preview removes the logo from one picture without writing anything to the
// library: the picture is scaled down first, so it answers at interactive
// speed whatever the picture's size.
func (m *Module) preview(ctx context.Context, input string, o Options) (PreviewResult, error) {
	if err := o.Validate(); err != nil {
		return PreviewResult{}, err
	}
	if err := core.ValidateFileInputs([]string{input}, Accepts()); err != nil {
		return PreviewResult{}, err
	}
	t, err := m.store.Resolve(o.Watermark)
	if err != nil {
		return PreviewResult{}, err
	}
	full, err := decodeOriented(ctx, input)
	if err != nil {
		return PreviewResult{}, err
	}
	b := full.Bounds()
	w, h := b.Dx(), b.Dy()
	pw, ph := w, h
	if long := max(w, h); long > previewMax {
		pw, ph = max(1, w*previewMax/long), max(1, h*previewMax/long)
	}
	var before *image.NRGBA
	if pw != w || ph != h {
		before = floatToNRGBA(resizeImage(full, pw, ph))
	} else {
		before = asNRGBA0(full)
		before = cloneNRGBA(before)
	}
	full = nil
	after := cloneNRGBA(before)

	if m.d.TmpDir != "" {
		if err := os.MkdirAll(m.d.TmpDir, 0o755); err != nil {
			return PreviewResult{}, fmt.Errorf("create preview scratch: %w", err)
		}
	}
	work, err := os.MkdirTemp(m.d.TmpDir, "unwatermark-preview-")
	if err != nil {
		return PreviewResult{}, fmt.Errorf("create preview scratch: %w", err)
	}
	defer os.RemoveAll(work)
	res, err := m.remover().removeLogo(ctx, after, t, o, work)
	if err != nil {
		return PreviewResult{}, err
	}
	out := PreviewResult{Found: res.Found, Score: res.Score}
	if res.Found {
		bx := res.Box
		out.Box = Rect{X: float64(bx.Min.X), Y: float64(bx.Min.Y), W: float64(bx.Dx()), H: float64(bx.Dy())}
	}
	if out.Before, err = jpegDataURL(before); err != nil {
		return PreviewResult{}, err
	}
	if out.After, err = jpegDataURL(after); err != nil {
		return PreviewResult{}, err
	}
	return out, nil
}

func cloneNRGBA(n *image.NRGBA) *image.NRGBA {
	c := image.NewNRGBA(n.Rect)
	copy(c.Pix, n.Pix)
	return c
}

func floatToNRGBA(r *rgb) *image.NRGBA {
	n := image.NewNRGBA(image.Rect(0, 0, r.w, r.h))
	for i := 0; i < r.w*r.h; i++ {
		n.Pix[i*4] = uint8(clamp01(r.v[i*3])*255 + 0.5)
		n.Pix[i*4+1] = uint8(clamp01(r.v[i*3+1])*255 + 0.5)
		n.Pix[i*4+2] = uint8(clamp01(r.v[i*3+2])*255 + 0.5)
		n.Pix[i*4+3] = 255
	}
	return n
}

func jpegDataURL(n *image.NRGBA) (string, error) {
	var buf bytes.Buffer
	rgba := &image.RGBA{Pix: n.Pix, Stride: n.Stride, Rect: n.Rect}
	if err := jpeg.Encode(&buf, rgba, &jpeg.Options{Quality: 88}); err != nil {
		return "", fmt.Errorf("encode preview: %w", err)
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// fromMask makes a fill-only template from a mask painted on one picture.
func (m *Module) fromMask(ctx context.Context, input, maskPNG string) (EstimateResult, error) {
	if err := core.ValidateFileInputs([]string{input}, Accepts()); err != nil {
		return EstimateResult{}, err
	}
	_, payload, ok := strings.Cut(maskPNG, ",")
	if !ok || !strings.HasPrefix(maskPNG, "data:") {
		payload = maskPNG
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(payload))
	if err != nil {
		return EstimateResult{}, core.ValidationError("The painted mask couldn't be read", nil).WithCause(err)
	}
	mask, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return EstimateResult{}, core.ValidationError("The painted mask couldn't be read", nil).WithCause(err)
	}
	size, err := pictureSize(ctx, input)
	if err != nil {
		return EstimateResult{}, err
	}
	mb := mask.Bounds()
	painted := func(x, y int) bool {
		// nearest neighbour onto the picture's size
		sx := mb.Min.X + x*mb.Dx()/size.X
		sy := mb.Min.Y + y*mb.Dy()/size.Y
		c := toNRGBAColor(mask, sx, sy)
		return c[3] > 127 && (int(c[0])+int(c[1])+int(c[2]))/3 > 127
	}
	bounds := image.Rectangle{}
	for y := 0; y < size.Y; y++ {
		for x := 0; x < size.X; x++ {
			if painted(x, y) {
				p := image.Rect(x, y, x+1, y+1)
				if bounds.Empty() {
					bounds = p
				} else {
					bounds = bounds.Union(p)
				}
			}
		}
	}
	if bounds.Empty() {
		return EstimateResult{}, core.ValidationError("Paint over the logo first", map[string]string{"mask": "Paint over the logo first"})
	}
	logo := image.NewNRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	for y := 0; y < bounds.Dy(); y++ {
		for x := 0; x < bounds.Dx(); x++ {
			o := logo.PixOffset(x, y)
			logo.Pix[o], logo.Pix[o+1], logo.Pix[o+2] = 255, 255, 255
			if painted(bounds.Min.X+x, bounds.Min.Y+y) {
				logo.Pix[o+3] = 255
			}
		}
	}
	box := Rect{X: float64(bounds.Min.X), Y: float64(bounds.Min.Y), W: float64(bounds.Dx()), H: float64(bounds.Dy())}
	t := Template{
		Watermark: Watermark{
			RefW: size.X, RefH: size.Y, Box: box, Anchor: anchorFor(box, size.X, size.Y), Scale: ScaleWithWidth,
			Solid: DefaultSolid, Samples: 1, Quality: 1, FromMask: true, CreatedAt: time.Now().UnixMilli(),
		},
		Logo: logo,
	}
	return m.estimateResult(estimateOutcome{Tpl: t, Found: true, Aligned: 1, Sampled: 1, Quality: 1,
		Sample: filepath.Clean(input), SampleBox: box}), nil
}

func toNRGBAColor(img image.Image, x, y int) [4]uint8 {
	if n, ok := img.(*image.NRGBA); ok {
		o := n.PixOffset(x, y)
		return [4]uint8{n.Pix[o], n.Pix[o+1], n.Pix[o+2], n.Pix[o+3]}
	}
	r, g, b, a := img.At(x, y).RGBA()
	if a == 0 {
		return [4]uint8{}
	}
	return [4]uint8{uint8((r * 0xffff / a) >> 8), uint8((g * 0xffff / a) >> 8), uint8((b * 0xffff / a) >> 8), uint8(a >> 8)}
}
