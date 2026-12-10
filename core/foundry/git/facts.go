package git

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

// Facts are the git facts the scanner needs, read in a handful of calls.
type Facts struct {
	IsGit      bool
	Branch     string
	Head       string
	Dirty      int
	DirtyFiles []string // first 200
	StatusHash string   // hex sha256 of the porcelain status
	Busy       string
	Remotes    []string
	LastCommit int64    // unix ms
	Tracked    []string // tracked paths (index), at most MaxTracked
	TrackedAll int      // number of tracked files
}

// DirtyListMax is how many dirty paths Facts lists.
const DirtyListMax = 200

// Facts reads the facts of the repo whose root is dir. A folder that is not
// itself a repo root (not git at all, or just inside another repo) answers
// IsGit false. maxTracked caps Tracked (TrackedAll still counts everything).
func (c *Client) Facts(ctx context.Context, dir string, maxTracked int) (Facts, error) {
	defer lockRepo(dir)()
	var f Facts
	res, err := c.git(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil || len(res.out) == 0 {
		if res.code == 128 || res.code == 1 {
			return f, nil // not a repo (or git refuses to open it)
		}
		if err != nil {
			return f, fmt.Errorf("checking %s for git: %w", dir, err)
		}
		return f, nil
	}
	if !sameDir(strings.TrimSpace(res.out[0]), dir) {
		return f, nil
	}
	f.IsGit = true
	if f.Head, f.Branch, err = c.head(ctx, dir); err != nil {
		return f, err
	}
	entries, raw, err := c.status(ctx, dir, nil)
	if err != nil {
		return f, err
	}
	f.Dirty = len(entries)
	for i, e := range entries {
		if i >= DirtyListMax {
			break
		}
		f.DirtyFiles = append(f.DirtyFiles, e.Path)
	}
	sum := sha256.Sum256([]byte(strings.Join(raw, "\n")))
	f.StatusHash = hex.EncodeToString(sum[:])
	if f.Busy, err = c.busy(ctx, dir); err != nil {
		return f, err
	}
	if lines, err := c.ok(ctx, dir, "remote"); err == nil {
		for _, l := range lines {
			f.Remotes = append(f.Remotes, strings.TrimSpace(l))
		}
	}
	if f.Head != "" {
		if lines, err := c.ok(ctx, dir, "log", "-1", "--format=%ct"); err == nil && len(lines) > 0 {
			secs, _ := strconv.ParseInt(strings.TrimSpace(lines[0]), 10, 64)
			f.LastCommit = secs * 1000
		}
	}
	lines, err := c.ok(ctx, dir, "ls-files")
	if err != nil {
		return f, fmt.Errorf("listing tracked files: %w", err)
	}
	f.TrackedAll = len(lines)
	for i, l := range lines {
		if maxTracked > 0 && i >= maxTracked {
			break
		}
		f.Tracked = append(f.Tracked, unquote(l))
	}
	return f, nil
}

// TrackedFiles lists tracked paths (repo-relative, forward slashes).
func (c *Client) TrackedFiles(ctx context.Context, dir string) ([]string, error) {
	defer lockRepo(dir)()
	lines, err := c.ok(ctx, dir, "ls-files")
	if err != nil {
		return nil, fmt.Errorf("listing tracked files: %w", err)
	}
	for i := range lines {
		lines[i] = unquote(lines[i])
	}
	return lines, nil
}

// Churn counts how often each file changed in the last n commits.
func (c *Client) Churn(ctx context.Context, dir string, n int) (map[string]int, error) {
	defer lockRepo(dir)()
	out := map[string]int{}
	if sha, _, err := c.head(ctx, dir); err != nil || sha == "" {
		return out, nil
	}
	lines, err := c.ok(ctx, dir, "log", "-n", strconv.Itoa(n), "--name-only", "--pretty=format:")
	if err != nil {
		return out, fmt.Errorf("reading history: %w", err)
	}
	for _, l := range lines {
		out[unquote(l)]++
	}
	return out, nil
}

func sameDir(a, b string) bool {
	norm := func(p string) string {
		p = filepath.Clean(filepath.FromSlash(p))
		if abs, err := filepath.Abs(p); err == nil {
			p = abs
		}
		if r, err := filepath.EvalSymlinks(p); err == nil {
			p = r
		}
		if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
			p = strings.ToLower(p)
		}
		return p
	}
	if _, err := os.Stat(a); err != nil {
		return false
	}
	return norm(a) == norm(b)
}
