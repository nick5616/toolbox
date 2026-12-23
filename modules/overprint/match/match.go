// Package match ranks Library songs by their handshakes with a chosen one
// (SPEC milestone 8, "Find a match"). It finds the sound files and weighs what
// was found; listening to them is arrange.prepare's job.
package match

import (
	"io/fs"
	"math"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/modules/overprint/handshake"
)

// MaxFiles is as many sound files as are looked through.
const MaxFiles = 1500

// ours are folders of finished pieces: matching a song with a remix of itself
// helps nobody.
var ours = []string{"overprint", "horizon", "jams", "cabinet"}

// Files lists the sound files under dir, skipping hidden folders, links and the
// music tools' own output. more reports that it stopped at MaxFiles.
func Files(dir string) (paths []string, more bool) {
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil // a folder that can't be read is skipped
		}
		name := d.Name()
		if d.IsDir() {
			if p != dir && (strings.HasPrefix(name, ".") || (filepath.Dir(p) == filepath.Clean(dir) && slices.Contains(ours, strings.ToLower(name)))) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || strings.HasPrefix(name, ".") {
			return nil
		}
		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
		if !slices.ContainsFunc(core.AudioExtensions, func(x string) bool { return strings.TrimPrefix(x, ".") == ext }) {
			return nil
		}
		if len(paths) >= MaxFiles {
			more = true
			return filepath.SkipAll
		}
		paths = append(paths, p)
		return nil
	})
	return paths, more
}

// Weigh says how much reason two songs have to be on one sheet: their threads,
// the rarest counting most. Zero is none.
func Weigh(found []handshake.Found) float64 {
	s := 0.0
	for i, f := range handshakeTop(found, 4) {
		s += f.Rarity * math.Pow(0.6, float64(i))
	}
	return math.Round(s*1000) / 1000
}

func handshakeTop(found []handshake.Found, n int) []handshake.Found {
	f := slices.Clone(found)
	handshake.Rank(f)
	return f[:min(n, len(f))]
}

// Meeting is what one other song has in common with the chosen one.
type Meeting struct {
	ID    string
	Found []handshake.Found
	Score float64
}

// Rank hears the chosen song against each of the others, best first. Songs with
// nothing in common are kept at the end: a shrug is still an answer.
func Rank(chosen handshake.Song, others []handshake.Song) []Meeting {
	out := make([]Meeting, 0, len(others))
	for _, o := range others {
		found := handshake.Find([]handshake.Song{chosen, o})
		out = append(out, Meeting{ID: o.ID, Found: handshakeTop(found, 3), Score: Weigh(found)})
	}
	slices.SortStableFunc(out, func(a, b Meeting) int {
		switch {
		case a.Score > b.Score:
			return -1
		case a.Score < b.Score:
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}
