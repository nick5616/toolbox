package motw

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	p := filepath.Join(t.TempDir(), "a.bin")
	if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := Read(p); ok {
		t.Fatal("fresh file has a mark")
	}
	m := ForURL("https://example.com/a.bin", "")
	if err := Write(p, m); err != nil {
		t.Fatalf("write: %v", err)
	}
	got, ok := Read(p)
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		if !ok || string(got.Data) != string(m.Data) {
			t.Fatalf("read back %q, %v", got.Data, ok)
		}
	}
	if err := Write(p, Mark{}); err != nil {
		t.Fatalf("zero mark: %v", err)
	}
}
