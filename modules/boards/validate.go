package boards

import (
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"toolbox/core"
)

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

var tileKinds = map[string]bool{
	KindImage: true, KindVideo: true, KindSwatch: true, KindText: true,
	KindLink: true, KindAudio: true, KindNote: true, KindGroup: true,
}

var grids = map[string]bool{"dots": true, "lines": true, "none": true}

func fail(field, format string, args ...any) error {
	msg := fmt.Sprintf(format, args...)
	return core.ValidationError(msg, map[string]string{field: msg})
}

func inRange(x, lo, hi float64) bool { return x >= lo && x <= hi } // false for NaN

// ValidURL reports whether s is an http(s) address with a host.
func ValidURL(s string) bool {
	if len(s) > MaxURL {
		return false
	}
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

// Validate checks a board against the limits.
func Validate(b Board) error {
	if b.Version != 1 {
		return fail("version", "Unsupported board version")
	}
	if len(b.Tiles) > MaxTiles {
		return fail("tiles", "A board can hold at most %d tiles", MaxTiles)
	}
	if len(b.Arrows) > MaxArrows {
		return fail("arrows", "A board can have at most %d arrows", MaxArrows)
	}
	if !grids[b.Grid] {
		return fail("grid", "Unknown backdrop %q", b.Grid)
	}
	if !inRange(b.View.Zoom, MinZoom, MaxZoom) || !inRange(b.View.X, -MaxCoord, MaxCoord) || !inRange(b.View.Y, -MaxCoord, MaxCoord) {
		return fail("view", "The view is out of range")
	}
	ids := make(map[string]bool, len(b.Tiles))
	for i, t := range b.Tiles {
		f := fmt.Sprintf("tiles[%d]", i)
		if t.ID == "" || ids[t.ID] {
			return fail(f+".id", "Every tile needs its own ID")
		}
		ids[t.ID] = true
		if !tileKinds[t.Kind] {
			return fail(f+".kind", "Unknown tile kind %q", t.Kind)
		}
		if !inRange(t.X, -MaxCoord, MaxCoord) || !inRange(t.Y, -MaxCoord, MaxCoord) {
			return fail(f+".x", "A tile is too far from the middle of the board")
		}
		if !inRange(t.W, MinTileSize, MaxTileSize) || !inRange(t.H, MinTileSize, MaxTileSize) {
			return fail(f+".w", "A tile must be between %d and %d wide and high", MinTileSize, MaxTileSize)
		}
		if utf8.RuneCountInString(t.Title) > MaxTitle {
			return fail(f+".title", "Titles are limited to %d characters", MaxTitle)
		}
		if utf8.RuneCountInString(t.Text) > MaxTextChars {
			return fail(f+".text", "Text is limited to %d characters", MaxTextChars)
		}
		if t.Fill != "" && !hexColor.MatchString(t.Fill) {
			return fail(f+".fill", "The tint must be a colour like #1a2b3c")
		}
		if len(t.Colors) > MaxColors {
			return fail(f+".colors", "A swatch holds at most %d colours", MaxColors)
		}
		for _, c := range t.Colors {
			if !hexColor.MatchString(c) {
				return fail(f+".colors", "Colours must look like #1a2b3c")
			}
		}
		switch t.Kind {
		case KindImage, KindVideo, KindAudio, KindNote:
			if t.Path == "" || !filepath.IsAbs(t.Path) {
				return fail(f+".path", "This tile needs the full path of a file")
			}
		case KindLink:
			if !ValidURL(t.URL) {
				return fail(f+".url", "A link needs an http or https address")
			}
			if t.Preview != "" && !filepath.IsAbs(t.Preview) {
				return fail(f+".preview", "The archived copy needs a full path")
			}
		case KindSwatch:
			if len(t.Colors) == 0 {
				return fail(f+".colors", "A swatch needs at least one colour")
			}
			if t.Source != "" && !filepath.IsAbs(t.Source) {
				return fail(f+".source", "The swatch's picture needs a full path")
			}
		}
		if t.StillMs < 0 || t.StillMs > 1<<40 {
			return fail(f+".stillMs", "The still's time is out of range")
		}
	}
	seen := make(map[string]bool, len(b.Arrows))
	for i, a := range b.Arrows {
		f := fmt.Sprintf("arrows[%d]", i)
		if a.ID == "" || seen[a.ID] {
			return fail(f+".id", "Every arrow needs its own ID")
		}
		seen[a.ID] = true
		if !ids[a.From] || !ids[a.To] || a.From == a.To {
			return fail(f, "An arrow must join two different tiles on the board")
		}
		if utf8.RuneCountInString(a.Label) > MaxTitle {
			return fail(f+".label", "Arrow labels are limited to %d characters", MaxTitle)
		}
	}
	return nil
}

// KindOfFile says which tile a dropped file becomes ("" = not a board file).
func KindOfFile(path string) string {
	switch ext := strings.ToLower(filepath.Ext(path)); {
	case contains(core.ImageExtensions, ext):
		return KindImage
	case contains(core.VideoExtensions, ext):
		return KindVideo
	case contains(core.AudioExtensions, ext):
		return KindAudio
	case ext == ".md" || ext == ".markdown":
		return KindNote
	}
	return ""
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
