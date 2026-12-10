// Package claimfs is the file-claim ledger shared by the engine and the
// PreToolUse hook process (SPEC §6.4). It holds no Foundry types, so the
// hook can use it without importing package foundry (which imports the hook
// entry); core/foundry/claims adapts it to foundry.Claims.
//
// Layout under <claims dir>/<project>/:
//
//	<sha1(path)>.json   {item, path, since}, created with O_EXCL
//	.quiet              exists while tests or a deploy run; holds the owner
//	denials.jsonl       one JSON line per hook denial (appended by the hook)
package claimfs

import (
	"bufio"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Claim is one claim file.
type Claim struct {
	Item  string `json:"item"`
	Path  string `json:"path"`
	Since int64  `json:"since"` // unix ms
}

// Denial is one hook denial.
type Denial struct {
	Item   string `json:"item"`
	Path   string `json:"path"`
	Holder string `json:"holder"`
	At     int64  `json:"at"`
}

const (
	quietName   = ".quiet"
	denialsName = "denials.jsonl"
	// QuietStale is how old a .quiet file may get before it is ignored (a
	// deploy is capped at 30 minutes): a crashed engine must not freeze edits.
	QuietStale = 45 * time.Minute
)

// Store is a claims directory (<support>/foundry/claims).
type Store struct{ Dir string }

// New returns a Store for dir.
func New(dir string) *Store { return &Store{Dir: dir} }

// SafeProject makes a project ID usable as a folder name.
func SafeProject(id string) string {
	var b strings.Builder
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
			b.WriteRune(r)
		default:
			b.WriteByte('_')
		}
	}
	s := strings.Trim(b.String(), ".")
	if s == "" {
		return "_"
	}
	return s
}

func (s *Store) projectDir(project string) string {
	return filepath.Join(s.Dir, SafeProject(project))
}

func foldCase() bool { return runtime.GOOS == "windows" || runtime.GOOS == "darwin" }

// NormalizeRel cleans a repo-relative path from a caller: forward slashes, no
// "./", no trailing slash. It fails for absolute paths and paths that leave
// the repo.
func NormalizeRel(p string) (string, error) {
	q := filepath.ToSlash(strings.TrimSpace(p))
	if q == "" {
		return "", errors.New("empty path")
	}
	if strings.HasPrefix(q, "/") || (len(q) > 1 && q[1] == ':') {
		return "", fmt.Errorf("path %q is not relative", p)
	}
	parts := strings.Split(q, "/")
	out := parts[:0]
	for _, seg := range parts {
		switch seg {
		case "", ".":
		case "..":
			if len(out) == 0 {
				return "", fmt.Errorf("path %q leaves the repo", p)
			}
			out = out[:len(out)-1]
		default:
			out = append(out, seg)
		}
	}
	if len(out) == 0 {
		return "", fmt.Errorf("path %q names the repo itself", p)
	}
	return strings.Join(out, "/"), nil
}

// Rel makes path (absolute, or relative to cwd) relative to projectDir with
// forward slashes. ok is false when it points outside projectDir. Symlinks in
// the existing part of the path are resolved so a link cannot lead out.
func Rel(projectDir, path, cwd string) (rel string, ok bool) {
	if !filepath.IsAbs(path) {
		base := cwd
		if base == "" {
			base = projectDir
		}
		path = filepath.Join(base, path)
	}
	root := resolve(filepath.Clean(projectDir))
	full := resolve(filepath.Clean(path))
	r, err := filepath.Rel(root, full)
	if err != nil {
		return "", false
	}
	r = filepath.ToSlash(r)
	if r == "." || r == ".." || strings.HasPrefix(r, "../") || filepath.IsAbs(r) {
		return "", false
	}
	return r, true
}

// resolve evaluates symlinks of the longest existing prefix of p.
func resolve(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	dir, file := filepath.Split(p)
	if dir == "" || dir == p {
		return p
	}
	d := filepath.Clean(dir)
	if d == p {
		return p
	}
	return filepath.Join(resolve(d), file)
}

func key(rel string) string {
	if foldCase() {
		rel = strings.ToLower(rel)
	}
	sum := sha1.Sum([]byte(rel))
	return hex.EncodeToString(sum[:])
}

func (s *Store) claimFile(project, rel string) string {
	return filepath.Join(s.projectDir(project), key(rel)+".json")
}

// TryClaim takes rel for item. It returns "" when item now holds it (new or
// already), else the item that holds it.
func (s *Store) TryClaim(project, item, rel string) (holder string, err error) {
	dir := s.projectDir(project)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("making the claims folder: %w", err)
	}
	name := s.claimFile(project, rel)
	data, _ := json.Marshal(Claim{Item: item, Path: rel, Since: time.Now().UnixMilli()})
	for attempt := 0; attempt < 3; attempt++ {
		f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err == nil {
			_, werr := f.Write(data)
			cerr := f.Close()
			if werr != nil || cerr != nil {
				os.Remove(name)
				return "", fmt.Errorf("writing a claim: %w", errors.Join(werr, cerr))
			}
			return "", nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return "", fmt.Errorf("creating a claim: %w", err)
		}
		c, ok := readClaim(name)
		if ok {
			if c.Item == item {
				return "", nil
			}
			return c.Item, nil
		}
		// Unreadable and not just being written: a crashed writer. Clear it.
		if st, serr := os.Stat(name); serr == nil && time.Since(st.ModTime()) > 5*time.Second {
			os.Remove(name)
		} else if errors.Is(serr, fs.ErrNotExist) {
			continue
		} else {
			time.Sleep(10 * time.Millisecond)
		}
	}
	return "", fmt.Errorf("claim file %s is unreadable", filepath.Base(name))
}

// readClaim reads a claim file, waiting briefly for a writer that created the
// file but has not written it yet.
func readClaim(name string) (Claim, bool) {
	for i := 0; i < 40; i++ {
		b, err := os.ReadFile(name)
		if errors.Is(err, fs.ErrNotExist) {
			return Claim{}, false
		}
		if err == nil {
			var c Claim
			if json.Unmarshal(b, &c) == nil && c.Item != "" {
				return c, true
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	return Claim{}, false
}

// Claim takes paths (repo-relative) for item where free and returns the ones
// held by others (path as given, normalised → holder).
func (s *Store) Claim(project, item string, paths []string) (map[string]string, error) {
	busy := map[string]string{}
	for _, p := range paths {
		rel, err := NormalizeRel(p)
		if err != nil {
			return nil, err
		}
		holder, err := s.TryClaim(project, item, rel)
		if err != nil {
			return nil, err
		}
		if holder != "" {
			busy[rel] = holder
		}
	}
	return busy, nil
}

// ReleaseItem deletes every claim of item in project.
func (s *Store) ReleaseItem(project, item string) error {
	return s.eachClaim(project, func(name string, c Claim) error {
		if c.Item == item {
			if err := os.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
		return nil
	})
}

// Holders lists every claim in project (path → item).
func (s *Store) Holders(project string) (map[string]string, error) {
	out := map[string]string{}
	err := s.eachClaim(project, func(_ string, c Claim) error {
		out[c.Path] = c.Item
		return nil
	})
	return out, err
}

func (s *Store) eachClaim(project string, fn func(name string, c Claim) error) error {
	dir := s.projectDir(project)
	ents, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("reading claims: %w", err)
	}
	for _, e := range ents {
		n := e.Name()
		if e.IsDir() || !strings.HasSuffix(n, ".json") {
			continue
		}
		name := filepath.Join(dir, n)
		b, err := os.ReadFile(name)
		if err != nil {
			continue
		}
		var c Claim
		if json.Unmarshal(b, &c) != nil || c.Item == "" {
			continue
		}
		if err := fn(name, c); err != nil {
			return err
		}
	}
	return nil
}

// SetQuiet marks the project quiet (edits hold) for owner.
func (s *Store) SetQuiet(project, owner string) error {
	dir := s.projectDir(project)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("making the claims folder: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, quietName), []byte(owner), 0o644); err != nil {
		return fmt.Errorf("setting quiet: %w", err)
	}
	return nil
}

// ClearQuiet lifts the quiet.
func (s *Store) ClearQuiet(project string) error {
	err := os.Remove(filepath.Join(s.projectDir(project), quietName))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("clearing quiet: %w", err)
	}
	return nil
}

// Quiet reports whether the project is quiet now (a stale .quiet doesn't count).
func (s *Store) Quiet(project string) bool {
	st, err := os.Stat(filepath.Join(s.projectDir(project), quietName))
	if err != nil {
		return false
	}
	return time.Since(st.ModTime()) < QuietStale
}

// AppendDenial records a hook denial.
func (s *Store) AppendDenial(project string, d Denial) error {
	dir := s.projectDir(project)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if d.At == 0 {
		d.At = time.Now().UnixMilli()
	}
	b, _ := json.Marshal(d)
	f, err := os.OpenFile(filepath.Join(dir, denialsName), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return err
	}
	_, werr := f.Write(append(b, '\n'))
	return errors.Join(werr, f.Close())
}

// Denials returns and clears the denials recorded since the last call. The
// log is renamed first, so a hook appending meanwhile starts a fresh file.
func (s *Store) Denials(project string) ([]Denial, error) {
	dir := s.projectDir(project)
	log := filepath.Join(dir, denialsName)
	taken := filepath.Join(dir, fmt.Sprintf("denials.reading.%d", time.Now().UnixNano()))
	if err := os.Rename(log, taken); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("reading denials: %w", err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "denials.reading.*"))
	out := []Denial{}
	for _, name := range files {
		f, err := os.Open(name)
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			var d Denial
			if json.Unmarshal(sc.Bytes(), &d) == nil && d.Path != "" {
				out = append(out, d)
			}
		}
		f.Close()
		os.Remove(name)
	}
	return out, nil
}
