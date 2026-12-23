package deps

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestRubberBandPins(t *testing.T) {
	if len(rubberBandWinSHA256) != 64 {
		t.Fatalf("windows pin is %d characters", len(rubberBandWinSHA256))
	}
	if RubberBandMacSHA256 != "" && len(RubberBandMacSHA256) != 64 {
		t.Fatal("the mac pin must be a sha256 or empty")
	}
	a := RubberBandArchive()
	got, err := a.Parts[0].Asset("windows", "arm64", a.Version)
	if err != nil || got != "rubberband-4.0.0-gpl-executable-windows.zip" || a.Parts[0].SHA256(got) != rubberBandWinSHA256 {
		t.Fatalf("windows asset %q %v", got, err)
	}
	if _, err := a.Parts[0].Asset("linux", "amd64", a.Version); err == nil {
		t.Error("linux has no download")
	}
	if _, err := a.Parts[0].Asset("darwin", "arm64", a.Version); (err == nil) != RubberBandManaged("darwin") {
		t.Errorf("the mac asset and RubberBandManaged disagree: %v", err)
	}
}

func TestRubberBandLayout(t *testing.T) {
	root := t.TempDir()
	z := filepath.Join(t.TempDir(), "r.zip")
	f, err := os.Create(z)
	if err != nil {
		t.Fatal(err)
	}
	w := zip.NewWriter(f)
	for _, n := range []string{"rb/rubberband.exe", "rb/sndfile.dll", "rb/COPYING"} {
		e, err := w.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		e.Write([]byte("x"))
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if err := extractArchive(context.Background(), z, "r.zip", root, maxDownload); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "rubberband")
	if err := rubberBandLayout("windows", archiveRoot(root), dir); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"rubberband.exe", "sndfile.dll", "COPYING"} {
		if !isFile(filepath.Join(dir, n)) {
			t.Errorf("%s is missing", n)
		}
	}
	if err := rubberBandLayout("windows", t.TempDir(), t.TempDir()); err == nil {
		t.Error("an empty download should fail")
	}
}

func TestRubberBandSystemCopy(t *testing.T) {
	s := New(t.TempDir(), Catalog(), nil, nil)
	sp, ok := s.spec(RubberBand)
	if !ok {
		t.Fatal("not in the catalog")
	}
	for out, want := range map[string]string{"3.3.0": "3.3.0", "4.0.0": "4.0.0", "Rubber Band 3.0": "3.0"} {
		if got := parseVersion(sp, out); got != want {
			t.Errorf("parseVersion(%q) = %q", out, got)
		}
	}
	if !versionLess("2.0.2", RubberBandMinVersion) || versionLess("3.3.0", RubberBandMinVersion) {
		t.Error("the R3 minimum is wrong")
	}
}
