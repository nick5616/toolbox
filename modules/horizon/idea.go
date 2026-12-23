package horizon

import (
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"toolbox/core/arrange"
)

// Parts of one idea share one tempo and one grid. Files of the same length
// were made to play together: a tempo written in any of their names counts for
// all of them, and a file that is a whole number of bars at that tempo is a
// loop from its first sample. What was heard is only the fallback.

var nameBPM = regexp.MustCompile(`(?i)(\d{2,3}(?:\.\d+)?)[ _-]*bpm`)

const (
	sameLengthSec = 0.05
	wholeBars     = 0.06 // bars: how close to a whole number a loop's length is
	longestLoop   = 70.0 // seconds; longer files are songs, and keep their grid
)

func bpmInName(path string) float64 {
	m := nameBPM.FindStringSubmatch(filepath.Base(path))
	if m == nil {
		return 0
	}
	v, err := strconv.ParseFloat(m[1], 64)
	if err != nil || v < 40 || v > 260 {
		return 0
	}
	return v
}

func barsAt(sec, bpm float64) (float64, bool) {
	bars := sec * bpm / 240
	whole := math.Round(bars)
	return whole, whole >= 1 && math.Abs(bars-whole) <= wholeBars
}

// sharedBPM is the tempo a set of same-length files agrees on: from a name,
// else the heard tempo (or its double or half) that makes the length a whole
// number of bars for the most of them. 0 = no agreement.
func sharedBPM(set []Heard, idx []int) float64 {
	for _, i := range idx {
		if v := bpmInName(set[i].Part.Path); v > 0 {
			return v
		}
	}
	sec := set[idx[0]].Seconds
	best, most, bestPow := 0.0, 0, false
	for _, i := range idx {
		heard := set[i].Part.Grid.BPM
		for _, v := range []float64{heard, heard * 2, heard / 2} {
			bars, ok := barsAt(sec, v)
			if !ok || v < 60 || v > 200 {
				continue
			}
			votes := 0
			for _, j := range idx {
				g := set[j].Part.Grid.BPM
				for _, w := range []float64{g, g * 2, g / 2} {
					if math.Abs(w-v) < 1.5 {
						votes++
						break
					}
				}
			}
			pow := int(bars)&(int(bars)-1) == 0
			if votes > most || (votes == most && pow && !bestPow) {
				best, most, bestPow = bars*240/sec, votes, pow
			}
		}
	}
	return math.Round(best*100) / 100
}

func oneIdea(set []Heard) {
	done := make([]bool, len(set))
	for i := range set {
		if done[i] || set[i].Seconds <= 0 {
			continue
		}
		var idx []int
		for j := i; j < len(set); j++ {
			if !done[j] && math.Abs(set[j].Seconds-set[i].Seconds) < sameLengthSec {
				idx = append(idx, j)
				done[j] = true
			}
		}
		sec := set[i].Seconds
		if sec > longestLoop {
			continue
		}
		bpm := sharedBPM(set, idx)
		if bpm <= 0 {
			continue
		}
		bars, ok := barsAt(sec, bpm)
		if !ok {
			continue
		}
		for _, j := range idx {
			h := &set[j]
			if !h.Prepared {
				continue
			}
			h.Part.Grid = arrange.Grid{BPM: bpm, Steady: true, Confirmed: true, Confidence: 1}
			h.Part.Bars, h.Problem = bars, ""
			if h.Part.Role == arrange.RoleOneShot || (h.Part.Role == arrange.RoleTexture && bars >= 1) {
				h.Part.Role = arrange.RoleMusic
			}
		}
	}
}

var stemName = regexp.MustCompile(`(?i)(^|[ _.\-\[(])(vocals?|drums|bass|other|instrumental)[\])]?\.\w+$`)

// befriend ties parts that were made together: files of one folder, the same
// length at the same tempo, named as stems or with their tempo. The window's
// twin is befriendMade in frontend/src/tools/horizon/model.ts.
func befriend(d *Document) {
	key := func(p Part) string {
		if p.Bars <= 0 || p.Grid.BPM <= 0 || (bpmInName(p.Path) == 0 && !stemName.MatchString(filepath.Base(p.Path))) {
			return ""
		}
		return fmt.Sprintf("%s|%.1f|%.1f", filepath.Dir(p.Path), p.Grid.BPM, p.Bars)
	}
	for i := range d.Parts {
		k := key(d.Parts[i])
		for j := range d.Parts {
			if i != j && k != "" && key(d.Parts[j]) == k && !slices.Contains(d.Parts[i].Friends, d.Parts[j].ID) {
				d.Parts[i].Friends = append(d.Parts[i].Friends, d.Parts[j].ID)
			}
		}
	}
}

var (
	nameJunk = regexp.MustCompile(`(?i)\s*(\[[^\]]*\]|\((official[^)]*|lyrics?[^)]*|audio|video|hd)\))`)
	stemTail = regexp.MustCompile(`(?i)(^|\s*[-_(\[]\s*)(lead vocals?|backing vocals?|vocals?|drums|bass|other|instrumental)[\])]?$`)
)

// shortName is what a part is called on the silk: a stem by what it is, anything
// else by its file name without the download's leftovers.
func shortName(path string) string {
	name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	if m := stemTail.FindStringSubmatch(name); m != nil {
		return strings.ToUpper(m[2][:1]) + strings.ToLower(m[2][1:])
	}
	// the tempo is on the header already
	if clean := strings.Trim(nameBPM.ReplaceAllString(nameJunk.ReplaceAllString(name, ""), ""), " -_"); clean != "" {
		return clean
	}
	return name
}
