// Package gather turns what a person drops or picks into sounds. A folder is
// gone through to the bottom, and a folder that holds one song's stems is known
// from then on as that song, whatever its files are called.
package gather

import (
	"cmp"
	"context"
	"encoding/json"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/names"
	"toolbox/core/arrange/tracks"
)

const (
	maxFiles = 4000
	maxDepth = 8
	// a stem's file is as long as its song's others, give or take
	sameSec = 1.5
	// shorter than this is a loop or a hit, not a song
	songSec = 30
)

// skip are folders that never hold songs.
var skip = []string{"__macosx", "ableton project info", "backup", "$recycle.bin", "node_modules"}

// Result is what was found.
type Result struct {
	// Paths are the sounds, folder by folder.
	Paths []string `json:"paths"`
	// Songs is how many songs they make.
	Songs int `json:"songs"`
	// Folders are those known to hold one song's stems.
	Folders []string `json:"folders"`
	// Walked says a folder was among what was given.
	Walked bool `json:"walked"`
	// Cut says there was more than is taken at once.
	Cut bool `json:"cut"`
}

// Walk expands folders. Files given by name are kept as they are, whatever they
// are; out of folders only the wanted kinds are taken.
func Walk(ctx context.Context, paths, exts []string) (Result, error) {
	res := Result{Paths: []string{}, Folders: []string{}}
	seen := map[string]bool{}
	add := func(p string) {
		if !seen[p] {
			seen[p] = true
			res.Paths = append(res.Paths, p)
		}
	}
	want := map[string]bool{}
	for _, e := range exts {
		want["."+strings.ToLower(strings.TrimPrefix(e, "."))] = true
	}
	for _, p := range paths {
		if !filepath.IsAbs(p) {
			return res, core.ValidationError("Files must have absolute paths", nil)
		}
		if st, err := os.Stat(p); err != nil || !st.IsDir() {
			add(p)
			continue
		}
		res.Walked = true
		byDir := map[string][]string{}
		root := filepath.Clean(p)
		err := filepath.WalkDir(root, func(at string, d fs.DirEntry, err error) error {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if err != nil { // a folder that can't be opened doesn't hide the rest
				if d != nil && d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			name := d.Name()
			if d.IsDir() {
				rel, _ := filepath.Rel(root, at)
				deep := strings.Count(rel, string(filepath.Separator)) >= maxDepth
				if at != root && (deep || strings.HasPrefix(name, ".") || slices.Contains(skip, strings.ToLower(name))) {
					return fs.SkipDir
				}
				return nil
			}
			if d.Type()&fs.ModeSymlink != 0 || strings.HasPrefix(name, ".") || !want[strings.ToLower(filepath.Ext(name))] {
				return nil
			}
			if len(seen)+count(byDir) >= maxFiles {
				res.Cut = true
				return fs.SkipAll
			}
			dir := filepath.Dir(at)
			byDir[dir] = append(byDir[dir], at)
			return nil
		})
		if err != nil {
			return res, err
		}
		dirs := make([]string, 0, len(byDir))
		for d := range byDir {
			dirs = append(dirs, d)
		}
		slices.SortFunc(dirs, natural)
		for _, d := range dirs {
			files := byDir[d]
			slices.SortFunc(files, natural)
			if oneSong(files) {
				names.SetFolder(d)
				res.Folders = append(res.Folders, d)
			}
			for _, f := range files {
				add(f)
			}
		}
	}
	songs := map[string]bool{}
	for _, p := range res.Paths {
		songs[strings.ToLower(names.Split(p).Title)] = true
	}
	res.Songs = len(songs)
	return res, ctx.Err()
}

func count(m map[string][]string) int {
	n := 0
	for _, v := range m {
		n += len(v)
	}
	return n
}

// oneSong decides whether a folder's sounds are the stems of one song that the
// file names alone don't already bring together.
func oneSong(files []string) bool {
	if len(files) < 2 {
		return false
	}
	titles := map[string]int{}
	parts, roles := 0, 0
	for _, f := range files {
		n := names.Split(f)
		titles[strings.ToLower(n.Title)]++
		if n.Part != "" {
			parts++
		}
		if n.Part != "" || tracks.GuessRole(filepath.Base(f)) != "" {
			roles++
		}
	}
	if parts == len(files) && len(titles) == 1 {
		return false // the names say it already
	}
	// several songs' stems lying side by side
	sets := 0
	for _, n := range titles {
		if n > 1 {
			sets++
		}
	}
	if parts > 0 && sets > 1 {
		return false
	}
	same, longest := alike(files)
	if longest > 0 && longest < songSec {
		return false // a sample pack
	}
	return same || roles*2 > len(files)
}

// alike says whether most files are as long as the longest, and how long that
// is (0 = unknown). Files whose header doesn't say are compared by size.
func alike(files []string) (bool, float64) {
	longest, known, near := 0.0, 0, 0
	secs := make([]float64, len(files))
	for i, f := range files {
		if s, _, ok := wav.Length(f); ok {
			secs[i] = s
			known++
			longest = math.Max(longest, s)
		}
	}
	if known == len(files) {
		for _, s := range secs {
			if longest-s < sameSec {
				near++
			}
		}
		return near*3 >= len(files)*2, longest
	}
	biggest := int64(0)
	sizes := make([]int64, len(files))
	ext := strings.ToLower(filepath.Ext(files[0]))
	for i, f := range files {
		st, err := os.Stat(f)
		if err != nil || strings.ToLower(filepath.Ext(f)) != ext {
			return false, longest
		}
		sizes[i] = st.Size()
		biggest = max(biggest, sizes[i])
	}
	for _, s := range sizes {
		if float64(s) > 0.985*float64(biggest) {
			near++
		}
	}
	return near*3 >= len(files)*2, longest
}

// natural orders "Song 2" before "Song 10".
func natural(a, b string) int {
	x, y := strings.ToLower(a), strings.ToLower(b)
	for x != "" && y != "" {
		n, m := digits(x), digits(y)
		if n > 0 && m > 0 {
			i, _ := strconv.ParseFloat(x[:n], 64)
			j, _ := strconv.ParseFloat(y[:m], 64)
			if i != j {
				return cmp.Compare(i, j)
			}
			x, y = x[n:], y[m:]
			continue
		}
		if x[0] != y[0] {
			return cmp.Compare(x[0], y[0])
		}
		x, y = x[1:], y[1:]
	}
	if c := cmp.Compare(len(x), len(y)); c != 0 {
		return c
	}
	return strings.Compare(a, b)
}

func digits(s string) int {
	n := 0
	for n < len(s) && s[n] >= '0' && s[n] <= '9' {
		n++
	}
	return n
}

// ---------- remembering ----------

// File is the list's name in the state folder.
const File = "song-folders.json"

// Memory keeps the known folders across restarts: a saved piece only holds
// paths, and has to read the same names from them next time.
type Memory struct {
	path string
	mu   sync.Mutex
	list []string
}

// Open reads the list and tells the names package ("" keeps nothing).
func Open(stateDir string) *Memory {
	m := &Memory{list: []string{}}
	if stateDir == "" {
		return m
	}
	m.path = filepath.Join(stateDir, File)
	if b, err := os.ReadFile(m.path); err == nil {
		_ = json.Unmarshal(b, &m.list) // a damaged file only loses names
	}
	if m.list == nil {
		m.list = []string{}
	}
	for _, d := range m.list {
		names.SetFolder(d)
	}
	return m
}

// List is every known folder.
func (m *Memory) List() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.list)
}

// Add keeps folders.
func (m *Memory) Add(dirs []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	was := len(m.list)
	for _, d := range dirs {
		if !slices.Contains(m.list, d) {
			m.list = append(m.list, d)
		}
	}
	if m.path == "" || len(m.list) == was {
		return nil
	}
	b, err := json.Marshal(m.list)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(m.path), 0o755); err != nil {
		return err
	}
	tmp := m.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, m.path)
}
