package als

import (
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/export/wav"
)

// KindSet marks the Live Set among an export's files.
const KindSet = "ableton"

// silentDB is below what counts as sound in a stem.
const silentDB = -72

// AddToExport writes "<piece> <tempo>.als" into an export's folder: one audio
// track per stem, a clip wherever the stem sounds (cut at the sections),
// locators at the sections. It needs stems, and a template. The returned file is not yet one of the job's outputs.
func AddToExport(stateDir string, res export.Result, score arrange.Score) (export.File, error) {
	var none export.File
	t, err := FindTemplate(stateDir)
	if err != nil {
		return none, err
	}
	if t == nil {
		return none, refuse("Choose a Live set of yours first")
	}
	p := Project{Tempo: score.TempoBPM}
	barSec := 240 / score.TempoBPM
	var cuts []float64
	for _, s := range score.Sections {
		cuts = append(cuts, math.Round(s.Bar*4)/4)
		p.Locators = append(p.Locators, Locator{Beat: s.Bar * 4, Name: s.Name})
	}
	for _, f := range res.Files {
		if f.Kind != export.KindStem {
			continue
		}
		rel, err := filepath.Rel(res.Dir, f.Path)
		if err != nil {
			return none, core.Errorf(core.CodeInternal, "Couldn't write the Live Set").WithCause(err)
		}
		nt := NewTrack{Name: title(f.Name), Color: -1, Sample: Sample{File: f.Path, RelPath: filepath.ToSlash(rel), Seconds: res.Seconds, Rate: 44100}}
		spans := [][2]float64{{0, res.Seconds / barSec}}
		if strings.EqualFold(filepath.Ext(f.Path), ".wav") {
			s, rate, secs, err := sounding(f.Path, barSec)
			if err != nil {
				return none, err
			}
			spans, nt.Rate, nt.Seconds = s, rate, secs
		}
		for _, sp := range cutAt(spans, cuts) {
			// never past the end of the file
			end := math.Min(sp[1], nt.Seconds/barSec)
			if end-sp[0] < 1e-6 {
				continue
			}
			mode := WarpComplex
			if strings.Contains(strings.ToLower(f.Name), "drum") {
				mode = WarpBeats
			}
			nt.Clips = append(nt.Clips, NewClip{WarpMode: mode, Name: nt.Name, StartBeat: sp[0] * 4, EndBeat: end * 4, OffsetSec: sp[0] * barSec})
		}
		if len(nt.Clips) > 0 {
			p.Tracks = append(p.Tracks, nt)
		}
	}
	if len(p.Tracks) == 0 {
		return none, refuse("A Live Set needs stems: tick Stems and export again")
	}
	base := strings.TrimSuffix(filepath.Base(res.Files[0].Path), filepath.Ext(res.Files[0].Path))
	base = strings.TrimSuffix(base, " unmastered")
	out := filepath.Join(res.Dir, base+".als")
	if err := t.Write(out, p); err != nil {
		return none, err
	}
	// Live treats a folder holding this one as the set's project, which is what
	// the relative sample paths are counted from.
	if err := os.MkdirAll(filepath.Join(res.Dir, "Ableton Project Info"), 0o755); err != nil {
		return none, core.Errorf(core.CodeInternal, "Couldn't write the Live Set").WithCause(err)
	}
	return export.File{Path: out, Kind: KindSet, Name: "Live Set (experimental)"}, nil
}

func title(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// sounding lists the stretches, in bars, where a stem isn't silent. Bars are
// taken whole, so tails are kept.
func sounding(path string, barSec float64) ([][2]float64, int, float64, error) {
	r, err := wav.Open(path)
	if err != nil {
		return nil, 0, 0, core.Errorf(core.CodeInternal, "Couldn't read a stem for the Live Set").WithCause(err)
	}
	defer r.Close()
	per := barSec * float64(r.Rate)
	secs := float64(r.Frames) / float64(r.Rate)
	bars := int(math.Ceil(float64(r.Frames)/per - 1e-6))
	loud := make([]bool, max(bars, 0))
	floor := math.Pow(10, silentDB/20.0)
	left, right := make([]float64, 8192), make([]float64, 8192)
	at := 0
	for {
		n, err := r.Read(left, right)
		for i := range n {
			if math.Abs(left[i]) > floor || math.Abs(right[i]) > floor {
				if b := int(float64(at+i) / per); b < len(loud) {
					loud[b] = true
				}
			}
		}
		at += n
		if n == 0 {
			break
		}
		if err != nil {
			return nil, 0, 0, core.Errorf(core.CodeInternal, "Couldn't read a stem for the Live Set").WithCause(err)
		}
	}
	var out [][2]float64
	for i, on := range loud {
		if !on {
			continue
		}
		if n := len(out); n > 0 && out[n-1][1] == float64(i) {
			out[n-1][1]++
		} else {
			out = append(out, [2]float64{float64(i), float64(i + 1)})
		}
	}
	return out, r.Rate, secs, nil
}

// cutAt splits stretches at the section lines.
func cutAt(spans [][2]float64, cuts []float64) [][2]float64 {
	cuts = slices.Clone(cuts)
	slices.Sort(cuts)
	var out [][2]float64
	for _, s := range spans {
		from := s[0]
		for _, c := range cuts {
			if c > from+1e-6 && c < s[1]-1e-6 {
				out = append(out, [2]float64{from, c})
				from = c
			}
		}
		out = append(out, [2]float64{from, s[1]})
	}
	return out
}
