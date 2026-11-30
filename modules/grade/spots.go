package grade

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Selective Color's selections ("spots"; docs/specs/selective-color.md).
// Mirrors frontend/src/grade/spots.ts. Go owns the geometry: object masks
// (SAM 2.1 tiny on a crop), colour pieces, the RGB spot map (R, G, B =
// selections 0..2) and one grey overlay per selection. Everything lives in
// the picture's cache folder:
//
//	<cache>/grade/<fileKey>/spots.json
//	                        spots/<piece>-<points hash>.png (+ .json: the crop)
//	                        spots-<hash>.png, spot<i>-<hash>.png

// Limits.
const (
	SpotsVersion    = 1
	MaxSpots        = 3
	MaxSpotPieces   = 64
	MaxSpotPoints   = 16
	MaxSpotName     = 40
	SpotMapLong     = 2048 // the map's long side (the shader samples it linearly)
	SpotOverlayLong = 1024
)

// SpotSet is a picture's selections.
type SpotSet struct {
	V     int    `json:"v"`
	Spots []Spot `json:"spots"`
	// Set by Go: the spot map ("" = none), one overlay per selection ("" for
	// one with nothing selected), the map's size.
	Map      string   `json:"map"`
	Overlays []string `json:"overlays"`
	W        int      `json:"w"`
	H        int      `json:"h"`
}

// Spot is one selection and its treatment.
type Spot struct {
	ID     string      `json:"id"`
	Name   string      `json:"name"`
	On     bool        `json:"on"`
	Keep   string      `json:"keep"`   // "" (the look) | "color" (original colour) | "shot" (original pixels)
	Pop    float64     `json:"pop"`    // 0..1
	Bright float64     `json:"bright"` // -1..1
	Warm   float64     `json:"warm"`   // -1..1
	Hue    float64     `json:"hue"`    // -180..180
	Soft   float64     `json:"soft"`   // 0..1, edge softness
	Limit  SpotLimit   `json:"limit"`
	Pieces []SpotPiece `json:"pieces"`
}

// SpotLimit keeps only the colours near Hex (Auto: the colour Go found inside
// the selection when Hex is empty).
type SpotLimit struct {
	On   bool    `json:"on"`
	Tol  float64 `json:"tol"`
	Hex  string  `json:"hex"`
	Auto string  `json:"auto"`
}

// SpotPiece is one click's worth of a selection.
type SpotPiece struct {
	ID        string      `json:"id"`
	Kind      string      `json:"kind"` // "object" | "color"
	Minus     bool        `json:"minus"`
	Points    []SpotPoint `json:"points"` // object
	Mask      string      `json:"mask"`   // object, set by Go
	Crop      []float64   `json:"crop"`   // object, set by Go: x, y, w, h (0..1)
	X         float64     `json:"x"`      // color: where it was sampled
	Y         float64     `json:"y"`
	Hex       string      `json:"hex"` // color ("" = sample at x, y)
	Tol       float64     `json:"tol"`
	Connected bool        `json:"connected"`
}

// SpotPoint is a click, 0..1 of the upright picture (y down).
type SpotPoint struct {
	X   float64 `json:"x"`
	Y   float64 `json:"y"`
	Pos bool    `json:"pos"`
}

var spotIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{6}$`)

// EmptySpots is a set with no selections.
func EmptySpots() SpotSet {
	return SpotSet{V: SpotsVersion, Spots: []Spot{}, Overlays: []string{}}
}

// spotHex is a #rrggbb colour or "".
func spotHex(s string) string {
	h, _ := normHex(s)
	return h
}

// NormalizeSpots clamps a set from the UI or a file. The paths Go owns
// (masks, map, overlays) are dropped: they are derived again from the
// picture's cache folder, never trusted.
func NormalizeSpots(in SpotSet) SpotSet {
	out := EmptySpots()
	seen := map[string]bool{}
	for _, s := range in.Spots {
		if len(out.Spots) >= MaxSpots || !spotIDRe.MatchString(s.ID) || seen[s.ID] {
			continue
		}
		seen[s.ID] = true
		name := strings.TrimSpace(s.Name)
		if utf8.RuneCountInString(name) > MaxSpotName {
			name = string([]rune(name)[:MaxSpotName])
		}
		if name == "" {
			name = "Selection"
		}
		keep := s.Keep
		if keep != "color" && keep != "shot" {
			keep = ""
		}
		ns := Spot{
			ID: s.ID, Name: name, On: s.On, Keep: keep,
			Pop: clamp(s.Pop, 0, 1), Bright: clamp(s.Bright, -1, 1), Warm: clamp(s.Warm, -1, 1), Hue: clamp(s.Hue, -180, 180),
			Soft:   clamp(s.Soft, 0, 1),
			Limit:  SpotLimit{On: s.Limit.On, Tol: clamp(s.Limit.Tol, 0, 1), Hex: spotHex(s.Limit.Hex)},
			Pieces: []SpotPiece{},
		}
		pseen := map[string]bool{}
		for _, p := range s.Pieces {
			if len(ns.Pieces) >= MaxSpotPieces || !spotIDRe.MatchString(p.ID) || pseen[p.ID] {
				continue
			}
			pseen[p.ID] = true
			np := SpotPiece{ID: p.ID, Kind: p.Kind, Minus: p.Minus, Points: []SpotPoint{}, Crop: []float64{}}
			switch p.Kind {
			case "object":
				for _, q := range p.Points {
					if len(np.Points) >= MaxSpotPoints {
						break
					}
					np.Points = append(np.Points, SpotPoint{X: clamp(q.X, 0, 1), Y: clamp(q.Y, 0, 1), Pos: q.Pos})
				}
				if !hasPositive(np.Points) {
					continue // a piece without a positive click selects nothing
				}
			case "color":
				np.X, np.Y = clamp(p.X, 0, 1), clamp(p.Y, 0, 1)
				np.Hex, np.Tol, np.Connected = spotHex(p.Hex), clamp(p.Tol, 0, 1), p.Connected
			default:
				continue
			}
			ns.Pieces = append(ns.Pieces, np)
		}
		out.Spots = append(out.Spots, ns)
	}
	return out
}

func hasPositive(ps []SpotPoint) bool {
	for _, p := range ps {
		if p.Pos {
			return true
		}
	}
	return false
}

// anySelected says whether a set has a selection that is on and adds something.
func (s SpotSet) anySelected() bool {
	for _, sp := range s.Spots {
		if !sp.On {
			continue
		}
		for _, p := range sp.Pieces {
			if !p.Minus {
				return true
			}
		}
	}
	return false
}

// pieceMaskName is an object piece's mask file name (its id and its clicks).
func pieceMaskName(p SpotPiece) string {
	b, _ := json.Marshal(p.Points)
	h := sha256.Sum256(b)
	return p.ID + "-" + hex.EncodeToString(h[:6]) + ".png"
}

// geometryHash names the map: everything the map depends on.
func geometryHash(set SpotSet) string {
	type g struct {
		Soft   float64
		Limit  SpotLimit
		Pieces []SpotPiece
	}
	gs := make([]g, 0, len(set.Spots))
	for _, s := range set.Spots {
		ps := make([]SpotPiece, len(s.Pieces))
		for i, p := range s.Pieces {
			p.Mask = filepath.Base(p.Mask)
			ps[i] = p
		}
		lim := s.Limit
		lim.Auto = ""
		if !lim.On {
			lim = SpotLimit{}
		}
		gs = append(gs, g{Soft: s.Soft, Limit: lim, Pieces: ps})
	}
	b, _ := json.Marshal(struct {
		V int
		L int
		S []g
	}{2, SpotMapLong, gs})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:6])
}

// spotsFile is where a picture's selections are saved.
func spotsFile(dir string) string { return filepath.Join(dir, "spots.json") }

// inside says whether p is a file directly or below dir.
func inside(dir, p string) bool {
	if p == "" {
		return false
	}
	rel, err := filepath.Rel(dir, p)
	return err == nil && rel != "." && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel)
}

// loadSpots reads a picture's saved selections (an empty set when there are
// none). Paths are checked against dir and dropped when missing.
func loadSpots(dir string) SpotSet {
	b, err := os.ReadFile(spotsFile(dir))
	if err != nil {
		return EmptySpots()
	}
	var raw SpotSet
	if json.Unmarshal(b, &raw) != nil || raw.V != SpotsVersion {
		return EmptySpots()
	}
	set := NormalizeSpots(raw)
	for i := range set.Spots {
		if k := spotIndex(raw, set.Spots[i].ID); k >= 0 {
			set.Spots[i].Limit.Auto = spotHex(raw.Spots[k].Limit.Auto)
		}
		for j := range set.Spots[i].Pieces {
			p := &set.Spots[i].Pieces[j]
			if p.Kind != "object" {
				continue
			}
			mask := filepath.Join(dir, "spots", pieceMaskName(*p))
			if crop, ok := readCrop(mask); ok && regular(mask) {
				p.Mask, p.Crop = mask, crop
			}
		}
	}
	if inside(dir, raw.Map) && regular(raw.Map) {
		set.Map, set.W, set.H = raw.Map, raw.W, raw.H
		for k := range set.Spots {
			o := ""
			if k < len(raw.Overlays) && inside(dir, raw.Overlays[k]) && regular(raw.Overlays[k]) {
				o = raw.Overlays[k]
			}
			set.Overlays = append(set.Overlays, o)
		}
	}
	return set
}

func spotIndex(s SpotSet, id string) int {
	for i, sp := range s.Spots {
		if sp.ID == id {
			return i
		}
	}
	return -1
}

// saveSpots writes the set (atomically).
func saveSpots(dir string, set SpotSet) error {
	b, err := json.MarshalIndent(set, "", " ")
	if err != nil {
		return fmt.Errorf("encode selections: %w", err)
	}
	tmp := spotsFile(dir) + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return fmt.Errorf("save selections: %w", err)
	}
	if err := os.Rename(tmp, spotsFile(dir)); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("save selections: %w", err)
	}
	return nil
}

func readCrop(mask string) ([]float64, bool) {
	b, err := os.ReadFile(strings.TrimSuffix(mask, ".png") + ".json")
	if err != nil {
		return nil, false
	}
	var c []float64
	if json.Unmarshal(b, &c) != nil || len(c) != 4 {
		return nil, false
	}
	for _, v := range c {
		if math.IsNaN(v) || v < 0 || v > 1 {
			return nil, false
		}
	}
	return c, true
}

func writeCrop(mask string, crop []float64) error {
	b, _ := json.Marshal(crop)
	return os.WriteFile(strings.TrimSuffix(mask, ".png")+".json", b, 0o644)
}

// tidySpots removes masks, maps and overlays the set no longer uses.
func tidySpots(dir string, set SpotSet) {
	keep := map[string]bool{set.Map: true}
	for _, o := range set.Overlays {
		keep[o] = true
	}
	for _, s := range set.Spots {
		for _, p := range s.Pieces {
			if p.Mask != "" {
				keep[p.Mask] = true
				keep[strings.TrimSuffix(p.Mask, ".png")+".json"] = true
			}
		}
	}
	old, _ := filepath.Glob(filepath.Join(dir, "spot*-*.png"))
	masks, _ := filepath.Glob(filepath.Join(dir, "spots", "*"))
	for _, p := range append(old, masks...) {
		if !keep[p] {
			_ = os.Remove(p)
		}
	}
}
