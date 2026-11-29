package main

// Phase 22 (Flipbook): the module, and the two places the camera and
// microphone are decided (SPEC §0.2, §7.3, §7.4). Only the main window may
// ask for them (Flipbook's in-app button is the gate; the OS permission still
// applies); pop-outs and the popup keep Wails' defaults.

import (
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/modules/flipbook"
)

func newFlipbookModule(db core.ProjectStore, projectsDir string, mediaURL func(string) (string, error), depSvc *deps.Service) *flipbook.Module {
	return flipbook.New(flipbook.Deps{
		Store: db, ProjectsDir: filepath.Clean(projectsDir),
		// Only fixed OS privacy-settings URIs ever reach this (PrivacyURI).
		OpenURI:  func(uri string) error { return application.Get().Browser.OpenURL(uri) },
		MediaURL: mediaURL,
		// Called on user actions (export, video import), never at boot: the
		// known state decides "missing" without a version check.
		Tool: func(id string) (string, error) {
			if depSvc == nil || !depReady(depSvc, id) {
				return "", core.ErrDependencyMissing(id, "Install the Media pack from Settings")
			}
			return depSvc.Resolve(id)
		},
	})
}

// allowCameraAndMic gives the window the camera and microphone permissions.
// Call it on the main window's options only.
func allowCameraAndMic(o *application.WebviewWindowOptions) {
	o.Permissions = map[application.PermissionType]application.Permission{
		application.PermissionCamera:     application.PermissionAllow,
		application.PermissionMicrophone: application.PermissionAllow,
	}
}

// fakeMediaArgs makes Chromium supply a synthetic camera (a moving test
// pattern) and microphone (a beep) and skip its prompt, so real-app checks of
// Shoot mode never open real hardware. Dev only: it needs TOOLBOX_FAKE_MEDIA=1
// and a sandboxed run (as TOOLBOX_DEVTOOLS_PORT does).
func fakeMediaArgs(sandboxed bool) []string {
	if !sandboxed || os.Getenv("TOOLBOX_FAKE_MEDIA") != "1" {
		return nil
	}
	return []string{"--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"}
}
