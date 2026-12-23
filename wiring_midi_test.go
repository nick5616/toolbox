package main

import (
	"os"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestMainWindowAllowsMIDIAndNothingElse(t *testing.T) {
	var o application.WebviewWindowOptions
	allowCameraAndMic(&o)
	allowMIDI(&o)
	if o.Windows.Permissions[webview2PermissionMIDI] != application.CoreWebView2PermissionStateAllow || len(o.Windows.Permissions) != 1 {
		t.Errorf("windows permissions %v", o.Windows.Permissions)
	}
	if len(o.Permissions) != 2 {
		t.Errorf("MIDI must not widen the camera and microphone set: %v", o.Permissions)
	}
}

// Only main.go's main window asks for it.
func TestOnlyTheMainWindowAllowsMIDI(t *testing.T) {
	main, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(main), "allowMIDI(") != 1 {
		t.Error("main.go must allow MIDI on exactly one window (the main one)")
	}
}
