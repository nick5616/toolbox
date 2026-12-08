package glam

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
)

func TestLooksStore(t *testing.T) {
	m := newModule(t)
	got, err := m.Looks()
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("empty = %v, %v", got, err)
	}
	a, err := m.SaveLook(SavedLook{Name: "Pink", LookJSON: lookNamed("pink", "Pink")})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(a.ID, "mine-") || a.CreatedMs == 0 {
		t.Fatalf("saved = %+v", a)
	}
	var head lookHead
	_ = json.Unmarshal([]byte(a.LookJSON), &head)
	if head.ID != a.ID || head.Name != "Pink" {
		t.Errorf("look json id/name = %+v", head)
	}
	b, _ := m.SaveLook(SavedLook{Name: "Blue", LookJSON: lookNamed("blue", "Blue")})
	all, _ := m.Looks()
	if len(all) != 2 || all[0].ID != b.ID {
		t.Fatalf("order = %+v", all)
	}
	// A taken name (any case) replaces and keeps the id, and goes first.
	a2, err := m.SaveLook(SavedLook{Name: "pINK", LookJSON: lookNamed("x", "pINK")})
	if err != nil || a2.ID != a.ID {
		t.Fatalf("replace = %+v, %v", a2, err)
	}
	all, _ = m.Looks()
	if len(all) != 2 || all[0].ID != a.ID {
		t.Fatalf("after replace = %+v", all)
	}
	// Rename.
	if err := m.RenameLook(b.ID, "Pink"); core.AsAppError(err) == nil {
		t.Error("renaming onto a taken name should fail")
	}
	if err := m.RenameLook(b.ID, "Sky"); err != nil {
		t.Fatal(err)
	}
	all, _ = m.Looks()
	_ = json.Unmarshal([]byte(all[1].LookJSON), &head)
	if all[1].Name != "Sky" || head.Name != "Sky" {
		t.Errorf("rename = %+v / %+v", all[1], head)
	}
	if err := m.RenameLook("mine-nope", "Z"); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeNotFound {
		t.Errorf("rename missing = %v", err)
	}
	if err := m.RenameLook(a.ID, strings.Repeat("x", 41)); core.AsAppError(err) == nil {
		t.Error("41-character name accepted")
	}
	// Delete (twice is fine).
	if err := m.DeleteLook(a.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.DeleteLook(a.ID); err != nil {
		t.Fatal(err)
	}
	if all, _ = m.Looks(); len(all) != 1 {
		t.Fatalf("after delete = %+v", all)
	}
	// Invalid looks.
	for _, bad := range []string{"", "{", `{"v":2,"id":"a","name":"A"}`, `{"v":1,"id":"A B","name":"A"}`, `{"v":1,"id":"a","name":""}`,
		`{"v":1,"id":"a","name":"A","pad":"` + strings.Repeat("x", MaxLookBytes) + `"}`} {
		if _, err := m.SaveLook(SavedLook{Name: "N", LookJSON: bad}); core.AsAppError(err) == nil {
			t.Errorf("accepted %.40q", bad)
		}
	}
}

func TestLooksCap(t *testing.T) {
	m := newModule(t)
	for i := 0; i < MaxSavedLooks; i++ {
		if _, err := m.SaveLook(SavedLook{Name: "L" + string(rune('A'+i/26)) + string(rune('a'+i%26)), LookJSON: lookNamed("l", "x")}); err != nil {
			t.Fatalf("look %d: %v", i, err)
		}
	}
	if _, err := m.SaveLook(SavedLook{Name: "One too many", LookJSON: testLook}); core.AsAppError(err) == nil {
		t.Fatal("201st look accepted")
	}
	// Replacing by name still works at the cap.
	if _, err := m.SaveLook(SavedLook{Name: "laa", LookJSON: testLook}); err != nil {
		t.Errorf("replace at cap: %v", err)
	}
	if all, _ := m.Looks(); len(all) != MaxSavedLooks {
		t.Errorf("%d looks", len(all))
	}
}

func TestLooksCorruptFile(t *testing.T) {
	m := newModule(t)
	if err := os.MkdirAll(filepath.Dir(m.cfg.LooksFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(m.cfg.LooksFile, []byte("{broken"), 0o644); err != nil {
		t.Fatal(err)
	}
	all, err := m.Looks()
	if err != nil || len(all) != 0 {
		t.Fatalf("looks = %v, %v", all, err)
	}
	broken, _ := filepath.Glob(filepath.Join(filepath.Dir(m.cfg.LooksFile), "looks.broken-*.json"))
	if len(broken) != 1 {
		t.Fatalf("broken files = %v", broken)
	}
	if _, err := os.Stat(m.cfg.LooksFile); !os.IsNotExist(err) {
		t.Error("corrupt file still in place")
	}
	if _, err := m.SaveLook(SavedLook{Name: "Fresh", LookJSON: testLook}); err != nil {
		t.Errorf("saving after corruption: %v", err)
	}
}

func TestLookFilesRoundTrip(t *testing.T) {
	m := newModule(t)
	saved, _ := m.SaveLook(SavedLook{Name: "Sparkle", LookJSON: lookNamed("sparkle", "Sparkle")})
	dir := t.TempDir()
	file := filepath.Join(dir, "sparkle.glamlook")
	if err := m.ExportLook(saved.ID, file); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(file)
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil || obj["app"] != "toolbox-glam" || obj["v"] != float64(1) || obj["name"] != "Sparkle" {
		t.Fatalf("file = %s (%v)", raw, err)
	}
	// Into a fresh store.
	m2 := newModule(t)
	got, err := m2.ImportLooks([]string{file})
	if err != nil || len(got) != 1 || got[0].Name != "Sparkle" || !strings.HasPrefix(got[0].ID, "mine-") {
		t.Fatalf("import = %+v, %v", got, err)
	}
	if strings.Contains(got[0].LookJSON, "toolbox-glam") {
		t.Error("the wrapper leaked into the look")
	}
	// Importing the same file again: the look's id and name are taken, so both change.
	again, err := m2.ImportLooks([]string{file})
	if err != nil || again[0].Name != "Sparkle (2)" || again[0].ID == got[0].ID {
		t.Fatalf("second import = %+v, %v", again, err)
	}
	var h lookHead
	_ = json.Unmarshal([]byte(again[0].LookJSON), &h)
	if h.ID == "sparkle" {
		t.Errorf("look id clash kept: %+v", h)
	}
	// ExportLookJSON and a bare look.
	bare := filepath.Join(dir, "bare.json")
	if err := os.WriteFile(bare, []byte(lookNamed("bare-one", "Bare")), 0o644); err != nil {
		t.Fatal(err)
	}
	if got, err = m2.ImportLooks([]string{bare}); err != nil || got[0].Name != "Bare" {
		t.Fatalf("bare import = %+v, %v", got, err)
	}
	out := filepath.Join(dir, "x.glamlook")
	if err := m2.ExportLookJSON(testLook, out); err != nil {
		t.Fatal(err)
	}
	if err := m2.ExportLookJSON("{}", out); core.AsAppError(err) == nil {
		t.Error("exported an invalid look")
	}
	if err := m2.ExportLook("mine-nope", out); core.AsAppError(err) == nil {
		t.Error("exported a missing look")
	}
}

func TestImportLooksRejects(t *testing.T) {
	m := newModule(t)
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	good := write("good.glamlook", `{"app":"toolbox-glam","v":1,"id":"ok","name":"Ok"}`)
	cases := map[string]string{
		"other app":  write("a.glamlook", `{"app":"someone-else","v":1,"id":"ok","name":"Ok"}`),
		"newer":      write("b.glamlook", `{"app":"toolbox-glam","v":2,"id":"ok","name":"Ok"}`),
		"not json":   write("c.glamlook", `hello`),
		"too big":    write("d.glamlook", `{"app":"toolbox-glam","v":1,"id":"ok","name":"Ok","x":"`+strings.Repeat("y", MaxLookBytes)+`"}`),
		"missing":    filepath.Join(dir, "none.glamlook"),
		"bad id":     write("e.glamlook", `{"v":1,"id":"NOT OK","name":"Ok"}`),
		"array json": write("f.glamlook", `[1,2]`),
	}
	for name, p := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := m.ImportLooks([]string{good, p}); core.AsAppError(err) == nil {
				t.Fatal("accepted")
			}
			if all, _ := m.Looks(); len(all) != 0 {
				t.Errorf("a partial import was stored: %+v", all)
			}
		})
	}
}
