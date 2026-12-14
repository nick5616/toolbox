package boards

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"sort"

	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"

	"toolbox/core"
	"toolbox/core/imaging"
)

// Palette limits.
const (
	MinPalette     = 3
	MaxPalette     = 8
	DefaultPalette = 6
	// paletteSamples caps how many pixels are looked at (a grid over the picture).
	paletteSamples = 40_000
	maxPaletteFile = 200 << 20
)

type rgb struct{ r, g, b uint8 }

func (c rgb) hex() string { return fmt.Sprintf("#%02x%02x%02x", c.r, c.g, c.b) }

// PaletteOf returns the n most telling colours of img (median cut over a grid
// of its pixels), most common first, as #rrggbb. It is deterministic: the same
// picture always gives the same colours in the same order. Transparent pixels
// are ignored; a picture with none returns no colours.
func PaletteOf(img image.Image, n int) []string {
	n = min(max(n, 1), MaxPalette)
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return []string{}
	}
	// A regular grid of about paletteSamples points.
	step := 1
	for (w/step)*(h/step) > paletteSamples {
		step++
	}
	px := make([]rgb, 0, min(w*h, paletteSamples*2))
	for y := b.Min.Y; y < b.Max.Y; y += step {
		for x := b.Min.X; x < b.Max.X; x += step {
			c := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
			if c.A < 128 {
				continue
			}
			px = append(px, rgb{c.R, c.G, c.B})
		}
	}
	if len(px) == 0 {
		return []string{}
	}
	boxes := [][]rgb{px}
	for len(boxes) < n {
		// Split the box with the most pixels that still has a spread of colour.
		best, bestN := -1, 0
		for i, bx := range boxes {
			if len(bx) > bestN && len(bx) > 1 && spread(bx) > 0 {
				best, bestN = i, len(bx)
			}
		}
		if best < 0 {
			break
		}
		a, c := split(boxes[best])
		boxes[best] = a
		boxes = append(boxes, c)
	}
	type swatch struct {
		c rgb
		n int
	}
	out := make([]swatch, len(boxes))
	for i, bx := range boxes {
		var sr, sg, sb int
		for _, p := range bx {
			sr, sg, sb = sr+int(p.r), sg+int(p.g), sb+int(p.b)
		}
		k := len(bx)
		out[i] = swatch{rgb{uint8((sr + k/2) / k), uint8((sg + k/2) / k), uint8((sb + k/2) / k)}, k}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].n != out[j].n {
			return out[i].n > out[j].n
		}
		return out[i].c.hex() < out[j].c.hex()
	})
	hexes := make([]string, 0, len(out))
	seen := map[string]bool{}
	for _, s := range out {
		if h := s.c.hex(); !seen[h] {
			seen[h] = true
			hexes = append(hexes, h)
		}
	}
	return hexes
}

// spread is the widest channel range of a box.
func spread(bx []rgb) int {
	_, _, r := channelRange(bx)
	return r
}

// channelRange returns the channel (0 r, 1 g, 2 b) with the widest range and that range.
func channelRange(bx []rgb) (ch int, lo int, span int) {
	minC, maxC := [3]int{255, 255, 255}, [3]int{}
	for _, p := range bx {
		v := [3]int{int(p.r), int(p.g), int(p.b)}
		for i := range v {
			minC[i] = min(minC[i], v[i])
			maxC[i] = max(maxC[i], v[i])
		}
	}
	for i := 0; i < 3; i++ {
		if d := maxC[i] - minC[i]; d > span {
			ch, lo, span = i, minC[i], d
		}
	}
	return ch, lo, span
}

// split cuts a box at the median of its widest channel.
func split(bx []rgb) ([]rgb, []rgb) {
	ch, _, _ := channelRange(bx)
	val := func(p rgb) int {
		switch ch {
		case 0:
			return int(p.r)
		case 1:
			return int(p.g)
		}
		return int(p.b)
	}
	sort.SliceStable(bx, func(i, j int) bool {
		if vi, vj := val(bx[i]), val(bx[j]); vi != vj {
			return vi < vj
		}
		// Ties fall back to the other channels so the order is total.
		a, b := bx[i], bx[j]
		if a.r != b.r {
			return a.r < b.r
		}
		if a.g != b.g {
			return a.g < b.g
		}
		return a.b < b.b
	})
	mid := len(bx) / 2
	// Keep equal values together so neither half is empty.
	for mid > 0 && mid < len(bx) && val(bx[mid-1]) == val(bx[mid]) {
		mid--
	}
	if mid == 0 {
		mid = len(bx) / 2
		for mid < len(bx) && val(bx[mid-1]) == val(bx[mid]) {
			mid++
		}
	}
	if mid <= 0 || mid >= len(bx) {
		mid = len(bx) / 2
	}
	return bx[:mid:mid], bx[mid:]
}

// PaletteOfFile reads a picture (HEIC through the engine) and returns its palette.
func PaletteOfFile(ctx context.Context, path string, n int) ([]string, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	fi, err := os.Stat(readable)
	if err != nil || !fi.Mode().IsRegular() {
		return nil, core.Errorf(core.CodeNotFound, "That picture isn't there any more")
	}
	if fi.Size() > maxPaletteFile {
		return nil, core.ValidationError("That picture is too large to read colours from", nil)
	}
	b, err := os.ReadFile(readable)
	if err != nil {
		return nil, fmt.Errorf("read picture: %w", err)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return nil, core.ValidationError("Couldn't read this picture", nil)
	}
	if int64(cfg.Width)*int64(cfg.Height) > imaging.MaxPixels {
		return nil, core.ValidationError("That picture is too large to read colours from", nil)
	}
	img, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, core.ValidationError("Couldn't read this picture", nil)
	}
	return PaletteOf(img, n), nil
}
