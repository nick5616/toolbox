package sheetsplit

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"
)

// nameInfo is what a file name is made from.
type nameInfo struct {
	Sheet    string
	Page     int
	Row, Col int
	N        int
	Total    int    // the number of cells (the width {n} is padded to)
	Caption  string // the caption's stem ("" when none)
}

// sanitizeName makes s safe as a file name stem on Windows and macOS: no
// reserved characters or control characters, no trailing dots or spaces, no
// device names, at most 120 characters.
func sanitizeName(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r < 32 || r == 127 || strings.ContainsRune(`<>:"/\|?*`, r):
			b.WriteRune('_')
		case unicode.IsControl(r):
		default:
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(b.String())
	if rs := []rune(out); len(rs) > 120 {
		out = strings.TrimSpace(string(rs[:120]))
	}
	out = strings.TrimRight(out, ". ")
	base := out
	if i := strings.IndexByte(base, '.'); i >= 0 {
		base = base[:i]
	}
	switch strings.ToUpper(strings.TrimSpace(base)) {
	case "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
		"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
		out = "_" + out
	}
	return out
}

// expandPattern fills {sheet} {page} {row} {col} {n} {caption}.
func expandPattern(pattern string, in nameInfo) string {
	width := len(strconv.Itoa(max(in.Total, 1)))
	r := strings.NewReplacer(
		"{sheet}", in.Sheet,
		"{page}", strconv.Itoa(in.Page),
		"{row}", strconv.Itoa(in.Row),
		"{col}", strconv.Itoa(in.Col),
		"{n}", fmt.Sprintf("%0*d", width, in.N),
		"{caption}", in.Caption,
	)
	return r.Replace(pattern)
}

// fileStem is the name (without extension) a picture gets: its caption's stem
// in captions mode when it has one, else the pattern.
func fileStem(mode NameMode, pattern string, in nameInfo) string {
	var s string
	if mode == NameCaptions && in.Caption != "" {
		s = sanitizeName(in.Caption)
	}
	if s == "" {
		s = sanitizeName(expandPattern(pattern, in))
	}
	if s == "" {
		s = "picture"
	}
	return s
}

// namer hands out unique names: a second "DSC1" becomes "DSC1 (2)".
type namer struct {
	used map[string]bool
}

func newNamer() *namer { return &namer{used: map[string]bool{}} }

// unique returns stem+ext, or stem (2)+ext, stem (3)+ext… (case-insensitive).
func (n *namer) unique(stem, ext string) string {
	name := stem + ext
	for i := 2; n.used[strings.ToLower(name)]; i++ {
		name = fmt.Sprintf("%s (%d)%s", stem, i, ext)
	}
	n.used[strings.ToLower(name)] = true
	return name
}
