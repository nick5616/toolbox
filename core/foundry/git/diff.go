package git

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core/foundry"
)

// linePrefix is put in front of every line of diff output so that blank
// context lines (" ") survive core/proc's line splitter, which drops empty
// lines. It is removed again in splitPatch.
const linePrefix = "\x01"

// emptyTree is git's well-known empty tree, used when a repo has no commits.
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

var diffFlags = []string{"--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--line-prefix=" + linePrefix,
	"--src-prefix=a/", "--dst-prefix=b/"}

// Diff implements foundry.Git. Committed changes come first, one FileDiff per
// file with the patches of every sha (oldest first) joined; then uncommitted
// changes of paths (staged, unstaged and new files), each as its own entry.
// Patch text is for display: core/proc's line reader drops carriage returns
// and trailing blanks.
func (c *Client) Diff(ctx context.Context, dir string, shas []string, paths []string) ([]foundry.FileDiff, error) {
	defer lockRepo(dir)()
	var out []foundry.FileDiff
	idx := map[string]int{}
	for _, s := range shas {
		if !isSHA(s) {
			return nil, fmt.Errorf("%q is not a commit id", s)
		}
		args := append([]string{"show", "--format=", "--patch", "--first-parent", "-m"}, diffFlags...)
		args = append(args, s)
		lines, err := c.ok(ctx, dir, args...)
		if err != nil {
			return nil, fmt.Errorf("diff of %s: %w", s, err)
		}
		for _, fd := range splitPatch(lines) {
			fd.Committed = true
			if i, ok := idx[fd.Path]; ok {
				out[i].Patch = joinPatch(out[i].Patch, fd.Patch)
				out[i].Binary = out[i].Binary && fd.Binary
				if fd.Status == "deleted" {
					out[i].Status = "deleted"
				}
				continue
			}
			idx[fd.Path] = len(out)
			out = append(out, fd)
		}
	}
	if len(paths) == 0 {
		return out, nil
	}
	rel, err := cleanRels(paths)
	if err != nil {
		return nil, err
	}
	base := emptyTree
	if sha, _, herr := c.head(ctx, dir); herr == nil && sha != "" {
		base = "HEAD"
	}
	args := append([]string{"diff", base}, diffFlags...)
	lines, err := c.ok(ctx, dir, withPaths(args, rel)...)
	if err != nil {
		return nil, fmt.Errorf("diff of uncommitted files: %w", err)
	}
	have := map[string]bool{}
	for _, fd := range splitPatch(lines) {
		have[fd.Path] = true
		out = append(out, fd)
	}
	entries, _, err := c.status(ctx, dir, rel)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if !e.untracked() || have[e.Path] {
			continue
		}
		out = append(out, newFileDiff(dir, e.Path))
	}
	return out, nil
}

func joinPatch(a, b string) string {
	if a == "" {
		return b
	}
	if b == "" {
		return a
	}
	return a + "\n" + b
}

// newFileDiff builds the "added" diff of an untracked file.
func newFileDiff(dir, rel string) foundry.FileDiff {
	fd := foundry.FileDiff{Path: rel, Status: "added"}
	f, err := os.Open(filepath.Join(dir, filepath.FromSlash(rel)))
	if err != nil {
		return fd
	}
	defer f.Close()
	const max = 1 << 20
	buf := make([]byte, max+1)
	n, _ := f.Read(buf)
	buf = buf[:n]
	if bytes.IndexByte(buf[:min(n, 8000)], 0) >= 0 {
		fd.Binary = true
		return fd
	}
	truncated := n > max
	if truncated {
		buf = buf[:max]
	}
	text := strings.ReplaceAll(string(buf), "\r\n", "\n")
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	if text == "" {
		lines = nil
	}
	var b strings.Builder
	fmt.Fprintf(&b, "diff --git a/%s b/%s\nnew file mode 100644\n--- /dev/null\n+++ b/%s\n", rel, rel, rel)
	if len(lines) > 0 {
		fmt.Fprintf(&b, "@@ -0,0 +1,%d @@\n", len(lines))
		for _, l := range lines {
			b.WriteString("+" + l + "\n")
		}
	}
	if truncated {
		b.WriteString("\\ file truncated\n")
	}
	fd.Patch = strings.TrimSuffix(b.String(), "\n")
	return fd
}

// splitPatch cuts prefixed `diff --git` output into per-file diffs.
func splitPatch(lines []string) []foundry.FileDiff {
	var out []foundry.FileDiff
	var cur []string
	flush := func() {
		if len(cur) == 0 {
			return
		}
		out = append(out, parseFileChunk(cur))
		cur = nil
	}
	for _, l := range lines {
		l = strings.TrimLeft(l, linePrefix) // `show` can emit the prefix twice on its first line
		if strings.HasPrefix(l, "diff --git ") {
			flush()
		}
		if len(cur) == 0 && !strings.HasPrefix(l, "diff --git ") {
			continue
		}
		cur = append(cur, l)
	}
	flush()
	return out
}

func parseFileChunk(lines []string) foundry.FileDiff {
	fd := foundry.FileDiff{Status: "modified"}
	head := strings.TrimPrefix(lines[0], "diff --git ")
	// "a/<p> b/<p>": for the same path on both sides it is split in the middle.
	if n := len(head) - 5; n > 0 && n%2 == 0 {
		p := n / 2
		if strings.HasPrefix(head, "a/") && head[2+p:2+p+3] == " b/" && head[2:2+p] == head[2+p+3:] {
			fd.Path = unquote(head[2 : 2+p])
		}
	}
	for _, l := range lines[1:] {
		switch {
		case strings.HasPrefix(l, "@@"):
			goto done
		case strings.HasPrefix(l, "new file mode"):
			fd.Status = "added"
		case strings.HasPrefix(l, "deleted file mode"):
			fd.Status = "deleted"
		case strings.HasPrefix(l, "rename to "):
			fd.Status = "renamed"
			fd.Path = unquote(strings.TrimPrefix(l, "rename to "))
		case strings.HasPrefix(l, "Binary files ") || strings.HasPrefix(l, "GIT binary patch"):
			fd.Binary = true
		case strings.HasPrefix(l, "+++ b/") && fd.Path == "":
			fd.Path = unquote(strings.TrimPrefix(l, "+++ b/"))
		case strings.HasPrefix(l, "--- a/") && fd.Path == "" && fd.Status == "deleted":
			fd.Path = unquote(strings.TrimPrefix(l, "--- a/"))
		}
	}
done:
	if fd.Path == "" {
		// Last resort: the b/ side of the first line.
		if i := strings.LastIndex(head, " b/"); i >= 0 {
			fd.Path = unquote(head[i+3:])
		}
	}
	if !fd.Binary {
		fd.Patch = strings.Join(lines, "\n")
	}
	return fd
}

// Commits implements foundry.Git.
func (c *Client) Commits(ctx context.Context, dir string, shas []string) ([]foundry.CommitInfo, error) {
	defer lockRepo(dir)()
	out := make([]foundry.CommitInfo, 0, len(shas))
	for _, s := range shas {
		if !isSHA(s) {
			return nil, fmt.Errorf("%q is not a commit id", s)
		}
		lines, err := c.ok(ctx, dir, "show", "-s", "--format=%H%n%ct%n%s", s)
		if err != nil || len(lines) < 3 {
			if err == nil {
				err = fmt.Errorf("unexpected output")
			}
			return nil, fmt.Errorf("reading commit %s: %w", s, err)
		}
		secs, _ := strconv.ParseInt(strings.TrimSpace(lines[1]), 10, 64)
		files, err := c.ok(ctx, dir, "show", "--format=", "--name-only", "--first-parent", "-m", s)
		if err != nil {
			return nil, fmt.Errorf("reading files of %s: %w", s, err)
		}
		fl := make([]string, 0, len(files))
		for _, f := range files {
			fl = append(fl, unquote(f))
		}
		out = append(out, foundry.CommitInfo{SHA: strings.TrimSpace(lines[0]), Subject: lines[2], When: secs * 1000, Files: fl})
	}
	return out, nil
}
