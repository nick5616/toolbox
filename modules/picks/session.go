package picks

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// update loads the latest document under the module lock, applies fn and
// saves it (so the UI's saves and the analysis job never overwrite each
// other's fields).
func (m *Module) update(ctx context.Context, id string, fn func(d *Doc) error) (Doc, core.ProjectInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, err := projectdocs.Get[Doc](ctx, m.docs, id)
	if err != nil {
		return Doc{}, core.ProjectInfo{}, err
	}
	d.Normalize()
	if err := fn(&d); err != nil {
		return d, core.ProjectInfo{}, err
	}
	info, err := m.docs.Save(ctx, id, d.Name, d)
	return d, info, err
}

// save stores the user's document. When the stored one was analysed more
// recently, its analysis fields win (matched by Path).
func (m *Module) save(ctx context.Context, id string, doc Doc) (core.ProjectInfo, error) {
	doc.Normalize()
	if err := doc.Validate(); err != nil {
		// A refused save never loses the work: keep the document as a version.
		if _, lerr := m.docs.Load(ctx, id); lerr == nil {
			if b, merr := json.Marshal(doc); merr == nil {
				m.docs.Rescue(id, string(b))
			}
		}
		return core.ProjectInfo{}, rescued(err)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	stored, err := projectdocs.Get[Doc](ctx, m.docs, id)
	if err != nil {
		return core.ProjectInfo{}, err
	}
	stored.Normalize()
	if stored.Analyzed > doc.Analyzed {
		adoptAnalysis(&doc, stored)
	}
	if doc.Link == nil {
		doc.Link = stored.Link
	}
	return m.docs.Save(ctx, id, doc.Name, doc)
}

// adoptAnalysis copies stored's analysis fields into doc, matching pictures
// by path; pictures stored doesn't know keep their own and are ungrouped.
func adoptAnalysis(doc *Doc, stored Doc) {
	paths := make([]string, len(stored.Items))
	for i, it := range stored.Items {
		paths[i] = it.Path
	}
	mapIdx := pathMapper(paths, doc.Items)
	setups, setupNew := remapGroups(stored.Setups, mapIdx, true)
	bursts, burstNew := remapGroups(stored.Bursts, mapIdx, false)
	for i := range doc.Items {
		doc.Items[i].Setup, doc.Items[i].Burst = -1, -1
	}
	for si, i := range mapIdx {
		if i < 0 {
			continue
		}
		s, it := stored.Items[si], &doc.Items[i]
		it.Focus, it.Exposure, it.W, it.H = s.Focus, s.Exposure, s.W, s.H
		it.Faces = s.Faces
		if s.Setup >= 0 && s.Setup < len(setupNew) {
			it.Setup = setupNew[s.Setup]
		}
		if s.Burst >= 0 && s.Burst < len(burstNew) {
			it.Burst = burstNew[s.Burst]
		}
	}
	doc.Setups, doc.Bursts = setups, bursts
	if doc.Funnel != nil {
		doc.Funnel.Visited2, doc.Funnel.Visited3 = []int{}, []int{} // the sets changed
	}
	doc.Signals = append([]string{}, stored.Signals...)
	doc.Analyzed = stored.Analyzed
	doc.Normalize()
}
