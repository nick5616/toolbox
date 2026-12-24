package als

// A template without asking: Live ships sets of its own. They are looked for in
// the places Live installs to, and used only if they pass the same checks as
// one the person chose. Nothing is copied or changed there.

import (
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
)

// FactoryRoots are the folders an installed Live keeps its sets under.
var FactoryRoots = func() []string {
	var patterns []string
	switch runtime.GOOS {
	case "windows":
		data := os.Getenv("ProgramData")
		if data == "" {
			data = `C:\ProgramData`
		}
		patterns = []string{filepath.Join(data, "Ableton", "Live 1[12]*", "Resources")}
	case "darwin":
		patterns = []string{"/Applications/Ableton Live 1[12]*.app/Contents/App-Resources"}
	}
	var out []string
	for _, p := range patterns {
		found, _ := filepath.Glob(p)
		out = append(out, found...)
	}
	slices.Sort(out)
	slices.Reverse(out) // newest first
	return out
}

// Limits on one search.
const (
	factoryDepth = 8
	factoryTries = 40
	factoryWalk  = 30000
)

var factory struct {
	sync.Mutex
	roots string
	found *Template
}

// factoryTemplate is the first of Live's own sets that can be filled, or nil.
func factoryTemplate() *Template {
	roots := FactoryRoots()
	key := strings.Join(roots, "\x00")
	factory.Lock()
	defer factory.Unlock()
	if key == factory.roots {
		return factory.found
	}
	factory.roots, factory.found = key, nil
	seen, tried := 0, 0
	for _, root := range roots {
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if seen++; seen > factoryWalk || tried >= factoryTries || factory.found != nil {
				return fs.SkipAll
			}
			if d.IsDir() {
				rel, _ := filepath.Rel(root, p)
				if strings.Count(rel, string(filepath.Separator)) >= factoryDepth {
					return fs.SkipDir
				}
				return nil
			}
			if !d.Type().IsRegular() || !strings.EqualFold(filepath.Ext(p), ".als") {
				return nil
			}
			tried++
			if t, err := ReadTemplate(p); err == nil {
				factory.found = t
			}
			return nil
		})
	}
	return factory.found
}

// FindTemplate is the set to fill: the one the person chose, else one of Live's
// own, else nil. A chosen one that no longer works is an error only when there
// is nothing else.
func FindTemplate(stateDir string) (*Template, error) {
	t, err := LoadTemplate(stateDir)
	if err == nil && t != nil {
		return t, nil
	}
	if f := factoryTemplate(); f != nil {
		return f, nil
	}
	return nil, err
}
