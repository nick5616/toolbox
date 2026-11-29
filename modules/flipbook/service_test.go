package flipbook

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"testing"

	"toolbox/core"
)

type memStore struct {
	mu sync.Mutex
	m  map[string]core.StoredProject
}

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
	if s.m == nil {
		s.m = map[string]core.StoredProject{}
	}
	s.m[p.ID] = p
	return nil
}

func (s *memStore) DeleteProject(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, id)
	return nil
}

func newTestService(t *testing.T, open func(string) error, goos string) (*FlipbookService, *memStore) {
	t.Helper()
	st := &memStore{}
	m := New(Deps{Store: st, ProjectsDir: t.TempDir(), OpenURI: open, GOOS: goos})
	return NewService(nil, m), st
}

func TestServiceCreateLoadSave(t *testing.T) {
	s, st := newTestService(t, nil, "")
	id, err := s.Create("Bouncy ball", "wide", 0, 0, 12, "#ffffff")
	if err != nil {
		t.Fatal(err)
	}
	if p := st.m[id]; p.Kind != core.ProjectFlipbook || p.Name != "Bouncy ball" {
		t.Fatalf("stored %+v", p)
	}
	doc, err := s.Load(id)
	if err != nil {
		t.Fatal(err)
	}
	if doc.Width != 640 || doc.Height != 360 || doc.FPS != 12 || doc.Paper != "#ffffff" || len(doc.Frames) != 1 {
		t.Fatalf("doc %+v", doc)
	}
	doc.Loop = false
	doc.Frames = append(doc.Frames, FlipFrame{ID: NewID(), Hold: 2, Inked: []string{"a"}, Rev: 1})
	if err := s.SaveDoc(id, "Bouncy ball 2", doc); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Load(id)
	if got.Loop || len(got.Frames) != 2 || got.Frames[1].Hold != 2 || st.m[id].Name != "Bouncy ball 2" {
		t.Fatalf("saved %+v", got)
	}
	list, err := s.Projects()
	if err != nil || len(list) != 1 || list[0].Items != 2 || list[0].Kind != core.ProjectFlipbook {
		t.Fatalf("projects %+v %v", list, err)
	}
	// A saved document that doesn't validate is refused and not stored.
	bad := got
	bad.FPS = 7
	var ae *core.AppError
	if err := s.SaveDoc(id, "x", bad); !errors.As(err, &ae) || ae.Code != core.CodeValidation {
		t.Fatalf("bad save: %v", err)
	}
	if again, _ := s.Load(id); again.FPS != 12 {
		t.Fatal("a refused save changed the project")
	}
}

func TestServiceCreateCustomAndErrors(t *testing.T) {
	s, _ := newTestService(t, nil, "")
	id, err := s.Create("Wide", "custom", 800, 200, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if d, _ := s.Load(id); d.Width != 800 || d.Height != 200 || d.FPS != 8 {
		t.Fatalf("%+v", d)
	}
	if _, err := s.Create("x", "custom", 801, 200, 0, ""); err == nil {
		t.Error("odd custom size accepted")
	}
	if _, err := s.Create("x", "bogus", 0, 0, 0, ""); err == nil {
		t.Error("bogus preset accepted")
	}
	if _, err := s.Load("nope"); err == nil {
		t.Error("unknown id loaded")
	}
}

func TestServiceLoadRefusesOtherKinds(t *testing.T) {
	s, st := newTestService(t, nil, "")
	_ = st.PutProject(context.Background(), core.StoredProject{ID: "p1", Kind: core.ProjectPaint, Name: "x", Data: "{}"})
	if _, err := s.Load("p1"); err == nil {
		t.Fatal("loaded a paint project as a flipbook")
	}
	raw, _ := json.Marshal(FlipDoc{})
	_ = raw
}

func TestOpenPrivacySettings(t *testing.T) {
	var opened []string
	open := func(u string) error { opened = append(opened, u); return nil }
	for _, c := range []struct {
		goos, kind, want string
	}{
		{"windows", "camera", "ms-settings:privacy-webcam"},
		{"windows", "microphone", "ms-settings:privacy-microphone"},
		{"darwin", "camera", "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"},
		{"darwin", "microphone", "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"},
	} {
		opened = nil
		s, _ := newTestService(t, open, c.goos)
		if err := s.OpenPrivacySettings(c.kind); err != nil || len(opened) != 1 || opened[0] != c.want {
			t.Errorf("%s/%s: %v %v", c.goos, c.kind, opened, err)
		}
	}
	// Anything else is refused and nothing is opened.
	for _, kind := range []string{"", "location", "camera ", "https://example.com", "ms-settings:privacy-location", "../camera"} {
		opened = nil
		s, _ := newTestService(t, open, "windows")
		err := s.OpenPrivacySettings(kind)
		var ae *core.AppError
		if !errors.As(err, &ae) || ae.Code != core.CodeValidation || len(opened) != 0 {
			t.Errorf("kind %q: %v, opened %v", kind, err, opened)
		}
	}
	// No opener or an unsupported OS is an error, never a panic.
	s, _ := newTestService(t, nil, "windows")
	if err := s.OpenPrivacySettings("camera"); err == nil {
		t.Error("no opener: want an error")
	}
	s, _ = newTestService(t, open, "linux")
	if err := s.OpenPrivacySettings("camera"); err == nil {
		t.Error("linux: want an error")
	}
}

func TestServiceFailsEarlyWithoutFFmpeg(t *testing.T) {
	st := &memStore{}
	m := New(Deps{Store: st, ProjectsDir: t.TempDir(), Tool: func(id string) (string, error) { return "", core.ErrDependencyMissing(id, "") }})
	s := NewService(nil, m)
	id, err := s.Create("Book", "pocket", 0, 0, 8, "")
	if err != nil {
		t.Fatal(err)
	}
	// MP4 needs FFmpeg: refused before anything is queued (there is no job manager here).
	if _, err := s.Export(id, DefaultExportOptions()); !isCode(err, core.CodeDependencyMissing) {
		t.Errorf("mp4: %v", err)
	}
	// An ink-only GIF needs none: it gets as far as queueing.
	g := DefaultExportOptions()
	g.Format = FormatGIF
	if _, err := s.Export(id, g); isCode(err, core.CodeDependencyMissing) {
		t.Errorf("gif: %v", err)
	}
	video := filepath.Join(t.TempDir(), "v.mp4")
	_ = os.WriteFile(video, []byte("x"), 0o644)
	if _, err := s.ImportVideo(id, video, ImportVideoOptions{EndMs: 1000, Every: 1, As: AsGuide}); !isCode(err, core.CodeDependencyMissing) {
		t.Errorf("video import: %v", err)
	}
	if _, err := s.ImportResult("nope"); err == nil {
		t.Error("unknown import result")
	}
	m.keepResult("j9", ImportResult{Project: "p"})
	if r, err := s.ImportResult("j9"); err != nil || r.Project != "p" {
		t.Errorf("kept result: %+v %v", r, err)
	}
}
