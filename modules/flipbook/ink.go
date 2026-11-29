package flipbook

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"fmt"
	"image"
	"io"

	"toolbox/core"
)

// The .ink format (SPEC §2.4): "INK1", width uint16 LE, height uint16 LE,
// flags byte (0), then a zlib (RFC 1950) stream of width x height bytes,
// row-major, each 0..16 (0 = clear, n = ink slot n).
const (
	inkMagic      = "INK1"
	inkHeaderSize = 4 + 2 + 2 + 1
	// MaxInkIndex is the highest ink slot.
	MaxInkIndex = 16
)

// InkBitmap is one layer of one frame: row-major ink indexes.
type InkBitmap struct {
	W, H int
	Data []byte
}

func inkSizeOK(w, h int) bool {
	return w >= 1 && h >= 1 && w <= MaxDim && h <= MaxDim && w*h <= MaxPixels
}

func inkError(msg string, cause error) error {
	e := core.Errorf(core.CodeValidation, "%s", msg)
	if cause != nil {
		return e.WithCause(cause)
	}
	return e
}

// EncodeInk writes b as .ink bytes.
func EncodeInk(b InkBitmap) ([]byte, error) {
	if !inkSizeOK(b.W, b.H) {
		return nil, inkError(fmt.Sprintf("Ink size %d x %d is out of range", b.W, b.H), nil)
	}
	if len(b.Data) != b.W*b.H {
		return nil, inkError("Ink data doesn't match its size", nil)
	}
	for _, v := range b.Data {
		if v > MaxInkIndex {
			return nil, inkError(fmt.Sprintf("Ink index %d is above %d", v, MaxInkIndex), nil)
		}
	}
	var buf bytes.Buffer
	buf.WriteString(inkMagic)
	var hdr [5]byte
	binary.LittleEndian.PutUint16(hdr[0:], uint16(b.W))
	binary.LittleEndian.PutUint16(hdr[2:], uint16(b.H))
	buf.Write(hdr[:])
	zw := zlib.NewWriter(&buf)
	if _, err := zw.Write(b.Data); err != nil {
		return nil, fmt.Errorf("compress ink: %w", err)
	}
	if err := zw.Close(); err != nil {
		return nil, fmt.Errorf("compress ink: %w", err)
	}
	return buf.Bytes(), nil
}

// DecodeInk reads .ink bytes, checking every limit: the magic, the size, the
// flags, that the stream inflates to exactly width x height bytes (never
// reading more), and that every index is 0..16.
func DecodeInk(raw []byte) (InkBitmap, error) {
	if len(raw) < inkHeaderSize || string(raw[:4]) != inkMagic {
		return InkBitmap{}, inkError("Not an ink file", nil)
	}
	w := int(binary.LittleEndian.Uint16(raw[4:]))
	h := int(binary.LittleEndian.Uint16(raw[6:]))
	if !inkSizeOK(w, h) {
		return InkBitmap{}, inkError(fmt.Sprintf("Ink size %d x %d is out of range", w, h), nil)
	}
	if raw[8] != 0 {
		return InkBitmap{}, inkError("Unknown ink flags", nil)
	}
	zr, err := zlib.NewReader(bytes.NewReader(raw[inkHeaderSize:]))
	if err != nil {
		return InkBitmap{}, inkError("The ink data is damaged", err)
	}
	defer zr.Close()
	want := w * h
	data := make([]byte, want)
	if _, err := io.ReadFull(zr, data); err != nil {
		return InkBitmap{}, inkError("The ink data is damaged or too short", err)
	}
	var extra [1]byte
	if n, err := zr.Read(extra[:]); n != 0 || err != io.EOF {
		if err != nil && err != io.EOF {
			return InkBitmap{}, inkError("The ink data is damaged", err)
		}
		return InkBitmap{}, inkError("The ink data is too long", nil)
	}
	for _, v := range data {
		if v > MaxInkIndex {
			return InkBitmap{}, inkError(fmt.Sprintf("Ink index %d is above %d", v, MaxInkIndex), nil)
		}
	}
	return InkBitmap{W: w, H: h, Data: data}, nil
}

// ParseHex reads "#rrggbb".
func ParseHex(s string) (r, g, b uint8, ok bool) {
	if !ValidHex(s) {
		return 0, 0, 0, false
	}
	hex := func(c byte) uint8 {
		switch {
		case c >= '0' && c <= '9':
			return c - '0'
		case c >= 'a' && c <= 'f':
			return c - 'a' + 10
		default:
			return c - 'A' + 10
		}
	}
	return hex(s[1])<<4 | hex(s[2]), hex(s[3])<<4 | hex(s[4]), hex(s[5])<<4 | hex(s[6]), true
}

// Composite renders one frame exactly (SPEC §2.4, no blending): the backdrop
// is the frame's photo pixel when photo is non-nil, else the frame's paper
// (or the document's); then each layer bottom to top that isn't hidden
// replaces the pixel with Inks[index-1] wherever its index is non-zero.
// layers is keyed by layer ID ("a", "b", "c"); a missing layer is empty.
// A bitmap smaller than the document only covers its own area. Onion skin and
// guides are never part of it. Colours that don't parse draw as black.
func Composite(doc FlipDoc, frame FlipFrame, layers map[string]InkBitmap, photo image.Image) *image.RGBA {
	w, h := doc.Width, doc.Height
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	paper := doc.Paper
	if frame.Paper != "" {
		paper = frame.Paper
	}
	pr, pg, pb, _ := ParseHex(paper)
	pix := out.Pix
	if photo != nil {
		b := photo.Bounds()
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				o := y*out.Stride + x*4
				if x < b.Dx() && y < b.Dy() {
					r, g, bl, _ := photo.At(b.Min.X+x, b.Min.Y+y).RGBA()
					pix[o], pix[o+1], pix[o+2], pix[o+3] = uint8(r>>8), uint8(g>>8), uint8(bl>>8), 255
				} else {
					pix[o], pix[o+1], pix[o+2], pix[o+3] = pr, pg, pb, 255
				}
			}
		}
	} else {
		for o := 0; o < len(pix); o += 4 {
			pix[o], pix[o+1], pix[o+2], pix[o+3] = pr, pg, pb, 255
		}
	}
	var pal [MaxInkIndex + 1][3]uint8
	for i, c := range doc.Inks {
		r, g, b, _ := ParseHex(c)
		pal[i+1] = [3]uint8{r, g, b}
	}
	for _, l := range doc.Layers {
		if l.Hidden {
			continue
		}
		bmp, ok := layers[l.ID]
		if !ok || bmp.W < 1 || bmp.H < 1 || len(bmp.Data) < bmp.W*bmp.H {
			continue
		}
		cw, ch := min(w, bmp.W), min(h, bmp.H)
		for y := 0; y < ch; y++ {
			row := bmp.Data[y*bmp.W:]
			for x := 0; x < cw; x++ {
				v := row[x]
				if v == 0 || v > MaxInkIndex {
					continue
				}
				o := y*out.Stride + x*4
				c := pal[v]
				pix[o], pix[o+1], pix[o+2], pix[o+3] = c[0], c[1], c[2], 255
			}
		}
	}
	return out
}
