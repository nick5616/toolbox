package atlas

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

// The graph (Phase 28 Part B §B2.6): nodes are notes, Workbench projects,
// Library files, tools, pipelines and tags; edges are note links, embeds,
// project files, lineage, "made by tool" and pipeline runs. Go assembles it
// from the database; the renderer in frontend/src/atlas/ lays it out.

// NodeKind is what a node is.
type NodeKind string

// Node kinds.
const (
	NodeNote     NodeKind = "note"
	NodeProject  NodeKind = "project"
	NodeFile     NodeKind = "file"
	NodeTool     NodeKind = "tool"
	NodePipeline NodeKind = "pipeline"
	NodeTag      NodeKind = "tag"
)

// EdgeKind is what an edge means. Edges are directed (A → B) but the
// renderer treats them as undirected.
type EdgeKind string

// Edge kinds.
const (
	EdgeLink        EdgeKind = "link"         // note → note
	EdgeEmbed       EdgeKind = "embed"        // note → file
	EdgeProjectFile EdgeKind = "project-file" // project → file
	EdgeProjectNote EdgeKind = "project-note" // project → its note
	EdgeLineage     EdgeKind = "lineage"      // input file → file made from it
	EdgeMadeBy      EdgeKind = "made-by"      // tool → file it made
	EdgeRun         EdgeKind = "run"          // pipeline → file its runs made
	EdgeTag         EdgeKind = "tag"          // note → tag
	EdgeUses        EdgeKind = "uses"         // pipeline → tool
)

// Node is one point of the constellation.
type Node struct {
	Kind NodeKind `json:"kind"`
	// Ref names the thing: a note's path inside <library>/Notes (forward
	// slashes), a project or pipeline ID, a file's absolute path, a module
	// ID, a tag.
	Ref   string `json:"ref"`
	Label string `json:"label"`
	// Path is the absolute path of a note or a file ("" for the others).
	Path string `json:"path"`
	// At is when it last changed or was made (Unix ms; 0 = unknown). The
	// renderer maps recency to brightness.
	At int64 `json:"at"`
	// Running is true while a job or run involves it (ember).
	Running bool `json:"running"`
	// Deg is its number of edges in this graph.
	Deg int `json:"deg"`
}

// Edge joins two nodes by index into Graph.Nodes.
type Edge struct {
	A    int      `json:"a"`
	B    int      `json:"b"`
	Kind EdgeKind `json:"kind"`
}

// Graph is what the Atlas views show.
type Graph struct {
	Nodes []Node `json:"nodes"`
	Edges []Edge `json:"edges"`
	// Total is how many nodes the whole constellation has; Truncated is true
	// when the most recent Limit of them were returned.
	Total     int  `json:"total"`
	Truncated bool `json:"truncated"`
	// Center is the index of the node an Around view is about; -1 otherwise.
	Center int `json:"center"`
}

// NodeID is the stable string form of a node ("file:C:\x.png").
func NodeID(kind NodeKind, ref string) string { return string(kind) + ":" + ref }

// ID is n's NodeID.
func (n Node) ID() string { return NodeID(n.Kind, n.Ref) }

// Limits.
const (
	// DefaultLimit and MaxLimit bound All (the renderer's budget is 20 000).
	DefaultLimit = 20000
	MaxLimit     = 50000
	// aroundFiles is how many Library files Around/Related consider.
	aroundFiles = 100000
	// MaxHops bounds Around.
	MaxHops = 4
	// aroundNodes caps an Around view.
	aroundNodes = 2000
	// Timeline spans a week.
	weekMs = int64(7 * 24 * time.Hour / time.Millisecond)

	maxProjectRefs = 4000
	cacheTTL       = 3 * time.Second
)

// Source is what the graph needs from the database (*store.DB).
type Source interface {
	AtlasOutputs(ctx context.Context, limit int, since, until int64) ([]store.AtlasOutput, error)
	AtlasLineage(ctx context.Context, limit int) ([]store.AtlasLink, error)
	AtlasModuleStats(ctx context.Context) ([]store.AtlasModuleStat, error)
	AtlasRunOutputs(ctx context.Context, limit int) ([]store.AtlasRunOutput, error)
	AtlasNotes(ctx context.Context) ([]store.AtlasNote, error)
	AtlasNoteLinks(ctx context.Context) ([]store.AtlasNoteLink, error)
	AtlasNoteTags(ctx context.Context) ([]store.AtlasNoteTag, error)
	AtlasRunning(ctx context.Context) (store.AtlasRunning, error)
	ListProjects(ctx context.Context, kind core.ProjectKind) ([]core.StoredProject, error)
	ListPipelines(ctx context.Context) ([]core.Pipeline, error)
}

// model is a whole constellation before it is cut down.
type model struct {
	nodes []Node
	edges []Edge
	idx   map[string]int // key → node index
	seen  map[edgeKey]bool
	// notesDir is <library>/Notes.
	notesDir string
	library  string
	// byName maps a file's lower-case base name to a node (embed fallback).
	byName map[string]int
}

func newModel(library string) *model {
	return &model{
		idx: map[string]int{}, seen: map[edgeKey]bool{}, byName: map[string]int{},
		library: library, notesDir: filepath.Join(library, "Notes"),
	}
}

// pathKey folds a path for comparison (Windows and macOS are case-insensitive).
func pathKey(p string) string {
	p = filepath.Clean(p)
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		p = strings.ToLower(p)
	}
	return p
}

func nodeKey(kind NodeKind, ref string) string {
	if kind == NodeFile {
		return string(kind) + ":" + pathKey(ref)
	}
	return string(kind) + ":" + ref
}

// add returns the node's index, creating it. A later At wins.
func (m *model) add(kind NodeKind, ref, label string, at int64) int {
	k := nodeKey(kind, ref)
	if i, ok := m.idx[k]; ok {
		if at > m.nodes[i].At {
			m.nodes[i].At = at
		}
		return i
	}
	i := len(m.nodes)
	n := Node{Kind: kind, Ref: ref, Label: label, At: at}
	switch kind {
	case NodeFile:
		n.Path = ref
	case NodeNote:
		n.Path = filepath.Join(m.notesDir, filepath.FromSlash(ref))
	}
	m.nodes = append(m.nodes, n)
	m.idx[k] = i
	if kind == NodeFile {
		m.byName[strings.ToLower(filepath.Base(ref))] = i
	}
	return i
}

func (m *model) find(kind NodeKind, ref string) (int, bool) {
	i, ok := m.idx[nodeKey(kind, ref)]
	return i, ok
}

func (m *model) link(a, b int, kind EdgeKind) {
	if a == b || a < 0 || b < 0 {
		return
	}
	key := edgeKey{a, b, kind}
	if m.seen[key] {
		return
	}
	m.seen[key] = true
	m.edges = append(m.edges, Edge{A: a, B: b, Kind: kind})
}

type edgeKey struct {
	a, b int
	kind EdgeKind
}

// Config wires the graph builder.
type Config struct {
	Source Source
	// Tools lists the modules (non-hidden ones become tool nodes).
	Tools func() []core.Descriptor
	// Library is the library folder right now.
	Library func() string
	// Support is the support dir: nothing under it is ever shown or searched.
	Support string
	// Now is the clock (tests).
	Now func() time.Time
}

// Builder assembles graphs and answers "what is related to this?".
type Builder struct {
	cfg Config

	mu    sync.Mutex
	cache *cached
}

type cached struct {
	at    time.Time
	files int
	since int64
	until int64
	m     *model
}

// NewBuilder makes a builder.
func NewBuilder(cfg Config) *Builder {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Library == nil {
		cfg.Library = func() string { return "" }
	}
	if cfg.Tools == nil {
		cfg.Tools = func() []core.Descriptor { return nil }
	}
	return &Builder{cfg: cfg}
}

// NotesDir is <library>/Notes.
func (b *Builder) NotesDir() string { return filepath.Join(b.cfg.Library(), "Notes") }

// NodeFor maps a path to the node it would be: a note inside Notes, else a file.
func (b *Builder) NodeFor(path string) string {
	if path == "" {
		return ""
	}
	abs := path
	if a, err := filepath.Abs(path); err == nil {
		abs = a
	}
	if rel, ok := relInside(b.NotesDir(), abs); ok && strings.EqualFold(filepath.Ext(rel), ".md") {
		return NodeID(NodeNote, filepath.ToSlash(rel))
	}
	return NodeID(NodeFile, abs)
}

// relInside returns path relative to dir when it is inside it.
func relInside(dir, path string) (string, bool) {
	if dir == "" {
		return "", false
	}
	rel, err := filepath.Rel(dir, path)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", false
	}
	return rel, true
}

// build assembles the constellation. files caps Library files; since/until
// (Unix ms, 0 = unbounded) bound which files are read (Timeline).
func (b *Builder) build(ctx context.Context, files int, since, until int64) (*model, error) {
	b.mu.Lock()
	if c := b.cache; c != nil && c.files == files && c.since == since && c.until == until && b.cfg.Now().Sub(c.at) < cacheTTL {
		m := c.m
		b.mu.Unlock()
		return m, nil
	}
	b.mu.Unlock()

	src := b.cfg.Source
	m := newModel(b.cfg.Library())
	win := since > 0 || until > 0

	// Tools.
	stats, err := src.AtlasModuleStats(ctx)
	if err != nil {
		return nil, err
	}
	last := map[string]int64{}
	for _, s := range stats {
		last[s.ModuleID] = s.Last
	}
	for _, d := range b.cfg.Tools() {
		if d.Hidden || d.Status != core.StatusReady {
			continue
		}
		m.add(NodeTool, d.ID, d.Name, last[d.ID])
	}

	// Notes and tags.
	notes, err := src.AtlasNotes(ctx)
	if err != nil {
		return nil, err
	}
	byTitle, byRel, byBase := map[string]int{}, map[string]int{}, map[string]int{}
	for _, n := range notes {
		i := m.add(NodeNote, n.Path, n.Title, n.MTime)
		byTitle[strings.ToLower(n.Title)] = i
		rel := strings.ToLower(strings.TrimSuffix(n.Path, filepath.Ext(n.Path)))
		byRel[rel] = i
		base := rel
		if k := strings.LastIndexByte(rel, '/'); k >= 0 {
			base = rel[k+1:]
		}
		if _, dup := byBase[base]; !dup {
			byBase[base] = i
		}
	}
	tags, err := src.AtlasNoteTags(ctx)
	if err != nil {
		return nil, err
	}
	for _, t := range tags {
		ni, ok := m.find(NodeNote, t.Note)
		if !ok {
			continue
		}
		ti := m.add(NodeTag, t.Tag, "#"+t.Tag, m.nodes[ni].At)
		m.link(ni, ti, EdgeTag)
	}

	// Pipelines (+ which tools they use).
	pls, err := src.ListPipelines(ctx)
	if err != nil {
		return nil, err
	}
	for _, p := range pls {
		pi := m.add(NodePipeline, p.ID, p.Name, p.UpdatedAt)
		for _, st := range p.Steps {
			if ti, ok := m.find(NodeTool, st.Type); ok {
				m.link(pi, ti, EdgeUses)
			}
		}
	}

	// Library files, made-by, lineage, runs.
	outs, err := src.AtlasOutputs(ctx, files, since, until)
	if err != nil {
		return nil, err
	}
	for _, o := range outs {
		fi := m.add(NodeFile, o.Path, o.Name, o.CreatedAt)
		if ti, ok := m.find(NodeTool, o.ModuleID); ok {
			m.link(ti, fi, EdgeMadeBy)
		}
	}
	if !win {
		links, err := src.AtlasLineage(ctx, files)
		if err != nil {
			return nil, err
		}
		for _, l := range links {
			out, ok := m.find(NodeFile, l.Output)
			if !ok {
				continue
			}
			in := m.add(NodeFile, l.Input, filepath.Base(l.Input), 0)
			m.link(in, out, EdgeLineage)
		}
		runs, err := src.AtlasRunOutputs(ctx, files)
		if err != nil {
			return nil, err
		}
		for _, r := range runs {
			pi, ok := m.find(NodePipeline, r.PipelineID)
			fi, ok2 := m.find(NodeFile, r.Path)
			if ok && ok2 {
				m.link(pi, fi, EdgeRun)
			}
		}
	}

	// Note links and embeds.
	nlinks, err := src.AtlasNoteLinks(ctx)
	if err != nil {
		return nil, err
	}
	for _, l := range nlinks {
		si, ok := m.find(NodeNote, l.Src)
		if !ok {
			continue
		}
		switch l.Kind {
		case "link":
			t := strings.ToLower(strings.TrimSuffix(filepath.ToSlash(strings.TrimSpace(l.Target)), ".md"))
			ti, ok := byRel[t]
			if !ok {
				ti, ok = byTitle[t]
			}
			if !ok {
				ti, ok = byBase[t]
			}
			if ok {
				m.link(si, ti, EdgeLink)
			}
		case "embed":
			if fi, ok := m.embedTarget(l.Target, win); ok {
				m.link(si, fi, EdgeEmbed)
			}
		}
	}

	// Workbench projects.
	projects, err := src.ListProjects(ctx, core.ProjectWorkbench)
	if err != nil {
		return nil, err
	}
	for _, p := range projects {
		pi := m.add(NodeProject, p.ID, p.Name, p.UpdatedAt)
		for _, path := range projectFiles(p.Data) {
			if fi, ok := m.find(NodeFile, path); ok {
				m.link(pi, fi, EdgeProjectFile)
			} else if _, in := relInside(m.library, path); in && !win {
				m.link(pi, m.add(NodeFile, path, filepath.Base(path), 0), EdgeProjectFile)
			}
		}
		want := strings.ToLower("Projects/" + p.Name)
		if ni, ok := byRel[want]; ok {
			m.link(pi, ni, EdgeProjectNote)
		}
	}

	// Running work.
	run, err := src.AtlasRunning(ctx)
	if err != nil {
		return nil, err
	}
	for _, id := range run.Modules {
		if i, ok := m.find(NodeTool, id); ok {
			m.nodes[i].Running = true
		}
	}
	for _, p := range run.Inputs {
		if i, ok := m.find(NodeFile, p); ok {
			m.nodes[i].Running = true
		}
	}
	for _, id := range run.Pipelines {
		if i, ok := m.find(NodePipeline, id); ok {
			m.nodes[i].Running = true
		}
	}

	b.mu.Lock()
	b.cache = &cached{at: b.cfg.Now(), files: files, since: since, until: until, m: m}
	b.mu.Unlock()
	return m, nil
}

// embedTarget resolves an embed's target to a file node (creating it when the
// file exists in the library but isn't an output).
func (m *model) embedTarget(target string, win bool) (int, bool) {
	target = strings.TrimSpace(target)
	if target == "" {
		return 0, false
	}
	cands := []string{}
	if filepath.IsAbs(target) {
		cands = append(cands, target)
	} else {
		cands = append(cands, filepath.Join(m.library, filepath.FromSlash(target)), filepath.Join(m.notesDir, filepath.FromSlash(target)))
	}
	for _, c := range cands {
		if i, ok := m.find(NodeFile, c); ok {
			return i, true
		}
	}
	if i, ok := m.byName[strings.ToLower(filepath.Base(filepath.FromSlash(target)))]; ok {
		return i, true
	}
	if win {
		return 0, false
	}
	for _, c := range cands {
		if _, in := relInside(m.library, c); !in {
			continue
		}
		if st, err := os.Stat(c); err == nil && st.Mode().IsRegular() {
			return m.add(NodeFile, c, filepath.Base(c), st.ModTime().UnixMilli()), true
		}
	}
	return 0, false
}

// projectFiles finds the absolute file paths a Workbench document refers to
// (its Files list, progress pictures, …): every string value that is an
// absolute path. The document's shape belongs to modules/workbench; reading
// it this way keeps Atlas independent of it.
func projectFiles(data string) []string {
	var v any
	if json.Unmarshal([]byte(data), &v) != nil {
		return nil
	}
	var out []string
	seen := map[string]bool{}
	var walk func(any)
	walk = func(x any) {
		if len(out) >= maxProjectRefs {
			return
		}
		switch t := x.(type) {
		case string:
			if len(t) > 3 && len(t) < 1024 && filepath.IsAbs(t) && !seen[t] {
				seen[t] = true
				out = append(out, t)
			}
		case []any:
			for _, e := range t {
				walk(e)
			}
		case map[string]any:
			keys := make([]string, 0, len(t))
			for k := range t {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				walk(t[k])
			}
		}
	}
	walk(v)
	return out
}

// finish turns the nodes picked by keep (in order) into a Graph.
func (m *model) finish(keep []int, center int, total int) Graph {
	remap := make(map[int]int, len(keep))
	g := Graph{Nodes: make([]Node, 0, len(keep)), Edges: []Edge{}, Total: total, Center: -1}
	for _, old := range keep {
		remap[old] = len(g.Nodes)
		g.Nodes = append(g.Nodes, m.nodes[old])
	}
	for _, e := range m.edges {
		a, ok1 := remap[e.A]
		bb, ok2 := remap[e.B]
		if ok1 && ok2 {
			g.Edges = append(g.Edges, Edge{A: a, B: bb, Kind: e.Kind})
			g.Nodes[a].Deg++
			g.Nodes[bb].Deg++
		}
	}
	if c, ok := remap[center]; ok && center >= 0 {
		g.Center = c
	}
	return g
}

// All returns the most recent `limit` nodes (default 20 000) with the edges
// among them.
func (b *Builder) All(ctx context.Context, limit int) (Graph, error) {
	if limit <= 0 {
		limit = DefaultLimit
	}
	limit = min(limit, MaxLimit)
	m, err := b.build(ctx, limit, 0, 0)
	if err != nil {
		return Graph{}, err
	}
	order := make([]int, len(m.nodes))
	for i := range order {
		order[i] = i
	}
	total := len(order)
	if total > limit {
		sort.SliceStable(order, func(i, j int) bool {
			ni, nj := m.nodes[order[i]], m.nodes[order[j]]
			if ni.At != nj.At {
				return ni.At > nj.At
			}
			return order[i] < order[j]
		})
		order = order[:limit]
		sort.Ints(order)
	}
	g := m.finish(order, -1, total)
	g.Truncated = total > limit
	return g, nil
}

// Around returns a node and everything within `hops` edges of it (1-4,
// default 2), nearest first, up to 2 000 nodes.
func (b *Builder) Around(ctx context.Context, id string, hops int) (Graph, error) {
	if hops <= 0 {
		hops = 2
	}
	hops = min(hops, MaxHops)
	m, err := b.build(ctx, aroundFiles, 0, 0)
	if err != nil {
		return Graph{}, err
	}
	start, ok := m.lookupID(id)
	if !ok {
		kind, ref, _ := strings.Cut(id, ":")
		if NodeKind(kind) != NodeFile || ref == "" {
			return Graph{Nodes: []Node{}, Edges: []Edge{}, Center: -1}, core.Errorf(core.CodeNotFound, "That isn't in the Atlas yet")
		}
		// A file nothing connects to: it is still the centre of its own view.
		g := Graph{Nodes: []Node{{Kind: NodeFile, Ref: ref, Label: filepath.Base(ref), Path: ref}}, Edges: []Edge{}, Total: 1, Center: 0}
		return g, nil
	}
	adj := m.adjacency()
	dist := map[int]int{start: 0}
	order := []int{start}
	for head := 0; head < len(order) && len(order) < aroundNodes; head++ {
		cur := order[head]
		if dist[cur] >= hops {
			continue
		}
		for _, n := range adj[cur] {
			if _, seen := dist[n]; seen {
				continue
			}
			dist[n] = dist[cur] + 1
			order = append(order, n)
			if len(order) >= aroundNodes {
				break
			}
		}
	}
	keep := append([]int(nil), order...)
	sort.Ints(keep)
	g := m.finish(keep, start, len(m.nodes))
	return g, nil
}

// Timeline returns the nodes touched during the week that starts at
// weekStart (Unix ms), with the edges among them.
func (b *Builder) Timeline(ctx context.Context, weekStart int64) (Graph, error) {
	if weekStart <= 0 {
		weekStart = startOfWeek(b.cfg.Now()).UnixMilli()
	}
	end := weekStart + weekMs
	m, err := b.build(ctx, MaxLimit, weekStart, end)
	if err != nil {
		return Graph{}, err
	}
	var keep []int
	for i, n := range m.nodes {
		if n.At >= weekStart && n.At < end {
			keep = append(keep, i)
		}
	}
	return m.finish(keep, -1, len(keep)), nil
}

// startOfWeek is Monday 00:00 local time of t's week.
func startOfWeek(t time.Time) time.Time {
	d := (int(t.Weekday()) + 6) % 7
	y, mo, day := t.AddDate(0, 0, -d).Date()
	return time.Date(y, mo, day, 0, 0, 0, 0, t.Location())
}

// Running lists the IDs of the nodes that are working right now.
func (b *Builder) Running(ctx context.Context) ([]string, error) {
	run, err := b.cfg.Source.AtlasRunning(ctx)
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, id := range run.Modules {
		out = append(out, NodeID(NodeTool, id))
	}
	for _, id := range run.Pipelines {
		out = append(out, NodeID(NodePipeline, id))
	}
	for _, p := range run.Inputs {
		out = append(out, NodeID(NodeFile, p))
	}
	return out, nil
}

func (m *model) lookupID(id string) (int, bool) {
	kind, ref, ok := strings.Cut(id, ":")
	if !ok {
		return 0, false
	}
	return m.find(NodeKind(kind), ref)
}

// adjacency is the undirected neighbour lists.
func (m *model) adjacency() [][]int {
	adj := make([][]int, len(m.nodes))
	for _, e := range m.edges {
		adj[e.A] = append(adj[e.A], e.B)
		adj[e.B] = append(adj[e.B], e.A)
	}
	return adj
}
