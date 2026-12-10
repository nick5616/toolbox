// Package scan implements foundry.Scanner (SPEC §4.1): what a repo is, found
// without AI and without writing anything inside it.
package scan

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"toolbox/core/foundry"
	"toolbox/core/foundry/git"
)

// MaxTracked is the tracked-file count above which the map is cut to top
// folders (SPEC §15).
const MaxTracked = 50000

// maxDigestBytes is the largest doc file that gets a digest.
const maxDigestBytes = 4 << 20

type scanner struct {
	git *git.Client
	now func() time.Time
}

// New returns the scanner; it finds git on PATH when first used.
func New() foundry.Scanner { return &scanner{git: git.NewClient(""), now: time.Now} }

// NewWith returns a scanner that uses the given git client.
func NewWith(c *git.Client) foundry.Scanner { return &scanner{git: c, now: time.Now} }

// List returns the direct child folders of root, sorted by name (hidden
// folders, files and zips are skipped).
func (s *scanner) List(ctx context.Context, root string) ([]string, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	ents, err := os.ReadDir(abs)
	if err != nil {
		return nil, fmt.Errorf("reading the repos folder: %w", err)
	}
	out := []string{}
	for _, e := range ents {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		out = append(out, filepath.Join(abs, e.Name()))
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := strings.ToLower(filepath.Base(out[i])), strings.ToLower(filepath.Base(out[j]))
		if a != b {
			return a < b
		}
		return out[i] < out[j]
	})
	return out, nil
}

// Scan scans one repo. Never writes inside it.
func (s *scanner) Scan(ctx context.Context, path string) (foundry.Scan, error) {
	var sc foundry.Scan
	abs, err := filepath.Abs(path)
	if err != nil {
		return sc, err
	}
	if st, err := os.Stat(abs); err != nil || !st.IsDir() {
		return sc, fmt.Errorf("%s is not a folder", abs)
	}
	sc.ScannedAt = s.now().UnixMilli()

	facts, gerr := s.git.Facts(ctx, abs, MaxTracked+1)
	if gerr != nil && ctx.Err() != nil {
		return sc, ctx.Err()
	}
	var tracked []string
	if gerr == nil && facts.IsGit {
		sc.IsGit = true
		sc.Branch, sc.Head = facts.Branch, facts.Head
		sc.Dirty, sc.DirtyFiles = facts.Dirty, facts.DirtyFiles
		sc.Busy, sc.Remotes, sc.LastCommit = facts.Busy, facts.Remotes, facts.LastCommit
		sc.Files = facts.TrackedAll
		sc.Truncated = facts.TrackedAll > MaxTracked
		sc.Fingerprint = facts.Head + "+" + facts.StatusHash[:16]
		tracked = facts.Tracked
		if len(tracked) > MaxTracked {
			tracked = tracked[:MaxTracked]
		}
		sc.Bytes, sc.TopFolders = sizes(abs, tracked)
	}

	root, err := os.ReadDir(abs)
	if err != nil {
		return sc, fmt.Errorf("reading %s: %w", abs, err)
	}
	m := detect(abs, root, tracked)
	sc.Stack = m.stack
	sc.TestCmd, sc.BuildCmd, sc.LintCmd, sc.DevCmd = m.test, m.build, m.lint, m.dev
	sc.Docs = findDocs(abs, root)
	for _, p := range []*[]string{&sc.DirtyFiles, &sc.Remotes, &sc.TopFolders, &sc.TestCmd, &sc.BuildCmd, &sc.LintCmd, &sc.DevCmd} {
		if *p == nil {
			*p = []string{}
		}
	}
	if sc.Docs == nil {
		sc.Docs = []foundry.Doc{}
	}
	return sc, nil
}

// sizes adds up the bytes of tracked files and names the largest top-level
// folders (by bytes).
func sizes(dir string, tracked []string) (int64, []string) {
	var total int64
	byFolder := map[string]int64{}
	for _, p := range tracked {
		st, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(p)))
		if err != nil || !st.Mode().IsRegular() {
			continue
		}
		total += st.Size()
		if i := strings.IndexByte(p, '/'); i > 0 {
			byFolder[p[:i]] += st.Size()
		}
	}
	names := make([]string, 0, len(byFolder))
	for n := range byFolder {
		names = append(names, n)
	}
	sort.Slice(names, func(i, j int) bool {
		if byFolder[names[i]] != byFolder[names[j]] {
			return byFolder[names[i]] > byFolder[names[j]]
		}
		return names[i] < names[j]
	})
	if len(names) > 12 {
		names = names[:12]
	}
	return total, names
}

// findDocs lists CLAUDE.md, AGENTS.md, README*, SPEC.md and the docs/ index
// with their sizes and digests.
func findDocs(dir string, root []os.DirEntry) []foundry.Doc {
	var out []foundry.Doc
	add := func(rel string) {
		full := filepath.Join(dir, filepath.FromSlash(rel))
		st, err := os.Stat(full)
		if err != nil || !st.Mode().IsRegular() {
			return
		}
		d := foundry.Doc{Path: rel, Bytes: st.Size()}
		if st.Size() <= maxDigestBytes {
			if f, err := os.Open(full); err == nil {
				h := sha256.New()
				if _, err := io.Copy(h, f); err == nil {
					d.Digest = hex.EncodeToString(h.Sum(nil))
				}
				f.Close()
			}
		}
		out = append(out, d)
	}
	want := func(name string) bool {
		u := strings.ToUpper(name)
		return u == "CLAUDE.MD" || u == "AGENTS.MD" || u == "SPEC.MD" || strings.HasPrefix(u, "README")
	}
	var names []string
	var docsDir string
	for _, e := range root {
		switch {
		case e.IsDir() && strings.EqualFold(e.Name(), "docs"):
			docsDir = e.Name()
		case !e.IsDir() && want(e.Name()):
			names = append(names, e.Name())
		}
	}
	sort.Slice(names, func(i, j int) bool {
		return docRank(names[i]) < docRank(names[j]) || docRank(names[i]) == docRank(names[j]) && names[i] < names[j]
	})
	for _, n := range names {
		add(n)
	}
	if docsDir != "" {
		if ents, err := os.ReadDir(filepath.Join(dir, docsDir)); err == nil {
			for _, e := range ents {
				u := strings.ToUpper(e.Name())
				if !e.IsDir() && (u == "README.MD" || u == "INDEX.MD") {
					add(docsDir + "/" + e.Name())
				}
			}
		}
	}
	return out
}

func docRank(name string) int {
	switch strings.ToUpper(name) {
	case "CLAUDE.MD":
		return 0
	case "AGENTS.MD":
		return 1
	case "SPEC.MD":
		return 3
	}
	return 2
}
