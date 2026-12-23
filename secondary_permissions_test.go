package main

import (
	"os"
	"regexp"
	"testing"
)

// Every window that isn't the main one states its permissions: without a list,
// Wails allows the camera, the microphone and MIDI in it (Windows).
func TestOtherWindowsDenyCameraMicAndMIDI(t *testing.T) {
	for _, f := range []string{"desktop/windows.go", "desktop/popup.go"} {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		n := len(regexp.MustCompile(`WebviewWindowOptions\{`).FindAll(b, -1))
		p := len(regexp.MustCompile(`Permissions:\s+secondaryPermissions\(\)`).FindAll(b, -1))
		w := len(regexp.MustCompile(`Windows:\s+secondaryWindows\(`).FindAll(b, -1))
		if n == 0 || p != n || w != n {
			t.Errorf("%s: %d windows, %d with permissions, %d with MIDI denied", f, n, p, w)
		}
	}
}
