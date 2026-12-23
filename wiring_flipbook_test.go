package main

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFakeMediaArgsOnlyWhenSandboxed(t *testing.T) {
	fake := []string{"--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"}
	for _, c := range []struct {
		env       string
		sandboxed bool
		want      bool
	}{
		{"1", true, true},
		{"1", false, false}, // never in a real run
		{"", true, false},
		{"0", true, false},
		{"true", true, false},
	} {
		t.Setenv("TOOLBOX_FAKE_MEDIA", c.env)
		got := browserArgs(c.sandboxed)
		has := slices.Contains(got, fake[0]) && slices.Contains(got, fake[1])
		if has != c.want {
			t.Errorf("env %q sandboxed %v: args %v", c.env, c.sandboxed, got)
		}
		if !c.want && (slices.Contains(got, fake[0]) || slices.Contains(got, fake[1])) {
			t.Errorf("env %q sandboxed %v leaked a fake-media flag: %v", c.env, c.sandboxed, got)
		}
		if !slices.Contains(got, "--disable-backgrounding-occluded-windows") {
			t.Errorf("lost the occlusion flag: %v", got)
		}
	}
}

func TestMainWindowGetsCameraAndMicOnly(t *testing.T) {
	var o application.WebviewWindowOptions
	if len(o.Permissions) != 0 {
		t.Fatal("zero options carry permissions")
	}
	allowCameraAndMic(&o)
	if o.Permissions[application.PermissionCamera] != application.PermissionAllow ||
		o.Permissions[application.PermissionMicrophone] != application.PermissionAllow {
		t.Errorf("permissions %v", o.Permissions)
	}
	if len(o.Permissions) != 2 {
		t.Errorf("only camera and microphone are allowed: %v", o.Permissions)
	}
}

// Only main.go's main window calls allowCameraAndMic, and nothing in desktop/
// or api/ grants the camera, the microphone or MIDI. (Pop-outs and popups must
// deny them out loud: secondary_permissions_test.go.)
var grants = regexp.MustCompile(`Permission(Camera|Microphone):\s+application\.PermissionAllow|PermissionKind\(11\):\s+\S*Allow`)

func TestOnlyTheMainWindowSetsPermissions(t *testing.T) {
	for _, dir := range []string{"desktop", "api"} {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
				continue
			}
			b, err := os.ReadFile(filepath.Join(dir, e.Name()))
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(b), "allowCameraAndMic") || grants.Match(b) {
				t.Errorf("%s/%s grants a window the camera, the microphone or MIDI", dir, e.Name())
			}
		}
	}
	main, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(main), "allowCameraAndMic(") != 1 {
		t.Error("main.go must apply the permissions to exactly one window (the main one)")
	}
}
