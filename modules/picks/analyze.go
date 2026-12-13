package picks

import (
	"context"
	"slices"
	"strconv"
	"sync/atomic"

	"toolbox/core"
	"toolbox/core/par"
	"toolbox/core/projectdocs"
)

// embedBatch is the most paths one Embed call gets.
const embedBatch = 64

// result is what one analysis run measured, parallel to the snapshot items.
type result struct {
	paths    []string
	ok       []bool
	focus    []float64
	exposure []float64
	faces    [][]Rect
	w, h     []int
	g        grouping
	anyFaces bool
	quality  bool // Focus/Exposure/faces/size were measured (not a Regroup)
}

// analyze is the analysis job's work: measure every picture, group, and
// merge the numbers into the latest stored document.
func (m *Module) analyze(ctx context.Context, job *core.JobContext, o AnalyzeOptions) error {
	doc, err := projectdocs.Get[Doc](ctx, m.docs, o.ProjectID)
	if err != nil {
		return err
	}
	doc.Normalize()
	n := len(doc.Items)
	quality := !o.Regroup
	facesOn := quality && m.d.Faces != nil && m.d.FacesReady != nil && m.d.FacesReady()
	feats := make([]feature, n)
	var done atomic.Int64
	err = par.ForEach(ctx, n, par.CPUHalf(), func(ctx context.Context, i int) error {
		f, err := measure(ctx, m.d, doc.Items[i].Path, quality, facesOn)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			job.Logf("Couldn't read %s: %v", doc.Items[i].Camera, err)
		} else {
			feats[i] = f
		}
		job.Progress(0.85*float64(done.Add(1))/float64(n), "Looking at the pictures")
		return nil
	})
	if err != nil {
		return err
	}

	if m.d.Embed != nil && m.d.EmbedReady != nil && m.d.EmbedReady() {
		job.Progress(0.88, "Comparing the pictures")
		if err := m.embed(ctx, job, doc.Items, feats); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			job.Logf("Grouping by look only: %v", err)
		}
	}
	job.Progress(0.95, "Grouping")
	res := result{paths: make([]string, n), ok: make([]bool, n), faces: make([][]Rect, n),
		w: make([]int, n), h: make([]int, n), quality: quality}
	raw := make([]float64, n)
	exp := make([]float64, n)
	for i, f := range feats {
		res.paths[i], res.ok[i] = doc.Items[i].Path, f.ok
		raw[i], exp[i] = f.rawFocus, f.exposure
		res.faces[i] = f.faces
		res.w[i], res.h[i] = f.w, f.h
		res.anyFaces = res.anyFaces || len(f.faces) > 0
	}
	res.focus = normalizeFocus(raw, res.ok)
	res.exposure = exp
	res.g = groupItems(doc.Items, feats)

	m.mu.Lock()
	defer m.mu.Unlock()
	latest, err := projectdocs.Get[Doc](ctx, m.docs, o.ProjectID)
	if err != nil {
		return err
	}
	latest.Normalize()
	mergeAnalysis(&latest, res, core.NowMillis())
	info, err := m.docs.Load(ctx, o.ProjectID)
	if err != nil {
		return err
	}
	if _, err := m.docs.Save(ctx, o.ProjectID, info.Name, latest); err != nil {
		return err
	}
	job.Progress(1, "Done")
	return nil
}

// embed fills feats[i].vec for readable pictures, batching the calls.
func (m *Module) embed(ctx context.Context, job *core.JobContext, items []Item, feats []feature) error {
	var idx []int
	for i, f := range feats {
		if f.ok {
			idx = append(idx, i)
		}
	}
	vecs := make(map[int][]float32, len(idx))
	for _, chunk := range slices.Collect(slices.Chunk(idx, embedBatch)) {
		paths := make([]string, len(chunk))
		for k, i := range chunk {
			paths[k] = items[i].Path
		}
		out, err := m.d.Embed(ctx, paths)
		if err != nil {
			return err
		}
		if len(out) != len(chunk) {
			return core.Errorf(core.CodeInternal, "the picture model returned %d vectors for %d pictures", len(out), len(chunk))
		}
		for k, i := range chunk {
			vecs[i] = out[k]
		}
	}
	for i, v := range vecs {
		if len(v) == 0 {
			return core.Errorf(core.CodeInternal, "the picture model returned an empty vector")
		}
		feats[i].vec = v
	}
	return nil
}

// pathMapper maps indexes of a snapshot's items onto another document's items
// by path (duplicates pair up in order). -1 = the picture is gone.
func pathMapper(from []string, to []Item) []int {
	queues := map[string][]int{}
	for j, it := range to {
		queues[it.Path] = append(queues[it.Path], j)
	}
	out := make([]int, len(from))
	for i, p := range from {
		out[i] = -1
		if q := queues[p]; len(q) > 0 {
			out[i], queues[p] = q[0], q[1:]
		}
	}
	return out
}

// remapGroups translates groups into another document's item indexes and
// drops groups left empty (renumbering IDs and "Setup N" names). It returns
// the groups and, per snapshot group, its new index (-1 = dropped).
func remapGroups(gs []Group, mapIdx []int, named bool) ([]Group, []int) {
	out := []Group{}
	newIdx := make([]int, len(gs))
	for gi, g := range gs {
		items := []int{}
		for _, i := range g.Items {
			if i >= 0 && i < len(mapIdx) && mapIdx[i] >= 0 {
				items = append(items, mapIdx[i])
			}
		}
		if len(items) == 0 {
			newIdx[gi] = -1
			continue
		}
		ng := Group{ID: len(out), Items: items}
		if named {
			ng.Name = setupName(ng.ID)
		}
		newIdx[gi] = len(out)
		out = append(out, ng)
	}
	return out, newIdx
}

func setupName(id int) string { return "Setup " + strconv.Itoa(id+1) }

// mergeAnalysis writes only analysis fields into latest: Focus, Exposure,
// Faces, W, H, Setup, Burst on items; Setups, Bursts, Signals, Analyzed.
// States, stars, notes (and everything else) stay as the user left them.
func mergeAnalysis(latest *Doc, r result, now int64) {
	mapIdx := pathMapper(r.paths, latest.Items)
	setups, setupNew := remapGroups(r.g.setups, mapIdx, true)
	bursts, burstNew := remapGroups(r.g.bursts, mapIdx, false)
	for i := range latest.Items {
		latest.Items[i].Setup, latest.Items[i].Burst = -1, -1
	}
	for si, i := range mapIdx {
		if i < 0 {
			continue
		}
		it := &latest.Items[i]
		it.Setup, it.Burst = -1, -1
		if si < len(r.g.setupOf) && r.g.setupOf[si] >= 0 && r.g.setupOf[si] < len(setupNew) {
			it.Setup = setupNew[r.g.setupOf[si]]
		}
		if si < len(r.g.burstOf) && r.g.burstOf[si] >= 0 && r.g.burstOf[si] < len(burstNew) {
			it.Burst = burstNew[r.g.burstOf[si]]
		}
		if !r.quality {
			continue
		}
		if r.ok[si] {
			it.Focus, it.Exposure, it.W, it.H = r.focus[si], r.exposure[si], r.w[si], r.h[si]
			it.Faces = r.faces[si]
			if it.Faces == nil {
				it.Faces = []Rect{}
			}
		} else {
			it.Focus, it.Exposure = -1, -1
		}
	}
	faces := r.anyFaces
	if !r.quality {
		faces = slices.Contains(latest.Signals, "faces")
	}
	latest.Setups, latest.Bursts = setups, bursts
	if latest.Funnel != nil {
		latest.Funnel.Visited2, latest.Funnel.Visited3 = []int{}, []int{} // the sets changed
	}
	latest.Signals = []string{"look"}
	if r.g.usedVectors {
		latest.Signals = append(latest.Signals, "similarity")
	}
	if faces {
		latest.Signals = append(latest.Signals, "faces")
	}
	latest.Analyzed = max(now, 1)
}
