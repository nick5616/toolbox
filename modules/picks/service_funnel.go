package picks

import (
	"context"
	"slices"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/par"
	"toolbox/core/projectdocs"
)

// The Rounds service methods (SPEC Phase 27 §5).

// FillSizes reads the pixel size of every item whose size is unknown
// (header only, EXIF orientation applied), saves and returns the doc.
// Missing or unreadable files keep 0.
func (s *Service) FillSizes(id string) (Doc, error) {
	ctx := context.Background()
	d, err := projectdocs.Get[Doc](ctx, s.m.docs, id)
	if err != nil {
		return Doc{}, err
	}
	d.Normalize()
	var todo []int
	for i, it := range d.Items {
		if it.W == 0 || it.H == 0 {
			todo = append(todo, i)
		}
	}
	if len(todo) == 0 {
		return d, nil
	}
	// Headers are read outside the document lock; the result is merged by
	// path, so a save that happened meanwhile isn't overwritten.
	sizes := make([]core.Size, len(todo))
	_ = par.ForEach(ctx, len(todo), par.CPUHalf(), func(_ context.Context, k int) error {
		if sz, err := imaging.Size(d.Items[todo[k]].Path); err == nil && sz.W > 0 && sz.H > 0 {
			sizes[k] = sz
		}
		return nil
	})
	out, _, err := s.m.update(ctx, id, func(d *Doc) error {
		for k, i := range todo {
			if sizes[k].W == 0 || i >= len(d.Items) || d.Items[i].Path == "" {
				continue
			}
			if it := &d.Items[i]; it.W == 0 || it.H == 0 {
				it.W, it.H = sizes[k].W, sizes[k].H
			}
		}
		return nil
	})
	return out, err
}

// warmer holds a module's background thumbnail warm-ups: one per session.
type warmer struct {
	mu     sync.Mutex
	cancel map[string]*warmRun
	// thumb builds one thumbnail (tests replace it).
	thumb func(path string, maxDim int) (string, error)
}

// warmRun is one warm-up (compared by pointer).
type warmRun struct{ cancel context.CancelFunc }

// warmers holds the warmer of every Module (the Module type is owned by
// another file).
var warmers sync.Map // *Module → *warmer

func warmerFor(m *Module) *warmer {
	w, _ := warmers.LoadOrStore(m, &warmer{cancel: map[string]*warmRun{}, thumb: func(p string, d int) (string, error) {
		return imaging.Default().Thumb(p, d)
	}})
	return w.(*warmer)
}

// start cancels the session's earlier warm-up and begins a new one. The
// returned channel closes when the new one has stopped (finished or
// cancelled).
func (w *warmer) start(id string, paths []string, maxDim int) <-chan struct{} {
	ctx, cancel := context.WithCancel(context.Background())
	run := &warmRun{cancel: cancel}
	w.mu.Lock()
	if old := w.cancel[id]; old != nil {
		old.cancel()
	}
	w.cancel[id] = run
	w.mu.Unlock()
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer cancel()
		_ = par.ForEach(ctx, len(paths), par.CPUHalf(), func(ctx context.Context, k int) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			_, _ = w.thumb(paths[k], maxDim) // a bad file is skipped
			return nil
		})
		w.mu.Lock()
		// Only forget our own entry; a newer call may have replaced it.
		if w.cancel[id] == run {
			delete(w.cancel, id)
		}
		w.mu.Unlock()
	}()
	return done
}

// stop cancels the session's warm-up, if any.
func (w *warmer) stop(id string) {
	w.mu.Lock()
	if old := w.cancel[id]; old != nil {
		old.cancel()
		delete(w.cancel, id)
	}
	w.mu.Unlock()
}

// WarmThumbs builds the disk-cached thumbnails of the session's pictures at
// maxDim, in the given order (item indexes), in the background. It returns at
// once; a newer call for the same session replaces the older one.
func (s *Service) WarmThumbs(id string, maxDim int, order []int) error {
	_, err := s.warmThumbs(id, maxDim, order)
	return err
}

func (s *Service) warmThumbs(id string, maxDim int, order []int) (<-chan struct{}, error) {
	d, err := projectdocs.Get[Doc](context.Background(), s.m.docs, id)
	if err != nil {
		return nil, err
	}
	paths := make([]string, 0, len(order))
	for _, i := range order {
		if i >= 0 && i < len(d.Items) {
			paths = append(paths, d.Items[i].Path)
		}
	}
	return warmerFor(s.m).start(id, paths, maxDim), nil
}

// FinishRounds makes the funnel's Round 3 likes the session's picks
// (SPEC §4.5) and returns the doc.
func (s *Service) FinishRounds(id string) (Doc, error) {
	d, _, err := s.m.update(context.Background(), id, func(d *Doc) error {
		if d.Funnel == nil {
			return core.ValidationError("Rounds haven't started in this session", nil)
		}
		st := ReplayFunnel(d)
		if st.Count3 == 0 {
			return core.ValidationError("Like at least one photo in the final first", nil)
		}
		// Picks come in the order of their latest Round 3 like.
		last := make([]int, len(d.Items))
		for k, e := range d.Funnel.Events {
			if e.R == 3 && e.V == 1 && e.I >= 0 && e.I < len(d.Items) {
				last[e.I] = k
			}
		}
		picks := []int{}
		for i := range d.Items {
			if st.Picked3[i] {
				picks = append(picks, i)
			}
		}
		slices.SortStableFunc(picks, func(a, b int) int { return last[a] - last[b] })
		for i := range d.Items {
			switch {
			case st.Picked3[i]:
				d.Items[i].State = StatePicked
			case d.Items[i].State == StatePicked:
				d.Items[i].State = StateNone
			}
		}
		base := d.Order
		if len(base) == 0 {
			base = make([]int, len(d.Items))
			for i := range base {
				base[i] = i
			}
		}
		order := make([]int, 0, len(d.Items))
		order = append(order, picks...)
		for _, i := range base {
			if !st.Picked3[i] {
				order = append(order, i)
			}
		}
		d.Order = order
		d.Funnel.Finished = time.Now().UnixMilli()
		d.Funnel.Round, d.Funnel.Reached = 4, 4
		return nil
	})
	return d, err
}

// RoundsReport is the Rounds report of a session.
func (s *Service) RoundsReport(id string) (FunnelReport, error) {
	d, err := s.loadQuiet(id)
	if err != nil {
		return FunnelReport{}, err
	}
	return BuildReport(&d), nil
}

// ReportMarkdown is the Rounds report as Markdown (Copy).
func (s *Service) ReportMarkdown(id string) (string, error) {
	d, err := s.loadQuiet(id)
	if err != nil {
		return "", err
	}
	return BuildReport(&d).Markdown(d.Name), nil
}

// loadQuiet loads a normalised document without starting an analysis.
func (s *Service) loadQuiet(id string) (Doc, error) {
	d, err := projectdocs.Get[Doc](context.Background(), s.m.docs, id)
	if err != nil {
		return Doc{}, err
	}
	d.Normalize()
	return d, nil
}
