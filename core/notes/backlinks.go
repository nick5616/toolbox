package notes

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"toolbox/core/par"
)

// Backlink is a note that links to (or mentions) another.
type Backlink struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Snippet string `json:"snippet"` // the line that links or mentions, trimmed
}

// Backlinks lists the notes holding a [[link]] to rel, from the index (no
// file is read except to show each one's line, up to limit).
func (n *Notebook) Backlinks(rel string, limit int) ([]Backlink, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	ctx := context.Background()
	srcs, err := n.cfg.Store.BacklinkSources(ctx, LinkTargets(p))
	if err != nil {
		return nil, err
	}
	out := make([]Backlink, 0, len(srcs))
	for _, s := range srcs {
		if s == p {
			continue
		}
		row, ok, err := n.cfg.Store.Note(ctx, s)
		if err != nil || !ok {
			continue
		}
		out = append(out, Backlink{Path: s, Title: row.Title})
		if len(out) >= limit {
			break
		}
	}
	targets := map[string]bool{}
	for _, t := range LinkTargets(p) {
		targets[t] = true
	}
	_ = par.ForEach(ctx, len(out), 8, func(_ context.Context, i int) error {
		out[i].Snippet = n.snippetFor(out[i].Path, func(line string) bool { return lineLinks(line, targets) })
		return nil
	})
	return out, nil
}

func lineLinks(line string, targets map[string]bool) bool {
	hit := false
	RewriteLinks(line, func(t string) (string, bool) {
		if targets[NormTarget(t)] {
			hit = true
		}
		return "", false
	})
	return hit
}

// snippetFor returns the first line of a note where match is true.
func (n *Notebook) snippetFor(rel string, match func(line string) bool) string {
	text, _, err := readNote(n.absFast(rel))
	if err != nil {
		return ""
	}
	return snippetIn(text, match)
}

func snippetIn(text string, match func(string) bool) string {
	for _, l := range strings.Split(text, "\n") {
		if match(l) {
			l = strings.TrimSpace(l)
			if r := []rune(l); len(r) > 160 {
				l = string(r[:159]) + "…"
			}
			return l
		}
	}
	return ""
}

// Unlinked lists notes that mention rel's name or title in plain text without
// linking to it. It reads files, so it is separate from Backlinks.
func (n *Notebook) Unlinked(ctx context.Context, rel string, limit int) ([]Backlink, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 30
	}
	row, _, _ := n.cfg.Store.Note(ctx, p)
	names := []string{Stem(p)}
	if row.Title != "" && !strings.EqualFold(row.Title, names[0]) {
		names = append(names, row.Title)
	}
	keep := names[:0]
	for _, nm := range names {
		if len([]rune(nm)) >= 3 {
			keep = append(keep, nm)
		}
	}
	names = keep
	if len(names) == 0 {
		return []Backlink{}, nil
	}
	linked, err := n.cfg.Store.BacklinkSources(ctx, LinkTargets(p))
	if err != nil {
		return nil, err
	}
	skip := map[string]bool{p: true}
	for _, l := range linked {
		skip[l] = true
	}
	all, err := n.cfg.Store.Notes(ctx)
	if err != nil {
		return nil, err
	}
	var cands []Row
	for _, r := range all {
		if !skip[r.Path] {
			cands = append(cands, r)
		}
	}
	root := n.root()
	var mu sync.Mutex
	found := map[string]Backlink{}
	cctx, cancel := context.WithCancel(ctx)
	defer cancel()
	_ = par.ForEach(cctx, len(cands), 8, func(_ context.Context, i int) error {
		r := cands[i]
		b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(r.Path)))
		if err != nil || len(b) > MaxNoteBytes {
			return nil
		}
		text := string(b)
		for _, nm := range names {
			if !Mentions(text, nm) {
				continue
			}
			nmLower := strings.ToLower(nm)
			sn := snippetIn(text, func(l string) bool { return strings.Contains(strings.ToLower(l), nmLower) })
			mu.Lock()
			found[r.Path] = Backlink{Path: r.Path, Title: r.Title, Snippet: sn}
			if len(found) >= limit {
				cancel()
			}
			mu.Unlock()
			break
		}
		return nil
	})
	out := make([]Backlink, 0, len(found))
	for _, b := range found {
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Title) < strings.ToLower(out[j].Title) })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// LinksOf lists a note's outgoing links and embeds (from the index).
func (n *Notebook) LinksOf(rel string) ([]Link, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return nil, err
	}
	return n.cfg.Store.LinksFrom(context.Background(), p)
}
