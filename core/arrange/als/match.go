package als

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode"
)

// Ableton's "All Individual Tracks" export writes one file per track, named
// "<set or export name> <track name>.wav", each as long as the arrangement.

var audioExt = map[string]bool{".wav": true, ".aif": true, ".aiff": true, ".flac": true, ".mp3": true, ".m4a": true, ".ogg": true}

// MaxFiles bounds one search for sounds.
const (
	MaxFiles   = 4000
	maxFolders = 64
)

func fold(s string) string {
	var b strings.Builder
	space := false
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '#' {
			if space && b.Len() > 0 {
				b.WriteByte(' ')
			}
			space = false
			b.WriteRune(r)
			continue
		}
		space = true
	}
	return b.String()
}

// trackKey drops Live's "3-" numbering from a track name.
func trackKey(name string) string {
	k := fold(name)
	head, rest, ok := strings.Cut(k, " ")
	if ok && head != "" && strings.Trim(head, "0123456789") == "" {
		return rest
	}
	return k
}

// score rates a file as the export of a track: 0 = not it.
func score(file, set, track string) int {
	stem := fold(strings.TrimSuffix(filepath.Base(file), filepath.Ext(file)))
	full, key := fold(track), trackKey(track)
	if full == "" {
		return 0
	}
	switch {
	case stem == full:
		return 100
	case set != "" && (stem == set+" "+full || stem == set+" "+key):
		return 95
	case stem == key:
		return 90
	case strings.HasSuffix(stem, " "+full):
		return 80
	case key != full && strings.HasSuffix(stem, " "+key) && len(key) > 2:
		return 60
	}
	return 0
}

// Match gives each track with something on it at most one file, best names
// first, so "Bass" doesn't take "Sub Bass"'s file. The result is by index into
// s.Tracks.
func Match(s *Set, setPath string, files []string) map[int]string {
	set := fold(strings.TrimSuffix(filepath.Base(setPath), filepath.Ext(setPath)))
	type pair struct{ score, track, file int }
	var pairs []pair
	for ti, t := range s.Tracks {
		if t.Kind == KindReturn || t.Kind == KindGroup || len(t.Clips)+len(t.Session) == 0 {
			continue
		}
		for fi, f := range files {
			if n := score(f, set, t.Name); n > 0 {
				pairs = append(pairs, pair{n*1000 + len(fold(t.Name)), ti, fi})
			}
		}
	}
	sort.SliceStable(pairs, func(a, b int) bool { return pairs[a].score > pairs[b].score })
	out, used := map[int]string{}, map[int]bool{}
	for _, p := range pairs {
		if out[p.track] == "" && !used[p.file] {
			out[p.track], used[p.file] = files[p.file], true
		}
	}
	return out
}

// Audio lists the sound files in the folders given (and files given as they
// are), one level deep.
func Audio(paths []string) []string {
	var out []string
	seen := map[string]bool{}
	add := func(p string) {
		if audioExt[strings.ToLower(filepath.Ext(p))] && !seen[p] && len(out) < MaxFiles {
			seen[p] = true
			out = append(out, p)
		}
	}
	for _, p := range paths {
		st, err := os.Stat(p)
		if err != nil {
			continue
		}
		if !st.IsDir() {
			add(p)
			continue
		}
		list, _ := os.ReadDir(p)
		for _, e := range list {
			if e.Type().IsRegular() {
				add(filepath.Join(p, e.Name()))
			}
		}
	}
	return out
}

// Nearby finds the export folder beside a set: the set's own folder or a folder
// in it whose files answer to the most tracks. It returns "" when none does.
func Nearby(s *Set, setPath string) (string, map[int]string) {
	dir := filepath.Dir(setPath)
	folders := []string{dir}
	list, _ := os.ReadDir(dir)
	for _, e := range list {
		// "Samples" holds the set's raw material, not exports.
		if e.IsDir() && len(folders) < maxFolders && !strings.EqualFold(e.Name(), "Samples") && !strings.EqualFold(e.Name(), "Backup") && !strings.HasPrefix(e.Name(), ".") {
			folders = append(folders, filepath.Join(dir, e.Name()))
		}
	}
	best, found := "", map[int]string{}
	for _, f := range folders {
		m := Match(s, setPath, Audio([]string{f}))
		if len(m) > len(found) {
			best, found = f, m
		}
	}
	return best, found
}
