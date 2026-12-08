package glam

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"toolbox/core"
)

// Saved looks (SPEC §7.6): <support>/glam/looks.json, at most 200, newest
// first, unique names (case-insensitive). Look files (.glamlook) are a look's
// JSON plus {"app":"toolbox-glam"}.

// Looks limits.
const (
	MaxSavedLooks = 200
	lookFileApp   = "toolbox-glam"
	savedIDPrefix = "mine-"
)

type looksFile struct {
	V     int         `json:"v"`
	Looks []SavedLook `json:"looks"`
}

var (
	looksMu sync.Mutex
	idSeq   uint64
)

// newID makes a "mine-<base36>" id that no one in taken uses. Callers hold looksMu.
func newID(taken func(string) bool) string {
	for {
		idSeq++
		id := savedIDPrefix + strconv.FormatUint(uint64(time.Now().UnixNano())+idSeq, 36)
		if !taken(id) {
			return id
		}
	}
}

// loadLooks reads the store. Callers hold looksMu. A file that can't be read
// is renamed aside (looks.broken-<unix>.json) and the list starts empty.
func (m *Module) loadLooks() []SavedLook {
	if m.cfg.LooksFile == "" {
		return []SavedLook{}
	}
	raw, err := os.ReadFile(m.cfg.LooksFile)
	if err != nil {
		return []SavedLook{}
	}
	var f looksFile
	ok := json.Unmarshal(raw, &f) == nil && f.V == 1
	if ok {
		for _, l := range f.Looks {
			if l.ID == "" || l.Name == "" || CheckLook(l.LookJSON) != nil {
				ok = false
				break
			}
		}
	}
	if !ok {
		broken := filepath.Join(filepath.Dir(m.cfg.LooksFile), fmt.Sprintf("looks.broken-%d.json", time.Now().Unix()))
		_ = os.Rename(m.cfg.LooksFile, broken)
		return []SavedLook{}
	}
	if f.Looks == nil {
		f.Looks = []SavedLook{}
	}
	return f.Looks
}

func (m *Module) storeLooks(l []SavedLook) error {
	if m.cfg.LooksFile == "" {
		return core.Errorf(core.CodeInternal, "The saved looks folder isn't available")
	}
	raw, err := json.MarshalIndent(looksFile{V: 1, Looks: l}, "", " ")
	if err != nil {
		return fmt.Errorf("encode looks: %w", err)
	}
	if err := writeAtomic(m.cfg.LooksFile, raw); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save your looks").WithCause(err)
	}
	return nil
}

// Looks returns the saved looks, newest first.
func (m *Module) Looks() ([]SavedLook, error) {
	looksMu.Lock()
	defer looksMu.Unlock()
	return m.loadLooks(), nil
}

func nameKey(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func checkName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if n := len([]rune(name)); n < 1 || n > 40 {
		return "", core.ValidationError("A look's name has 1 to 40 characters", map[string]string{"name": "1 to 40 characters"})
	}
	return name, nil
}

// withFields rewrites a look's JSON with its id and name set.
func withFields(raw string, id, name string) (string, error) {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &obj); err != nil {
		return "", core.ValidationError("The look can't be read", nil)
	}
	if id != "" {
		b, _ := json.Marshal(id)
		obj["id"] = b
	}
	if name != "" {
		b, _ := json.Marshal(name)
		obj["name"] = b
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return "", fmt.Errorf("encode look: %w", err)
	}
	return string(out), nil
}

// SaveLook stores a look in Mine. A taken name (any case) is replaced and keeps
// its id; a new look gets a "mine-" id.
func (m *Module) SaveLook(in SavedLook) (SavedLook, error) {
	if err := CheckLook(in.LookJSON); err != nil {
		return SavedLook{}, err
	}
	name := in.Name
	if strings.TrimSpace(name) == "" {
		name = LookName(in.LookJSON)
	}
	name, err := checkName(name)
	if err != nil {
		return SavedLook{}, err
	}
	looksMu.Lock()
	defer looksMu.Unlock()
	all := m.loadLooks()
	id := ""
	rest := make([]SavedLook, 0, len(all)+1)
	for _, l := range all {
		switch {
		case nameKey(l.Name) == nameKey(name):
			id = l.ID // replaced
		case in.ID != "" && l.ID == in.ID:
			id = l.ID // the same look, renamed or edited
		default:
			rest = append(rest, l)
		}
	}
	if id == "" {
		if len(all) >= MaxSavedLooks {
			return SavedLook{}, core.ValidationError("Mine holds 200 looks. Delete one to save another", map[string]string{"looks": "200 at most"})
		}
		id = newID(func(s string) bool {
			for _, l := range all {
				if l.ID == s {
					return true
				}
			}
			return false
		})
	}
	js, err := withFields(in.LookJSON, id, name)
	if err != nil {
		return SavedLook{}, err
	}
	out := SavedLook{ID: id, Name: name, LookJSON: js, CreatedMs: time.Now().UnixMilli()}
	if err := m.storeLooks(append([]SavedLook{out}, rest...)); err != nil {
		return SavedLook{}, err
	}
	return out, nil
}

// RenameLook renames a saved look.
func (m *Module) RenameLook(id, name string) error {
	name, err := checkName(name)
	if err != nil {
		return err
	}
	looksMu.Lock()
	defer looksMu.Unlock()
	all := m.loadLooks()
	idx := -1
	for i, l := range all {
		if l.ID == id {
			idx = i
		} else if nameKey(l.Name) == nameKey(name) {
			return core.ValidationError("You already have a look with this name", map[string]string{"name": "taken"})
		}
	}
	if idx < 0 {
		return core.Errorf(core.CodeNotFound, "This look doesn't exist any more")
	}
	js, err := withFields(all[idx].LookJSON, "", name)
	if err != nil {
		return err
	}
	all[idx].Name, all[idx].LookJSON = name, js
	return m.storeLooks(all)
}

// DeleteLook removes a saved look (a missing one is not an error).
func (m *Module) DeleteLook(id string) error {
	looksMu.Lock()
	defer looksMu.Unlock()
	all := m.loadLooks()
	out := all[:0:0]
	for _, l := range all {
		if l.ID != id {
			out = append(out, l)
		}
	}
	if len(out) == len(all) {
		return nil
	}
	return m.storeLooks(out)
}

var errNotALook = func() *core.AppError {
	return core.ValidationError("This isn't a Glam look (or it's from a newer version)", nil)
}

// parseLookFile reads one .glamlook (or a bare look) into a look's JSON.
func parseLookFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", core.Errorf(core.CodeNotFound, "Couldn't open this file").WithHint(filepath.Base(path)).WithCause(err)
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, MaxLookBytes+1))
	if err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't read this file").WithHint(filepath.Base(path)).WithCause(err)
	}
	if len(raw) > MaxLookBytes {
		return "", core.ValidationError("This look file is too big (64 KiB at most)", nil).WithHint(filepath.Base(path))
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) != nil {
		return "", errNotALook().WithHint(filepath.Base(path))
	}
	if app, ok := obj["app"]; ok {
		var s string
		if json.Unmarshal(app, &s) != nil || s != lookFileApp {
			return "", errNotALook().WithHint(filepath.Base(path))
		}
		delete(obj, "app")
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return "", errNotALook().WithHint(filepath.Base(path))
	}
	if err := CheckLook(string(out)); err != nil {
		if ae := core.AsAppError(err); ae != nil && ae.Code == core.CodeValidation {
			return "", errNotALook().WithHint(filepath.Base(path))
		}
		return "", err
	}
	return string(out), nil
}

// ImportLooks reads .glamlook files into Mine. Every file is checked before
// anything is stored. A look whose id is already taken gets a new one; a taken
// name gets " (2)".
func (m *Module) ImportLooks(paths []string) ([]SavedLook, error) {
	if len(paths) == 0 {
		return []SavedLook{}, nil
	}
	jsons := make([]string, 0, len(paths))
	for _, p := range paths {
		js, err := parseLookFile(p)
		if err != nil {
			return nil, err
		}
		jsons = append(jsons, js)
	}
	looksMu.Lock()
	defer looksMu.Unlock()
	all := m.loadLooks()
	if len(all)+len(jsons) > MaxSavedLooks {
		return nil, core.ValidationError("Mine holds 200 looks. Delete some to import more", map[string]string{"looks": "200 at most"})
	}
	taken := func(id string) bool {
		for _, l := range all {
			var h lookHead
			if l.ID == id || (json.Unmarshal([]byte(l.LookJSON), &h) == nil && h.ID == id) {
				return true
			}
		}
		return false
	}
	nameTaken := func(n string) bool {
		for _, l := range all {
			if nameKey(l.Name) == nameKey(n) {
				return true
			}
		}
		return false
	}
	out := make([]SavedLook, 0, len(jsons))
	for _, js := range jsons {
		var h lookHead
		_ = json.Unmarshal([]byte(js), &h)
		id := newID(taken) // every import gets a fresh Mine id; the look's own id is kept when it's free
		lookID := h.ID
		if lookID == "" || taken(lookID) {
			lookID = id
		}
		name := strings.TrimSpace(h.Name)
		for i := 2; nameTaken(name); i++ {
			suffix := fmt.Sprintf(" (%d)", i)
			base := []rune(strings.TrimSpace(h.Name))
			if len(base)+len(suffix) > 40 {
				base = base[:40-len(suffix)]
			}
			name = string(base) + suffix
		}
		fixed, err := withFields(js, lookID, name)
		if err != nil {
			return nil, err
		}
		l := SavedLook{ID: id, Name: name, LookJSON: fixed, CreatedMs: time.Now().UnixMilli()}
		all = append([]SavedLook{l}, all...)
		out = append(out, l)
	}
	if err := m.storeLooks(all); err != nil {
		return nil, err
	}
	return out, nil
}

// writeLookFile writes a look as a .glamlook file.
func writeLookFile(path, lookJSON string) error {
	if err := CheckLook(lookJSON); err != nil {
		return err
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal([]byte(lookJSON), &obj); err != nil {
		return core.ValidationError("The look can't be read", nil)
	}
	obj["app"], _ = json.Marshal(lookFileApp)
	raw, err := json.MarshalIndent(obj, "", " ")
	if err != nil {
		return fmt.Errorf("encode look file: %w", err)
	}
	if len(raw) > MaxLookBytes {
		return core.ValidationError("The look is too big", nil)
	}
	if err := writeAtomic(path, raw); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the look file").WithHint(filepath.Base(path)).WithCause(err)
	}
	return nil
}

// ExportLook writes a saved look as a .glamlook file at path.
func (m *Module) ExportLook(id, path string) error {
	looksMu.Lock()
	all := m.loadLooks()
	looksMu.Unlock()
	for _, l := range all {
		if l.ID == id {
			return writeLookFile(path, l.LookJSON)
		}
	}
	return core.Errorf(core.CodeNotFound, "This look doesn't exist any more")
}

// ExportLookJSON writes any look as a .glamlook file at path.
func (m *Module) ExportLookJSON(lookJSON, path string) error {
	return writeLookFile(path, lookJSON)
}
