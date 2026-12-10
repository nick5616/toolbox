package foundry

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/foundry"
)

func TestRepoPathStaysInsideTheProject(t *testing.T) {
	p := foundry.Project{Path: t.TempDir()}
	for _, rel := range []string{"", "../x", "a/../../x", "/etc/passwd", `C:\Windows\x`} {
		if _, err := repoPath(p, rel); err == nil {
			t.Errorf("%q was accepted", rel)
		}
	}
	got, err := repoPath(p, "src/app.ts")
	if err != nil || got != filepath.Join(p.Path, "src", "app.ts") {
		t.Fatalf("got %q %v", got, err)
	}
}

func TestReadRequestFile(t *testing.T) {
	dir := t.TempDir()
	s := &Service{}
	md := filepath.Join(dir, "req.md")
	_ = os.WriteFile(md, []byte("\ufeff- one\n- two\n"), 0o644)
	if got, err := s.ReadRequestFile(md); err != nil || got != "- one\n- two\n" {
		t.Fatalf("got %q %v", got, err)
	}
	exe := filepath.Join(dir, "x.exe")
	_ = os.WriteFile(exe, []byte("MZ"), 0o644)
	if _, err := s.ReadRequestFile(exe); err == nil {
		t.Fatal("read a .exe")
	}
	big := filepath.Join(dir, "big.txt")
	_ = os.WriteFile(big, []byte(strings.Repeat("a", maxRequestFile+1)), 0o644)
	if _, err := s.ReadRequestFile(big); err == nil {
		t.Fatal("read an over-size file")
	}
}
