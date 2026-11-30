package outside

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestStoreRoundTrip(t *testing.T) {
	root := filepath.Join(t.TempDir(), "outside-tools")
	s := NewStore(root)
	regs, err := s.Load()
	if err != nil || regs == nil || len(regs) != 0 {
		t.Fatalf("missing file: %v %v", regs, err)
	}
	want := []Registration{
		{ID: "chaos", Dir: "C:/x", Source: "catalog:chaos", Enabled: true, Added: 5, Approved: "abc"},
		{ID: "other", Dir: "/y", Source: "folder"},
	}
	if err := s.Save(want); err != nil {
		t.Fatal(err)
	}
	got, err := s.Load()
	if err != nil || len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("round trip: %+v %v", got, err)
	}
	// No temp files are left behind.
	entries, _ := os.ReadDir(root)
	if len(entries) != 1 || entries[0].Name() != StoreFile {
		t.Fatalf("leftovers: %v", entries)
	}
	// Overwrite.
	if err := s.Save(want[:1]); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Load(); len(got) != 1 {
		t.Fatalf("overwrite: %v", got)
	}
	if s.ToolDir("chaos") != filepath.Join(root, "chaos") {
		t.Fatal("ToolDir")
	}
}

func TestStoreCapAndBadFile(t *testing.T) {
	root := t.TempDir()
	s := NewStore(root)
	many := make([]Registration, MaxTools+1)
	for i := range many {
		many[i] = Registration{ID: fmt.Sprintf("tool-%d", i)}
	}
	if err := s.Save(many); err == nil {
		t.Fatal("over the cap should fail")
	}
	if _, err := os.Stat(filepath.Join(root, StoreFile)); err == nil {
		t.Fatal("nothing should be written")
	}
	if err := s.Save(many[:MaxTools]); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Load(); len(got) != MaxTools {
		t.Fatalf("got %d", len(got))
	}
	for name, content := range map[string]string{"garbage": "{nope", "version": `{"v":2,"tools":[]}`} {
		if err := os.WriteFile(filepath.Join(root, StoreFile), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Load(); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}
