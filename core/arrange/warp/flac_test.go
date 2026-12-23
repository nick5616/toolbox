package warp

import (
	"os/exec"
	"path/filepath"
	"testing"
)

// asWAV decodes a cached copy (16-bit FLAC) for the tests' WAV reader.
func asWAV(t *testing.T, path string) string {
	t.Helper()
	out := filepath.Join(t.TempDir(), "out.wav")
	if b, err := exec.Command("ffmpeg", "-nostdin", "-v", "error", "-y", "-i", path, "-c:a", "pcm_f32le", "-f", "wav", out).CombinedOutput(); err != nil {
		t.Fatalf("decode %s: %v %s", path, err, b)
	}
	return out
}
