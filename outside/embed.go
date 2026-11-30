// Package outsidefiles embeds the catalogue of known outside tools (Phase 24):
// each folder holds a toolbox-tool.json and the adapter files Toolbox writes
// to <support>/outside-tools/<id>/adapter/. Tests and caches are never embedded.
package outsidefiles

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"path"
	"sort"
	"strings"
)

// FS holds the catalogue at its repo-relative paths (explicit globs: no
// tests, no __pycache__).
//
//go:embed chaos/toolbox-tool.json chaos/*.py
var FS embed.FS

// Entry is one catalogue tool.
type Entry struct {
	// Name is the folder name ("chaos"), used in Registration.Source "catalog:<name>".
	Name string
	// Manifest is its toolbox-tool.json.
	Manifest []byte
	// Adapter maps file names to contents (everything else in the folder).
	Adapter map[string][]byte
	// Hash is a sha256 over the adapter files (path + content).
	Hash string
}

// Catalog returns every catalogue entry, by name.
func Catalog() []Entry {
	dirs, _ := fs.ReadDir(FS, ".")
	out := []Entry{}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		e := Entry{Name: d.Name(), Adapter: map[string][]byte{}}
		files, _ := fs.ReadDir(FS, d.Name())
		var names []string
		for _, f := range files {
			if f.IsDir() {
				continue
			}
			b, err := FS.ReadFile(path.Join(d.Name(), f.Name()))
			if err != nil {
				continue
			}
			if f.Name() == "toolbox-tool.json" {
				e.Manifest = b
				continue
			}
			if strings.HasPrefix(f.Name(), "test_") {
				continue
			}
			e.Adapter[f.Name()] = b
			names = append(names, f.Name())
		}
		sort.Strings(names)
		h := sha256.New()
		for _, n := range names {
			h.Write([]byte(n))
			h.Write([]byte{0})
			h.Write(e.Adapter[n])
		}
		e.Hash = hex.EncodeToString(h.Sum(nil))
		if e.Manifest != nil {
			out = append(out, e)
		}
	}
	return out
}
