package picks

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"testing"

	"toolbox/core"
	"toolbox/core/contactsheet/fixture"
)

// memStore is an in-memory core.ProjectStore.
type memStore struct {
	mu sync.Mutex
	m  map[string]core.StoredProject
}

func newMemStore() *memStore { return &memStore{m: map[string]core.StoredProject{}} }

func (s *memStore) ListProjects(_ context.Context, kind core.ProjectKind) ([]core.StoredProject, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []core.StoredProject{}
	for _, p := range s.m {
		if p.Kind == kind {
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out, nil
}

func (s *memStore) GetProject(_ context.Context, id string) (core.StoredProject, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.m[id]
	if !ok {
		return core.StoredProject{}, core.Errorf(core.CodeNotFound, "Project not found")
	}
	return p, nil
}

func (s *memStore) PutProject(_ context.Context, p core.StoredProject) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.m[p.ID] = p
	return nil
}

func (s *memStore) DeleteProject(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, id)
	return nil
}

func newTestModule(t *testing.T, d Deps) *Module {
	t.Helper()
	d.Store = newMemStore()
	d.ProjectsDir = t.TempDir()
	return New(d)
}

// shoot describes a synthetic shoot: setups × bursts × frames.
type shoot struct {
	paths []string
	// truthSetup/truthBurst are the expected group of every path.
	truthSetup, truthBurst []int
}

// shiftPhoto brightens a photo a little (a burst frame).
func shiftPhoto(src *image.RGBA, d int) *image.RGBA {
	out := image.NewRGBA(src.Rect)
	for i := 0; i < len(src.Pix); i += 4 {
		for k := 0; k < 3; k++ {
			v := int(src.Pix[i+k]) + d
			out.Pix[i+k] = uint8(min(255, max(0, v)))
		}
		out.Pix[i+3] = 255
	}
	return out
}

// writeShoot writes `setups` setups of `bursts` bursts of `frames` frames as
// camera-named JPEGs (DSC09001.jpg, ...). Burst frames are one photo with
// small brightness shifts; bursts of a setup use neighbouring seeds.
func writeShoot(t testing.TB, dir string, setups, bursts, frames int) shoot {
	t.Helper()
	var s shoot
	n := 9000
	bi := 0
	for su := 0; su < setups; su++ {
		for b := 0; b < bursts; b++ {
			base := fixture.Photo(su*8+b, 320, 240)
			for f := 0; f < frames; f++ {
				n++
				p := filepath.Join(dir, fmt.Sprintf("DSC%05d.jpg", n))
				if err := os.WriteFile(p, fixture.JPEG(shiftPhoto(base, f*2), 92), 0o644); err != nil {
					t.Fatal(err)
				}
				s.paths = append(s.paths, p)
				s.truthSetup = append(s.truthSetup, su)
				s.truthBurst = append(s.truthBurst, bi)
			}
			bi++
		}
	}
	return s
}

// analyzeDoc creates a session over paths and runs the analysis in-process.
func analyzeDoc(t *testing.T, m *Module, name string, paths []string, target int) string {
	t.Helper()
	info, err := m.create(context.Background(), name, paths, target, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	runAnalysis(t, m, info.ID, false)
	return info.ID
}

func runAnalysis(t *testing.T, m *Module, id string, regroup bool) {
	t.Helper()
	job := core.NewJobContext(core.JobContext{ID: "a", TempDir: t.TempDir()}, core.JobHooks{})
	if err := m.analyze(context.Background(), job, AnalyzeOptions{ProjectID: id, Regroup: regroup}); err != nil {
		t.Fatal(err)
	}
}

func loadDoc(t testing.TB, m *Module, id string) Doc {
	t.Helper()
	var d Doc
	p, err := m.docs.Load(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(p.Data), &d); err != nil {
		t.Fatal(err)
	}
	d.Normalize()
	return d
}
