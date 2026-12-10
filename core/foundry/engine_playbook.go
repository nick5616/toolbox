package foundry

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/foundry/playbook"
)

var pbMu sync.Mutex // one playbook writer at a time

func contextBG() context.Context { return context.Background() }

// readOverrides reads <PlaybookDir>/*.md.
func (e *Engine) readOverrides() map[string]string {
	out := map[string]string{}
	entries, err := os.ReadDir(e.o.Paths.PlaybookDir())
	if err != nil {
		return out
	}
	for _, en := range entries {
		if en.IsDir() || !strings.HasSuffix(en.Name(), ".md") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(e.o.Paths.PlaybookDir(), en.Name()))
		if err == nil {
			out[en.Name()] = string(b)
		}
	}
	return out
}

// playbookFiles is the effective playbook: the defaults overlaid with the
// user's overrides.
func (e *Engine) playbookFiles() map[string]string {
	files := playbook.Defaults()
	for n, c := range e.readOverrides() {
		files[n] = c
	}
	return files
}

// PlaybookHash is the version of a set of playbook files: the first 12 hex
// characters of the sha256 of the sorted names and contents.
func PlaybookHash(files map[string]string) string {
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	h := sha256.New()
	for _, n := range names {
		h.Write([]byte(n))
		h.Write([]byte{0})
		h.Write([]byte(files[n]))
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))[:12]
}

func (e *Engine) readPlaybookVersions() []PlaybookVersion {
	b, err := os.ReadFile(e.o.Paths.PlaybookVersionsFile())
	if err != nil {
		return []PlaybookVersion{}
	}
	var vs []PlaybookVersion
	if json.Unmarshal(b, &vs) != nil || vs == nil {
		return []PlaybookVersion{}
	}
	return vs
}

func (e *Engine) writePlaybookVersions(vs []PlaybookVersion) error {
	if err := os.MkdirAll(e.o.Paths.PlaybookDir(), 0o755); err != nil {
		return fmt.Errorf("creating the playbook folder: %w", err)
	}
	b, _ := json.MarshalIndent(vs, "", "  ")
	return writeFileAtomic(e.o.Paths.PlaybookVersionsFile(), b)
}

// recordPlaybookVersion appends the current version when it differs from the
// last recorded one and returns it.
func (e *Engine) recordPlaybookVersion(note string) string {
	pbMu.Lock()
	defer pbMu.Unlock()
	v := PlaybookHash(e.playbookFiles())
	vs := e.readPlaybookVersions()
	if len(vs) > 0 && vs[len(vs)-1].Hash == v {
		return v
	}
	vs = append(vs, PlaybookVersion{Hash: v, Note: note, CreatedAt: e.nowMs()})
	if err := e.writePlaybookVersions(vs); err != nil {
		e.logf("foundry: %v", err)
	}
	return v
}

func (e *Engine) ensurePlaybookVersion() {
	note := "default"
	if len(e.readOverrides()) > 0 {
		note = "edited"
	}
	e.recordPlaybookVersion(note)
}

// Playbook returns the effective files and the version hash.
func (e *Engine) Playbook() ([]PlaybookFile, string, error) {
	defs := playbook.Defaults()
	over := e.readOverrides()
	eff := e.playbookFiles()
	out := make([]PlaybookFile, 0, len(eff))
	for _, n := range playbook.Sorted(eff) {
		_, isOver := over[n]
		out = append(out, PlaybookFile{Name: n, Content: eff[n], Overridden: isOver && over[n] != defs[n], Default: defs[n]})
	}
	return out, PlaybookHash(eff), nil
}

func (e *Engine) checkPlaybookName(name string) error {
	if filepath.Base(name) != name || !strings.HasSuffix(name, ".md") {
		return core.ValidationError("That isn't a playbook file", map[string]string{"name": "Use a name like spec.md"})
	}
	if _, ok := playbook.Defaults()[name]; !ok {
		return core.ValidationError("That isn't a playbook file", map[string]string{"name": "Unknown file " + name})
	}
	return nil
}

// savePlaybook writes an override (or removes it when it equals the default).
func (e *Engine) savePlaybook(name, content, note string) (string, error) {
	if err := e.checkPlaybookName(name); err != nil {
		return "", err
	}
	if strings.TrimSpace(content) == "" {
		return "", core.ValidationError("A playbook file can't be empty", map[string]string{"content": "Write something, or reset the file"})
	}
	path := filepath.Join(e.o.Paths.PlaybookDir(), name)
	if content == playbook.Defaults()[name] {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("resetting %s: %w", name, err)
		}
	} else {
		if err := os.MkdirAll(e.o.Paths.PlaybookDir(), 0o755); err != nil {
			return "", fmt.Errorf("creating the playbook folder: %w", err)
		}
		if err := writeFileAtomic(path, []byte(content)); err != nil {
			return "", fmt.Errorf("saving %s: %w", name, err)
		}
	}
	return e.recordPlaybookVersion(note), nil
}

// SavePlaybookFile overrides one playbook file; the result is the new version.
func (e *Engine) SavePlaybookFile(name, content string) (string, error) {
	return e.savePlaybook(name, content, "edited "+name)
}

// ResetPlaybookFile removes an override.
func (e *Engine) ResetPlaybookFile(name string) (string, error) {
	if err := e.checkPlaybookName(name); err != nil {
		return "", err
	}
	if err := os.Remove(filepath.Join(e.o.Paths.PlaybookDir(), name)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("resetting %s: %w", name, err)
	}
	return e.recordPlaybookVersion("reset " + name), nil
}

// PlaybookVersions lists the recorded versions, oldest first.
func (e *Engine) PlaybookVersions() ([]PlaybookVersion, error) {
	pbMu.Lock()
	defer pbMu.Unlock()
	return e.readPlaybookVersions(), nil
}

func writeFileAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}
