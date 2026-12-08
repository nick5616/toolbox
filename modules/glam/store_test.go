package glam

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func TestOptionsValidate(t *testing.T) {
	look := func(o Options) Options { o.LookJSON = testLook; return o }
	grid := func(n, cols int) Options {
		o := DefaultOptions()
		o.Action = ActionGrid
		g := &Grid{Cols: cols}
		for i := 0; i < n; i++ {
			g.LooksJSON = append(g.LooksJSON, lookNamed("l"+string(rune('a'+i)), "L"))
		}
		o.Grid = g
		return o
	}
	cases := []struct {
		name string
		o    Options
		n    int
		bad  string // field in the error, "" = valid
	}{
		{"save", look(DefaultOptions()), 1, ""},
		{"no look", DefaultOptions(), 1, "lookJson"},
		{"amount high", func() Options { o := look(DefaultOptions()); o.Amount = 1.6; return o }(), 1, "amount"},
		{"bad format", func() Options { o := look(DefaultOptions()); o.Format = "tiff"; return o }(), 1, "format"},
		{"picked none", func() Options { o := look(DefaultOptions()); o.Faces = FacePick{Mode: "picked"}; return o }(), 1, "faces"},
		{"picked ok", func() Options {
			o := look(DefaultOptions())
			o.Faces = FacePick{Mode: "picked", IDs: []int{0, 2}}
			return o
		}(), 1, ""},
		{"picked out of range", func() Options {
			o := look(DefaultOptions())
			o.Faces = FacePick{Mode: "picked", IDs: []int{9}}
			return o
		}(), 1, "faces"},
		{"two inputs", look(DefaultOptions()), 2, "inputs"},
		{"compare ok", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionCompare
			o.Compare = &Compare{Layout: "split"}
			return o
		}(), 1, ""},
		{"compare layout", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionCompare
			o.Compare = &Compare{Layout: "x"}
			return o
		}(), 1, "compare"},
		{"move ok", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionMove
			o.Move = &Move{Seconds: 4}
			return o
		}(), 1, ""},
		{"move short", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionMove
			o.Move = &Move{Seconds: 1}
			return o
		}(), 1, "move"},
		{"move long", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionMove
			o.Move = &Move{Seconds: 11}
			return o
		}(), 1, "move"},
		{"strip ok", func() Options { o := look(DefaultOptions()); o.Action = ActionStrip; return o }(), 3, ""},
		{"strip one", func() Options { o := look(DefaultOptions()); o.Action = ActionStrip; return o }(), 1, "strip"},
		{"strip five", func() Options { o := look(DefaultOptions()); o.Action = ActionStrip; return o }(), 5, "strip"},
		{"strip text", func() Options {
			o := look(DefaultOptions())
			o.Action = ActionStrip
			o.Strip = &Strip{Text: strings.Repeat("x", 41)}
			return o
		}(), 2, "strip"},
		{"grid ok", grid(4, 2), 1, ""},
		{"grid few", grid(3, 2), 1, "grid"},
		{"grid many", grid(17, 4), 1, "grid"},
		{"grid cols", grid(4, 5), 1, "grid"},
		{"unknown action", func() Options { o := look(DefaultOptions()); o.Action = "x"; return o }(), 1, "action"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.o.validate(tc.n)
			if tc.bad == "" {
				if err != nil {
					t.Fatalf("unexpected: %v", err)
				}
				return
			}
			ae := core.AsAppError(err)
			if ae == nil || ae.Code != core.CodeValidation {
				t.Fatalf("want validation error, got %v", err)
			}
			if _, ok := ae.Fields[tc.bad]; !ok {
				t.Errorf("fields %v lack %q", ae.Fields, tc.bad)
			}
		})
	}
}

func TestFaceStoreLifecycle(t *testing.T) {
	m := newModule(t)
	photo := writePhoto(t, t.TempDir(), "me.jpg", 201, 149) // odd sizes are staged even
	st, err := m.FaceState(photo)
	if err != nil {
		t.Fatal(err)
	}
	if st.State != "missing" || st.StageW != 200 || st.StageH != 148 || st.StageURL == "" || st.FacesURL != "" || st.Faces != 0 || st.Moods == nil {
		t.Fatalf("state = %+v", st)
	}
	if _, err := time.Parse("2006-01-02", st.Date); err != nil {
		t.Errorf("date %q", st.Date)
	}

	facesJSON, _ := facesFor(2, 200, 148)
	parts := base64.StdEncoding.EncodeToString(pngBytes(t, 50, 37))
	if err := m.SaveFaces(photo, facesJSON, parts); err != nil {
		t.Fatal(err)
	}
	st, _ = m.FaceState(photo)
	if st.State != "ready" || st.Faces != 2 || len(st.Moods) != 2 || st.FacesURL == "" || st.PartsURL == "" {
		t.Fatalf("state after save = %+v", st)
	}
	dir, _ := m.dirFor(photo)
	left, _ := filepath.Glob(filepath.Join(dir, ".tmp-*"))
	if len(left) != 0 {
		t.Errorf("temp files left: %v", left)
	}

	// Mood overrides.
	on, off := true, false
	for _, step := range []struct {
		mood string
		on   *bool
	}{{"smile", &on}, {"wink", &off}} {
		if err := m.SetMood(photo, 1, step.mood, step.on); err != nil {
			t.Fatal(err)
		}
	}
	st, _ = m.FaceState(photo)
	if got := st.Moods[1].Overrides; !got["smile"] || got["wink"] || len(got) != 2 || len(st.Moods[0].Overrides) != 0 {
		t.Fatalf("overrides = %+v", st.Moods)
	}
	if err := m.SetMood(photo, 1, "smile", nil); err != nil {
		t.Fatal(err)
	}
	st, _ = m.FaceState(photo)
	if _, still := st.Moods[1].Overrides["smile"]; still || len(st.Moods[1].Overrides) != 1 {
		t.Errorf("smile not cleared: %+v", st.Moods[1])
	}
	for _, bad := range []struct {
		face int
		mood string
	}{{5, "smile"}, {-1, "smile"}, {0, "grumpy"}} {
		if err := m.SetMood(photo, bad.face, bad.mood, &on); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeValidation {
			t.Errorf("SetMood(%v) = %v", bad, err)
		}
	}

	// Forget one photo: faces go, the stage stays.
	if err := m.ForgetFaces(photo); err != nil {
		t.Fatal(err)
	}
	st, _ = m.FaceState(photo)
	if st.State != "missing" || st.StageURL == "" {
		t.Fatalf("after forget = %+v", st)
	}
	if _, err := os.Stat(filepath.Join(dir, "stage.jpg")); err != nil {
		t.Error("stage was removed")
	}
	// Forget everything.
	if err := m.SaveFaces(photo, facesJSON, parts); err != nil {
		t.Fatal(err)
	}
	if err := m.ForgetFaces(""); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(m.cfg.CacheDir); !os.IsNotExist(err) {
		t.Errorf("cache folder still there: %v", err)
	}
}

func TestSaveFacesValidation(t *testing.T) {
	m := newModule(t)
	photo := writePhoto(t, t.TempDir(), "me.jpg", 200, 100)
	good, _ := facesFor(1, 200, 100)
	wrongSize, _ := facesFor(1, 100, 100)
	goodParts := base64.StdEncoding.EncodeToString(pngBytes(t, 100, 50))
	cases := []struct {
		name, faces, parts string
	}{
		{"size mismatch", wrongSize, goodParts},
		{"not json", "{nope", goodParts},
		{"parts not base64", good, "!!!"},
		{"parts not png", good, base64.StdEncoding.EncodeToString([]byte("hello"))},
		{"parts wrong aspect", good, base64.StdEncoding.EncodeToString(pngBytes(t, 100, 100))},
		{"parts too large", good, base64.StdEncoding.EncodeToString(pngBytes(t, 2000, 1000))},
		{"parts empty", good, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := m.SaveFaces(photo, tc.faces, tc.parts)
			if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation {
				t.Fatalf("err = %v", err)
			}
			dir, _ := m.dirFor(photo)
			if _, err := os.Stat(filepath.Join(dir, FacesFile)); !os.IsNotExist(err) {
				t.Error("faces.json was written for invalid data")
			}
		})
	}
	// ±1 px of aspect is fine, as is a data URL prefix.
	if err := m.SaveFaces(photo, good, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(pngBytes(t, 101, 50))); err != nil {
		t.Errorf("close aspect refused: %v", err)
	}
}

func TestCorruptFaceDataIsDropped(t *testing.T) {
	m := newModule(t)
	photo := writePhoto(t, t.TempDir(), "me.jpg", 200, 100)
	good, _ := facesFor(1, 200, 100)
	if err := m.SaveFaces(photo, good, base64.StdEncoding.EncodeToString(pngBytes(t, 100, 50))); err != nil {
		t.Fatal(err)
	}
	dir, _ := m.dirFor(photo)
	if err := os.WriteFile(filepath.Join(dir, FacesFile), []byte(`{"v":1,"w":200`), 0o644); err != nil {
		t.Fatal(err)
	}
	st, err := m.FaceState(photo)
	if err != nil || st.State != "missing" {
		t.Fatalf("state = %+v, %v", st, err)
	}
	if _, err := os.Stat(filepath.Join(dir, FacesFile)); !os.IsNotExist(err) {
		t.Error("corrupt faces.json was kept")
	}
}

func TestCacheKeyChangesWithMtime(t *testing.T) {
	m := newModule(t)
	photo := writePhoto(t, t.TempDir(), "me.jpg", 200, 100)
	a, _ := m.dirFor(photo)
	later := time.Now().Add(-time.Hour)
	if err := os.Chtimes(photo, later, later); err != nil {
		t.Fatal(err)
	}
	b, _ := m.dirFor(photo)
	if a == b {
		t.Fatal("key ignores mtime")
	}
	if _, err := m.dirFor(filepath.Join(t.TempDir(), "gone.jpg")); core.AsAppError(err) == nil {
		t.Error("missing photo should be an AppError")
	}
}

func TestPruneCache(t *testing.T) {
	m := newModule(t)
	now := time.Now()
	mk := func(name string, age time.Duration, size int) {
		d := filepath.Join(m.cfg.CacheDir, name)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "faces.json"), make([]byte, size), 0o644); err != nil {
			t.Fatal(err)
		}
		ts := now.Add(-age)
		if err := os.Chtimes(d, ts, ts); err != nil {
			t.Fatal(err)
		}
	}
	mk("old", 61*24*time.Hour, 10)
	mk("a-oldest-kept", 5*24*time.Hour, 600)
	mk("b-mid", 3*24*time.Hour, 600)
	mk("c-new", time.Hour, 600)
	m.pruneCache(now, cacheMaxAge, 1500)
	exists := func(n string) bool { _, err := os.Stat(filepath.Join(m.cfg.CacheDir, n)); return err == nil }
	if exists("old") {
		t.Error("an old folder survived")
	}
	if exists("a-oldest-kept") || !exists("b-mid") || !exists("c-new") {
		t.Errorf("size prune: a=%v b=%v c=%v", exists("a-oldest-kept"), exists("b-mid"), exists("c-new"))
	}
	// A missing cache folder is fine.
	New(Config{}).PruneCache()
}
