package horizon

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/ghost"
	"toolbox/core/arrange/tracks"
)

// Ghosts (SPEC "Ghosts"): other songs' shapes under yours. A GhostRef keeps
// only numbers per bar and where the file was; it never carries audio.

// GhostCandidate is a song that could be traced: one file, or a set of stems.
type GhostCandidate struct {
	Name  string   `json:"name"`
	Paths []string `json:"paths"`
	Stems bool     `json:"stems"`
	// Ready is true when every file has already been listened to.
	Ready bool `json:"ready"`
}

const maxCandidates = 2000 // audio files looked at

var stemSuffix = regexp.MustCompile(`(?i)(^|[ _\-.]*)[\[(]?\b(lead vocals?|backing vocals?|vocals?|drums|bass|other|instrumental|guitar|piano|no[ _]vocals)\b[\])]?$`)

// Folders of the Library that hold what the music tools themselves made: a
// ghost is somebody's finished song, not this piece's own stems coming back.
var madeHere = []string{"Horizon", "Overprint", "Jams"}

// Shorter than this it's a loop or a hit, not a song with a shape.
const songSeconds = 40

// song says whether files look like a song. Only what can be told cheaply is
// judged; anything else is given the benefit of the doubt.
func song(paths []string) bool {
	for _, p := range paths {
		if strings.EqualFold(filepath.Ext(p), ".wav") {
			r, err := wav.Open(p)
			if err != nil {
				return true
			}
			long := r.Frames >= r.Rate*songSeconds
			_ = r.Close()
			if long {
				return true
			}
			continue
		}
		if st, err := os.Stat(p); err != nil || st.Size() > 400_000 {
			return true
		}
	}
	return false
}

// candidatesIn lists the songs under a folder. Stem files of one title (or
// bare "drums.wav", "bass.wav" in one folder) are one song. The tools' own
// folders in skip are left out.
func candidatesIn(dir string, skip ...string) []GhostCandidate {
	type key struct{ dir, title string }
	groups := map[key]*GhostCandidate{}
	var order []key
	seen := 0
	_ = filepath.WalkDir(dir, func(path string, e fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if e.IsDir() {
			if path != dir && (strings.HasPrefix(e.Name(), ".") || slices.Contains(skip, path)) {
				return filepath.SkipDir
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(path))
		if !slices.Contains(core.AudioExtensions, ext) {
			return nil
		}
		if seen++; seen > maxCandidates {
			return filepath.SkipAll
		}
		name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
		k, title, stem := key{path, ""}, name, false
		if loc := stemSuffix.FindStringIndex(name); loc != nil {
			title, stem = strings.Trim(name[:loc[0]], " -_."), true
			if title == "" {
				title = filepath.Base(filepath.Dir(path))
			}
			k = key{filepath.Dir(path), strings.ToLower(title)}
		}
		c := groups[k]
		if c == nil {
			c = &GhostCandidate{Name: title, Stems: stem}
			groups[k] = c
			order = append(order, k)
		}
		c.Paths = append(c.Paths, path)
		return nil
	})
	out := []GhostCandidate{}
	names := map[string]int{}
	for _, k := range order {
		c := groups[k]
		c.Stems = c.Stems && len(c.Paths) > 1
		sort.Strings(c.Paths)
		if !song(c.Paths) {
			continue
		}
		names[strings.ToLower(c.Name)]++
		out = append(out, *c)
	}
	// two songs of one name are told apart by their folders
	for i := range out {
		if names[strings.ToLower(out[i].Name)] > 1 {
			out[i].Name += " (" + filepath.Base(filepath.Dir(out[i].Paths[0])) + ")"
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}

// ghostFiles drops a whole mix listed beside its own stems.
func ghostFiles(paths []string) []string {
	var stems []string
	for _, p := range paths {
		if stemSuffix.MatchString(strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))) || tracks.GuessRole(p) == arrange.RoleDrums {
			stems = append(stems, p)
		}
	}
	if len(stems) > 1 {
		return stems
	}
	return paths
}

// ghostRef lays a ghost into a document.
func ghostRef(g ghost.Ghost, path string) GhostRef {
	return GhostRef{
		ID: "ghost-" + core.NewID(), Name: g.Name, Path: path, Bars: g.Bars,
		Energy: g.Energy, Turns: g.Turns, Full: g.Full, Betrayed: -1, Opacity: 0.35,
	}
}

// ghostOf is a ref's shape as it is shown: betrayed from its bar, if it is.
func ghostOf(r GhostRef) ghost.Ghost {
	g := ghost.Ghost{Name: r.Name, Bars: r.Bars, Energy: r.Energy, Full: r.Full, Turns: r.Turns}
	if r.Betrayed >= 0 {
		return ghost.Betrayed(g, r.Betrayed)
	}
	return g
}

// GhostStroke is the horizon that follows a ghost (and its betrayal) over a
// piece of so many bars (0 = the ghost's length).
func GhostStroke(r GhostRef, bars float64) []arrange.Point {
	return ghost.Lean(ghostOf(r), bars, r.Stretch)
}

// GhostView is a ghost as it now stands, with the stroke it would give.
type GhostView struct {
	Ref    GhostRef        `json:"ref"` // what the document keeps
	Shown  ghost.Ghost     `json:"shown"`
	Stroke []arrange.Point `json:"stroke"`
}

// Betray turns a ghost against itself from a bar of the piece on (below 0 =
// not at all).
func Betray(r GhostRef, from, bars float64) GhostView {
	r.Betrayed = from
	if from >= 0 && r.Stretch && bars > 0 {
		r.Betrayed = from * r.Bars / bars
	}
	if r.Betrayed < 0 {
		r.Betrayed = -1
	}
	return GhostView{Ref: r, Shown: ghostOf(r), Stroke: GhostStroke(r, bars)}
}
