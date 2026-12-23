package horizon

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestUploadsTakePiecesAndRefuseNonsense(t *testing.T) {
	s := &Service{m: &Module{cfg: Config{StateDir: t.TempDir()}}}
	if err := s.UploadPiece("../../etc", "AAAA"); err == nil {
		t.Fatal("a path got through as an upload id")
	}
	id, err := s.UploadStart()
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"abc", "def"} {
		if err := s.UploadPiece(id, base64.StdEncoding.EncodeToString([]byte(part))); err != nil {
			t.Fatal(err)
		}
	}
	dir, _ := s.m.uploadDir(id)
	if got, _ := os.ReadFile(filepath.Join(dir, pictureName)); string(got) != "abcdef" {
		t.Fatalf("pieces came out as %q", got)
	}
	if err := s.UploadFrame(id, maxFrames, "AAAA"); err == nil {
		t.Fatal("an endless video was accepted")
	}
	s.UploadCancel(id)
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("cancel left the upload behind")
	}
}

func TestOldUploadsAreSweptAway(t *testing.T) {
	s := &Service{m: &Module{cfg: Config{StateDir: t.TempDir()}}}
	old, err := s.UploadStart()
	if err != nil {
		t.Fatal(err)
	}
	dir, _ := s.m.uploadDir(old)
	then := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(dir, then, then); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UploadStart(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("an upload from two days ago is still there")
	}
}

func TestBuiltinSoundsAreWrittenOnce(t *testing.T) {
	s := &Service{m: &Module{cfg: Config{StateDir: t.TempDir()}}}
	first, err := s.Builtins()
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 4 {
		t.Fatalf("want four sounds, got %v", first)
	}
	for _, p := range first {
		if info, err := os.Stat(p); err != nil || info.Size() < 100_000 {
			t.Fatalf("%s is missing or empty", p)
		}
	}
	again, err := s.Builtins()
	if err != nil || len(again) != 4 || again[0] != first[0] {
		t.Fatalf("second ask gave %v, %v", again, err)
	}
}
