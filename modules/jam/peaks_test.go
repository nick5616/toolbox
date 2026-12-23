package jam

import (
	"os"
	"path/filepath"
	"testing"
)

// The thumbnail follows the recording: a silent half and a loud half differ.
func TestPeaksFollowTheRecording(t *testing.T) {
	const frames = 4000
	b := make([]byte, wavHeaderLen+frames*frameBytes)
	for i := frames / 2; i < frames; i++ {
		o := wavHeaderLen + i*frameBytes
		b[o+2], b[o+5] = 0x40, 0x40 // half scale, both channels
	}
	path := filepath.Join(t.TempDir(), "take.wav")
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := peaks(path, 10)
	if err != nil {
		t.Fatal(err)
	}
	if got[0] != 0 || got[4] != 0 || got[5] < 0.8 || got[9] < 0.8 {
		t.Fatalf("peaks = %v", got)
	}
}
