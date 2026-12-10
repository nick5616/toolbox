package git

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core/foundry"
)

// ErrNothingToCommit is returned by Commit when none of the paths changed.
var ErrNothingToCommit = errors.New("nothing to commit in these files")

const maxArgBytes = 28000 // Windows' command line limit is 32 767 characters

func argBytes(paths []string) int {
	n := 0
	for _, p := range paths {
		n += len(p) + 3
	}
	return n
}

// Head implements foundry.Git. sha is "" in a repo without commits; branch
// is "" when HEAD is detached.
func (c *Client) Head(ctx context.Context, dir string) (string, string, error) {
	defer lockRepo(dir)()
	return c.head(ctx, dir)
}

func (c *Client) head(ctx context.Context, dir string) (sha, branch string, err error) {
	res, err := c.git(ctx, dir, "rev-parse", "--verify", "-q", "HEAD")
	switch {
	case err == nil && len(res.out) > 0:
		sha = strings.TrimSpace(res.out[0])
	case res.code == 1:
		// unborn branch
	default:
		return "", "", fmt.Errorf("reading HEAD in %s: %w", dir, err)
	}
	res, err = c.git(ctx, dir, "symbolic-ref", "--short", "-q", "HEAD")
	switch {
	case err == nil && len(res.out) > 0:
		branch = strings.TrimSpace(res.out[0])
	case res.code == 1:
		// detached
	default:
		return "", "", fmt.Errorf("reading the branch in %s: %w", dir, err)
	}
	return sha, branch, nil
}

// Busy implements foundry.Git.
func (c *Client) Busy(ctx context.Context, dir string) (string, error) {
	defer lockRepo(dir)()
	return c.busy(ctx, dir)
}

var busyMarkers = []struct{ file, name string }{
	{"MERGE_HEAD", "merge"},
	{"rebase-merge", "rebase"},
	{"rebase-apply", "rebase"},
	{"CHERRY_PICK_HEAD", "cherry-pick"},
	{"BISECT_LOG", "bisect"},
}

func (c *Client) busy(ctx context.Context, dir string) (string, error) {
	args := []string{"rev-parse"}
	for _, m := range busyMarkers {
		args = append(args, "--git-path", m.file)
	}
	lines, err := c.ok(ctx, dir, args...)
	if err != nil {
		return "", fmt.Errorf("checking %s for a merge in progress: %w", dir, err)
	}
	for i, m := range busyMarkers {
		if i >= len(lines) {
			break
		}
		p := filepath.FromSlash(strings.TrimSpace(lines[i]))
		if !filepath.IsAbs(p) {
			p = filepath.Join(dir, p)
		}
		if _, err := os.Lstat(p); err == nil {
			return m.name, nil
		}
	}
	return "", nil
}

// Status implements foundry.Git.
func (c *Client) Status(ctx context.Context, dir string) ([]string, error) {
	defer lockRepo(dir)()
	entries, _, err := c.status(ctx, dir, nil)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Path)
	}
	return out, nil
}

// statusEntry is one porcelain v1 line.
type statusEntry struct {
	X, Y byte
	Path string
	Orig string // rename/copy source
}

func (e statusEntry) untracked() bool { return e.X == '?' && e.Y == '?' }

// status runs `status --porcelain=v1 --untracked-files=all [-- paths]` and
// also returns the raw lines (for hashing).
func (c *Client) status(ctx context.Context, dir string, paths []string) ([]statusEntry, []string, error) {
	args := []string{"status", "--porcelain=v1", "--untracked-files=all"}
	if len(paths) > 0 {
		args = withPaths(args, paths)
	}
	lines, err := c.ok(ctx, dir, args...)
	if err != nil {
		return nil, nil, fmt.Errorf("git status in %s: %w", dir, err)
	}
	return parseStatus(lines), lines, nil
}

func parseStatus(lines []string) []statusEntry {
	out := make([]statusEntry, 0, len(lines))
	for _, l := range lines {
		if len(l) < 4 {
			continue
		}
		e := statusEntry{X: l[0], Y: l[1]}
		rest := l[3:]
		if e.X == 'R' || e.X == 'C' || e.Y == 'R' || e.Y == 'C' {
			if i := strings.Index(rest, " -> "); i >= 0 {
				e.Orig = unquote(rest[:i])
				rest = rest[i+4:]
			}
		}
		e.Path = unquote(rest)
		out = append(out, e)
	}
	return out
}

// unquote decodes git's C-style quoting ("a\tb", "\"q\"", octal escapes).
func unquote(s string) string {
	if len(s) < 2 || s[0] != '"' || s[len(s)-1] != '"' {
		return s
	}
	s = s[1 : len(s)-1]
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch != '\\' || i+1 >= len(s) {
			b.WriteByte(ch)
			continue
		}
		i++
		switch s[i] {
		case 'a':
			b.WriteByte(7)
		case 'b':
			b.WriteByte(8)
		case 'f':
			b.WriteByte(12)
		case 'n':
			b.WriteByte('\n')
		case 'r':
			b.WriteByte('\r')
		case 't':
			b.WriteByte('\t')
		case 'v':
			b.WriteByte(11)
		case '0', '1', '2', '3':
			if i+2 < len(s) {
				if n, err := strconv.ParseUint(s[i:i+3], 8, 8); err == nil {
					b.WriteByte(byte(n))
					i += 2
					continue
				}
			}
			b.WriteByte(s[i])
		default:
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

// Commit implements foundry.Git: stage and commit exactly paths.
func (c *Client) Commit(ctx context.Context, dir string, paths []string, message []string) (string, error) {
	defer lockRepo(dir)()
	rel, err := cleanRels(paths)
	if err != nil {
		return "", err
	}
	if len(rel) == 0 {
		return "", ErrNothingToCommit
	}
	// Only paths git sees as changed (new, modified, deleted); ignored files
	// and files that never existed would make `git add` fail.
	entries, _, err := c.status(ctx, dir, rel)
	if err != nil {
		return "", err
	}
	given := map[string]bool{}
	for _, p := range rel {
		given[p] = true
	}
	seen := map[string]bool{}
	var changed []string
	add := func(p string) {
		if !seen[p] {
			seen[p] = true
			changed = append(changed, p)
		}
	}
	for _, e := range entries {
		add(e.Path)
		if e.Orig != "" && given[e.Orig] {
			add(e.Orig)
		}
	}
	if len(changed) == 0 {
		return "", ErrNothingToCommit
	}
	if argBytes(changed) > maxArgBytes {
		return "", fmt.Errorf("too many files for one commit (%d)", len(changed))
	}
	if _, err := c.ok(ctx, dir, withPaths([]string{"add", "-A"}, changed)...); err != nil {
		return "", fmt.Errorf("staging files: %w", err)
	}
	args := []string{"commit"}
	n := 0
	for _, m := range message {
		if strings.TrimSpace(m) == "" {
			continue
		}
		args = append(args, "-m", m)
		n++
	}
	if n == 0 {
		return "", fmt.Errorf("a commit needs a message")
	}
	if _, err := c.ok(ctx, dir, withPaths(args, changed)...); err != nil {
		// Leave the index as we found it for the paths we staged.
		c.git(ctx, dir, withPaths([]string{"reset", "-q"}, changed)...) //nolint:errcheck
		return "", fmt.Errorf("committing: %w", err)
	}
	sha, _, err := c.head(ctx, dir)
	return sha, err
}

// Revert implements foundry.Git.
func (c *Client) Revert(ctx context.Context, dir string, shas []string, message string) (string, error) {
	defer lockRepo(dir)()
	if len(shas) == 0 {
		return "", fmt.Errorf("nothing to revert")
	}
	for _, s := range shas {
		if !isSHA(s) {
			return "", fmt.Errorf("%q is not a commit id", s)
		}
	}
	args := append([]string{"revert", "--no-edit", "--no-commit"}, shas...)
	res, err := c.git(ctx, dir, args...)
	if err != nil {
		var files []string
		if u, uerr := c.ok(ctx, dir, "diff", "--name-only", "--diff-filter=U"); uerr == nil {
			files = u
		}
		if _, aerr := c.git(ctx, dir, "revert", "--abort"); aerr != nil {
			// A failure before the sequencer started has nothing to abort.
			c.git(ctx, dir, "reset", "-q") //nolint:errcheck
		}
		if len(files) > 0 {
			return "", &foundry.ConflictError{Files: files}
		}
		return "", fmt.Errorf("reverting: %w", err)
	}
	_ = res
	if q, _ := c.git(ctx, dir, "diff", "--cached", "--quiet"); q.code == 0 {
		c.git(ctx, dir, "revert", "--abort") //nolint:errcheck
		return "", fmt.Errorf("those commits are already reverted")
	}
	if _, err := c.ok(ctx, dir, "commit", "-m", message); err != nil {
		c.git(ctx, dir, "revert", "--abort") //nolint:errcheck
		return "", fmt.Errorf("committing the revert: %w", err)
	}
	sha, _, err := c.head(ctx, dir)
	return sha, err
}

func isSHA(s string) bool {
	if len(s) < 7 || len(s) > 64 {
		return false
	}
	for _, r := range s {
		if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f' || r >= 'A' && r <= 'F') {
			return false
		}
	}
	return true
}

// Restore implements foundry.Git: tracked paths go back to HEAD, new files
// are deleted.
func (c *Client) Restore(ctx context.Context, dir string, paths []string) error {
	defer lockRepo(dir)()
	rel, err := cleanRels(paths)
	if err != nil {
		return err
	}
	if len(rel) == 0 {
		return nil
	}
	if argBytes(rel) > maxArgBytes {
		return fmt.Errorf("too many files to restore at once (%d)", len(rel))
	}
	inHead := map[string]bool{}
	if sha, _, herr := c.head(ctx, dir); herr == nil && sha != "" {
		lines, err := c.ok(ctx, dir, withPaths([]string{"ls-tree", "-r", "--name-only", "HEAD"}, rel)...)
		if err != nil {
			return fmt.Errorf("listing tracked files: %w", err)
		}
		for _, l := range lines {
			inHead[unquote(l)] = true
		}
	}
	var tracked, fresh []string
	for _, p := range rel {
		if inHead[p] {
			tracked = append(tracked, p)
		} else if hasPrefixIn(inHead, p) {
			// a folder: restore it as a whole
			tracked = append(tracked, p)
		} else {
			fresh = append(fresh, p)
		}
	}
	if len(tracked) > 0 {
		if _, err := c.ok(ctx, dir, withPaths([]string{"restore", "--source=HEAD", "--staged", "--worktree"}, tracked)...); err != nil {
			return fmt.Errorf("restoring files: %w", err)
		}
	}
	if len(fresh) > 0 {
		// Drop them from the index if staged, then delete the new files.
		c.git(ctx, dir, withPaths([]string{"rm", "-r", "-f", "-q", "--cached", "--ignore-unmatch"}, fresh)...) //nolint:errcheck
		for _, p := range fresh {
			full := filepath.Join(dir, filepath.FromSlash(p))
			if st, err := os.Lstat(full); err == nil && !st.IsDir() {
				if err := os.Remove(full); err != nil {
					return fmt.Errorf("deleting %s: %w", p, err)
				}
			}
		}
	}
	return nil
}

func hasPrefixIn(set map[string]bool, dir string) bool {
	pre := dir + "/"
	for k := range set {
		if strings.HasPrefix(k, pre) {
			return true
		}
	}
	return false
}

// Init implements foundry.Git: `git init`, nothing else.
func (c *Client) Init(ctx context.Context, dir string) error {
	defer lockRepo(dir)()
	_, err := c.ok(ctx, dir, "init", "-q")
	if err != nil {
		return fmt.Errorf("git init in %s: %w", dir, err)
	}
	return nil
}
