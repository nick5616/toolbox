package atlas

import (
	"context"
	"path/filepath"
	"sort"
	"strings"

	"toolbox/core"
)

// Related items (the "Find related" step and the Atlas side panel): files
// and notes connected to one file or note by links, lineage and projects,
// plus what Smart search finds alike.

// Searcher is the part of Smart search "related" uses (core.MediaIndex).
type Searcher interface {
	Query(ctx context.Context, q core.SearchQuery) (core.SearchPage, error)
}

// RelatedItem is one related file or note.
type RelatedItem struct {
	// Kind is "file" or "note".
	Kind string `json:"kind"`
	// Path is the absolute path to open.
	Path  string  `json:"path"`
	Name  string  `json:"name"`
	Score float64 `json:"score"` // 0..1, best first
	// Why says how it is related ("made from this", "linked from a note", "looks alike").
	Why []string `json:"why"`
}

// Edge weights for relatedness; made-by and uses say nothing about two files.
var edgeWeight = map[EdgeKind]float64{
	EdgeLineage: 1.0, EdgeLink: 0.9, EdgeEmbed: 0.9, EdgeProjectFile: 0.8,
	EdgeProjectNote: 0.8, EdgeTag: 0.5, EdgeRun: 0.3,
}

// hop2 discounts a second step.
const hop2 = 0.5

type cand struct {
	kind  string // file | note
	path  string
	name  string
	score float64
	why   []string
}

func (c *cand) add(score float64, why string) {
	c.score += score
	for _, w := range c.why {
		if w == why {
			return
		}
	}
	c.why = append(c.why, why)
}

func whyEdge(k EdgeKind, fromStart bool, startKind NodeKind) string {
	switch k {
	case EdgeLineage:
		if fromStart {
			return "made from this"
		}
		return "this was made from it"
	case EdgeLink:
		return "linked with this note"
	case EdgeEmbed:
		if startKind == NodeNote {
			return "embedded in this note"
		}
		return "embedded in a note with this"
	case EdgeProjectFile, EdgeProjectNote:
		return "in the same project"
	case EdgeTag:
		return "shares a tag"
	case EdgeRun:
		return "made by the same pipeline"
	}
	return "connected"
}

// Related finds up to limit files and notes related to path (a file or a
// note). similar adds Smart search's look-alikes and read-alikes.
func (b *Builder) Related(ctx context.Context, path string, limit int, similar Searcher) ([]RelatedItem, error) {
	limit = min(max(limit, 1), 50)
	id := b.NodeFor(path)
	m, err := b.build(ctx, aroundFiles, 0, 0)
	if err != nil {
		return nil, err
	}
	// Candidates by node ID. The model is shared (cached): never add to it here.
	cands := map[string]*cand{}
	getNode := func(n Node) *cand {
		key := nodeKey(n.Kind, n.Ref)
		c := cands[key]
		if c == nil {
			c = &cand{}
			switch n.Kind {
			case NodeNote:
				c.kind, c.path, c.name = "note", filepath.Join(b.NotesDir(), filepath.FromSlash(n.Ref)), n.Label
			case NodeFile:
				c.kind, c.path, c.name = "file", n.Ref, filepath.Base(n.Ref)
			}
			cands[key] = c
		}
		return c
	}
	start, found := m.lookupID(id)
	if found {
		startKind := m.nodes[start].Kind
		type nb struct {
			to   int
			kind EdgeKind
			out  bool
		}
		nbs := make([][]nb, len(m.nodes))
		for _, e := range m.edges {
			if edgeWeight[e.Kind] == 0 {
				continue
			}
			nbs[e.A] = append(nbs[e.A], nb{e.B, e.Kind, true})
			nbs[e.B] = append(nbs[e.B], nb{e.A, e.Kind, false})
		}
		for _, n1 := range nbs[start] {
			if m.nodes[n1.to].Kind == NodeTool {
				continue
			}
			w1 := edgeWeight[n1.kind]
			// lineage direction: the start is the input when the edge leaves it.
			getNode(m.nodes[n1.to]).add(w1, whyEdge(n1.kind, n1.out, startKind))
			for _, n2 := range nbs[n1.to] {
				if n2.to == start || m.nodes[n2.to].Kind == NodeTool {
					continue
				}
				getNode(m.nodes[n2.to]).add(w1*edgeWeight[n2.kind]*hop2, whyEdge(n2.kind, false, startKind))
			}
		}
	}

	// Smart search: look-alikes for files, read-alikes for notes.
	if similar != nil {
		q := core.SearchQuery{Similar: path, SimilarPos: -1, Limit: limit * 2}
		if found && m.nodes[start].Kind == NodeNote {
			q = core.SearchQuery{Text: m.nodes[start].Label, Limit: limit * 2}
		}
		if page, err := similar.Query(ctx, q); err == nil {
			for _, h := range page.Hits {
				if h.Source != core.SearchSourceLibrary || sameFile(h.Path, path) || b.excluded(h.Path) {
					continue
				}
				var n Node
				if rel, in := relInside(b.NotesDir(), h.Path); in && strings.EqualFold(filepath.Ext(rel), ".md") {
					ni, ok := m.find(NodeNote, filepath.ToSlash(rel))
					if !ok {
						continue
					}
					n = m.nodes[ni]
				} else {
					n = Node{Kind: NodeFile, Ref: h.Path, Label: filepath.Base(h.Path)}
				}
				why := "looks alike"
				if h.Strength != "" && (len(h.Via) > 0 && h.Via[0] != "concept") {
					why = "reads alike"
				}
				getNode(n).add(0.8*clamp01(h.Score), why)
			}
		}
	}

	items := make([]RelatedItem, 0, len(cands))
	for _, c := range cands {
		if c.kind == "" || sameFile(c.path, path) {
			continue
		}
		items = append(items, RelatedItem{Kind: c.kind, Path: c.path, Name: c.name, Score: min(c.score, 1), Why: c.why})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Score != items[j].Score {
			return items[i].Score > items[j].Score
		}
		return items[i].Path < items[j].Path
	})
	if len(items) > limit {
		items = items[:limit]
	}
	return items, nil
}

func clamp01(x float64) float64 { return min(max(x, 0), 1) }

func sameFile(a, b string) bool { return a != "" && b != "" && pathKey(a) == pathKey(b) }

// excluded is true for places Atlas never shows: nothing under the support dir.
func (b *Builder) excluded(path string) bool {
	if b.cfg.Support == "" {
		return false
	}
	_, in := relInside(b.cfg.Support, path)
	return in
}
