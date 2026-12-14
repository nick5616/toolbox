package boards

import (
	"math"
	"path/filepath"
	"strings"

	"toolbox/core"
)

// Default tile sizes (canvas units).
const (
	tileBox    = 320.0 // pictures fit in a square this big
	placeGap   = 24.0
	placeRow   = 1800.0 // new tiles wrap at this width
	placeBelow = 80.0   // new tiles start this far under what is already there
)

// FitBox scales w×h to fit a box×box square, never below minSide on the short side.
func FitBox(w, h, box float64) (float64, float64) {
	if w <= 0 || h <= 0 {
		return box, box
	}
	k := math.Min(box/w, box/h)
	fw, fh := math.Round(w*k), math.Round(h*k)
	return math.Max(fw, MinTileSize*3), math.Max(fh, MinTileSize*3)
}

// FileTile makes the tile a file becomes ("" kind = not a board file). Pictures
// take their size from the picture (size may be zero when it can't be read).
func FileTile(path string, size core.Size) (Tile, bool) {
	kind := KindOfFile(path)
	if kind == "" {
		return Tile{}, false
	}
	t := Tile{ID: core.NewID(), Kind: kind, Path: filepath.Clean(path), Colors: []string{}}
	switch kind {
	case KindImage:
		t.W, t.H = FitBox(float64(size.W), float64(size.H), tileBox)
	case KindVideo:
		t.W, t.H = 320, 180
	case KindAudio:
		t.W, t.H = 280, 84
	case KindNote:
		t.W, t.H = 260, 160
	}
	return t, true
}

// SwatchTile is a colour swatch for a picture's palette.
func SwatchTile(colors []string, source string) Tile {
	return Tile{ID: core.NewID(), Kind: KindSwatch, W: 240, H: 80, Colors: append([]string{}, colors...), Source: source}
}

// Place gives the new tiles positions in rows below everything already on the
// board (left-aligned with it), wrapping at placeRow, in order.
func Place(existing []Tile, fresh []Tile) {
	x0, bottom := 0.0, 0.0
	first := true
	for _, t := range existing {
		if first || t.X < x0 {
			x0 = t.X
		}
		if first || t.Y+t.H > bottom {
			bottom = t.Y + t.H
		}
		first = false
	}
	y := bottom
	if !first {
		y += placeBelow
	}
	x, rowH := x0, 0.0
	for i := range fresh {
		t := &fresh[i]
		if x > x0 && x+t.W > x0+placeRow {
			x, y, rowH = x0, y+rowH+placeGap, 0
		}
		t.X, t.Y = x, y
		x += t.W + placeGap
		rowH = math.Max(rowH, t.H)
	}
}

// LinkTile makes a link tile for a web address (the title is left for the user).
func LinkTile(rawURL string) Tile {
	return Tile{ID: core.NewID(), Kind: KindLink, URL: strings.TrimSpace(rawURL), W: 280, H: 120, Colors: []string{}}
}

// TextTile makes a text card (cut to MaxTextChars).
func TextTile(text string) Tile {
	if r := []rune(text); len(r) > MaxTextChars {
		text = string(r[:MaxTextChars])
	}
	return Tile{ID: core.NewID(), Kind: KindText, Text: text, W: 260, H: 160, Colors: []string{}}
}
