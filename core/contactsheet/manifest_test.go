package contactsheet

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStemOf(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"DSC09967.ARW", "DSC09967"},
		{"IMG_0001.jpeg", "IMG_0001"},
		{"no extension", "no extension"},
		{"Frame 12", "Frame 12"},
		{".hidden", ".hidden"},
		{"trailing.", "trailing."},
		{"a.b c", "a.b c"},
		{"name.toolongext", "name.toolongext"},
	} {
		if got := StemOf(tc.in); got != tc.want {
			t.Errorf("StemOf(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestWriteReadLookup(t *testing.T) {
	dir := t.TempDir()
	m := Manifest{Source: "/x/sheet.pdf", Mode: ModePDFPictures, Pages: 1, Cells: []Cell{
		{N: 1, Page: 1, Row: 1, Col: 1, Caption: "DSC00001.ARW", Stem: "DSC00001", File: "DSC00001.jpg"},
		{N: 2, Page: 1, Row: 1, Col: 2, Skipped: "excluded"},
	}}
	if err := Write(dir, m); err != nil {
		t.Fatal(err)
	}
	got, err := Read(dir)
	if err != nil || got.Version != ManifestVersion || len(got.Cells) != 2 || got.Overlays == nil {
		t.Fatalf("Read = %+v, %v", got, err)
	}
	pic := filepath.Join(dir, "DSC00001.jpg")
	if err := os.WriteFile(pic, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	c, _, ok := Lookup(filepath.Join(dir, "dsc00001.JPG"))
	if !ok || c.N != 1 {
		t.Fatalf("Lookup = %+v %v", c, ok)
	}
	if CameraName(pic) != "DSC00001.ARW" {
		t.Fatalf("CameraName = %q", CameraName(pic))
	}
	if CameraName(filepath.Join(t.TempDir(), "a.jpg")) != "a.jpg" {
		t.Fatal("CameraName without manifest")
	}
}
