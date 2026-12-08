package main

// Phase 25 (Glam): the module and its service. Glam needs no AI engine: faces
// are found in the webview (MediaPipe Tasks), and looks render on the
// editor's engine through the render broker.

import (
	"path/filepath"

	"toolbox/core"
	"toolbox/core/viz"
	"toolbox/modules/glam"
)

func newGlamModule(p core.Paths, broker *viz.RenderBroker, mediaURL func(string) (string, error), resolve func(string) (string, error), libraryDir func() string, outputs core.OutputStore) *glam.Module {
	return glam.New(glam.Config{
		Broker: broker, MediaURL: mediaURL, Resolve: resolve,
		ModelsDir: p.ModelsDir, CacheDir: filepath.Join(p.CacheDir, "glam"),
		LooksFile:  filepath.Join(p.SupportDir, "glam", "looks.json"),
		LibraryDir: libraryDir, Outputs: outputs,
	})
}
