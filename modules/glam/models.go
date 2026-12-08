package glam

import (
	"os"
	"path/filepath"

	"toolbox/core"
)

// The face models (SPEC §0.4; pinned in spike S1, DECISIONS 2026-12-07).
// Both are MediaPipe Tasks models (Apache-2.0) run by @mediapipe/tasks-vision
// in the webview; Go only downloads, verifies and serves them.

// ModelPreset is the pack component's preset name (both files).
const ModelPreset = "glam-faces"

// ModelFile is one pinned model file.
type ModelFile struct {
	Key    string // "face" | "parts"
	File   string
	URL    string
	SHA256 string
	Bytes  int64
}

// Models are the pinned files, in download order.
var Models = []ModelFile{
	{
		Key: "face", File: "face_landmarker.task",
		URL:    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
		SHA256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
		Bytes:  3_758_596,
	},
	{
		Key: "parts", File: "selfie_multiclass_256x256.tflite",
		URL:    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite",
		SHA256: "c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0",
		Bytes:  16_371_837,
	},
}

var _ core.ModelProvider = (*Module)(nil)

// ModelDir is <models>/glam ("" without a models dir).
func (m *Module) ModelDir() string {
	if m.cfg.ModelsDir == "" {
		return ""
	}
	return filepath.Join(m.cfg.ModelsDir, "glam")
}

// ModelPath is a model file's path ("" without a models dir).
func (m *Module) ModelPath(f ModelFile) string {
	if d := m.ModelDir(); d != "" {
		return filepath.Join(d, f.File)
	}
	return ""
}

// ModelPresent implements core.ModelProvider (size check, no hashing).
func (m *Module) ModelPresent(preset string) bool {
	if preset != ModelPreset || m.ModelDir() == "" {
		return false
	}
	for _, f := range Models {
		fi, err := os.Stat(m.ModelPath(f))
		if err != nil || !fi.Mode().IsRegular() || fi.Size() != f.Bytes {
			return false
		}
	}
	return true
}

// RemoveModel implements core.ModelProvider.
func (m *Module) RemoveModel(preset string) error {
	if preset != ModelPreset || m.ModelDir() == "" {
		return nil
	}
	for _, f := range Models {
		if err := os.Remove(m.ModelPath(f)); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}
