// Package contactsheet holds the Contact Sheet Splitter's manifest
// (`sheet.json`, Phase 23 SPEC §2.1) and Lookup, which lets any tool find the
// sheet cell a split picture came from (its caption, i.e. the camera file
// name). It never imports Wails or modules.
package contactsheet

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// ManifestName is the manifest's file name, next to the pictures.
const ManifestName = "sheet.json"

// ManifestVersion is the current manifest version.
const ManifestVersion = 1

// SplitMode is how pictures were found on the sheet.
type SplitMode string

const (
	ModeAuto        SplitMode = "auto"         // options only: PDF pictures when the PDF has them, else Find
	ModePDFPictures SplitMode = "pdf-pictures" // the PDF's embedded pictures, exactly
	ModeFind        SplitMode = "find"         // found on the rendered page / image
	ModeGrid        SplitMode = "grid"         // a grid the user set
)

// CaptionSource says where a caption came from.
type CaptionSource string

const (
	CaptionPDFText CaptionSource = "pdf-text"
	CaptionOCR     CaptionSource = "ocr"
	CaptionNone    CaptionSource = "none"
)

// Rect is a box with a top-left origin: PDF points for pdf-pictures cells,
// source pixels for find/grid cells (rendered-page pixels for PDFs).
type Rect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Manifest is sheet.json.
type Manifest struct {
	Version   int       `json:"version"`
	Source    string    `json:"source"`    // absolute path of the sheet
	SourceSHA string    `json:"sourceSha"` // hex sha256 of the sheet file
	Mode      SplitMode `json:"mode"`      // pdf-pictures | find | grid (the mode actually used; per-page modes are on cells)
	Pages     int       `json:"pages"`
	Cells     []Cell    `json:"cells"`    // reading order: page, then row, then col
	Overlays  []Layer   `json:"overlays"` // layers drawn over pictures (not written unless asked)
	Partial   bool      `json:"partial"`  // the run was cancelled; only some cells were written
	CreatedAt int64     `json:"createdAt"`
}

// Cell is one picture of the sheet.
type Cell struct {
	N             int           `json:"n"`    // 1-based in reading order
	Page          int           `json:"page"` // 1-based
	Row           int           `json:"row"`  // 1-based in the page's lattice; 0 if not on a lattice
	Col           int           `json:"col"`
	Mode          SplitMode     `json:"mode"` // how this cell was found
	Box           Rect          `json:"box"`
	Caption       string        `json:"caption"`       // "" when none
	Stem          string        `json:"stem"`          // caption without its extension ("DSC09967"); "" when none
	CaptionSource CaptionSource `json:"captionSource"` //
	File          string        `json:"file"`          // output file name in the manifest's folder ("" when skipped)
	Width         int           `json:"width"`         // output pixels
	Height        int           `json:"height"`
	Exact         bool          `json:"exact"`   // the bytes are the embedded stream unchanged
	Skipped       string        `json:"skipped"` // "" or why it wasn't written: "excluded", "too-small"
}

// Layer is an image drawn over pictures (a watermark in the PDF).
type Layer struct {
	Page int    `json:"page"`
	Box  Rect   `json:"box"`
	Over []int  `json:"over"` // cell Ns it covers
	Hash string `json:"hash"` // hex sha256 of the layer's stream (same logo → same hash)
}

// Camera returns the camera file name for a cell: the caption when there is
// one, else "".
func (c Cell) Camera() string { return c.Caption }

// StemOf returns a caption without its extension ("DSC09967.ARW" →
// "DSC09967"). Captions without a dot, or with spaces after the last dot,
// are returned unchanged.
func StemOf(caption string) string {
	c := strings.TrimSpace(caption)
	i := strings.LastIndex(c, ".")
	if i <= 0 || i == len(c)-1 || strings.ContainsAny(c[i+1:], " \t/\\") || len(c)-i-1 > 5 {
		return c
	}
	return c[:i]
}

// Write writes m as dir/sheet.json atomically.
func Write(dir string, m Manifest) error {
	if m.Version == 0 {
		m.Version = ManifestVersion
	}
	if m.Cells == nil {
		m.Cells = []Cell{}
	}
	if m.Overlays == nil {
		m.Overlays = []Layer{}
	}
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return fmt.Errorf("encode manifest: %w", err)
	}
	tmp := filepath.Join(dir, ManifestName+".tmp")
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return fmt.Errorf("write manifest: %w", err)
	}
	if err := os.Rename(tmp, filepath.Join(dir, ManifestName)); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("write manifest: %w", err)
	}
	return nil
}

// Read reads dir/sheet.json.
func Read(dir string) (Manifest, error) {
	var m Manifest
	b, err := os.ReadFile(filepath.Join(dir, ManifestName))
	if err != nil {
		return m, err
	}
	if err := json.Unmarshal(b, &m); err != nil {
		return m, fmt.Errorf("read manifest: %w", err)
	}
	if m.Version > ManifestVersion {
		return m, errors.New("manifest from a newer Toolbox")
	}
	return m, nil
}

type cacheEntry struct {
	mod   time.Time
	m     Manifest
	ok    bool
	byKey map[string]int // lower-case file name → cell index
}

var (
	cacheMu sync.Mutex
	cache   = map[string]*cacheEntry{}
)

// Lookup finds the cell a file came from, by the sheet.json next to it. The
// manifest is cached per folder and re-read when it changes.
func Lookup(path string) (Cell, Manifest, bool) {
	dir := filepath.Dir(path)
	fi, err := os.Stat(filepath.Join(dir, ManifestName))
	if err != nil || !fi.Mode().IsRegular() {
		return Cell{}, Manifest{}, false
	}
	cacheMu.Lock()
	defer cacheMu.Unlock()
	e := cache[dir]
	if e == nil || !e.mod.Equal(fi.ModTime()) {
		e = &cacheEntry{mod: fi.ModTime()}
		if m, err := Read(dir); err == nil {
			e.m, e.ok = m, true
			e.byKey = make(map[string]int, len(m.Cells))
			for i, c := range m.Cells {
				if c.File != "" {
					e.byKey[strings.ToLower(c.File)] = i
				}
			}
		}
		if len(cache) > 64 {
			cache = map[string]*cacheEntry{}
		}
		cache[dir] = e
	}
	if !e.ok {
		return Cell{}, Manifest{}, false
	}
	i, ok := e.byKey[strings.ToLower(filepath.Base(path))]
	if !ok {
		return Cell{}, e.m, false
	}
	return e.m.Cells[i], e.m, true
}

// CameraName returns the camera file name for a picture: the caption from
// its sheet.json when there is one, else the file's own name.
func CameraName(path string) string {
	if c, _, ok := Lookup(path); ok && c.Caption != "" {
		return c.Caption
	}
	return filepath.Base(path)
}
