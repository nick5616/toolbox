package main

// Phase 23 (Proofs to picks): the Contact Sheet Splitter, the Watermark
// Remover and Picks. Their engine hooks (OCR, inpainting, image vectors,
// faces) are built here so the modules never import each other.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/pdfium"
	"toolbox/core/sidecar"
	"toolbox/core/store"
	"toolbox/modules/eraser"
	"toolbox/modules/mediaindex"
	"toolbox/modules/picks"
	"toolbox/modules/redact"
	"toolbox/modules/sheetsplit"
	"toolbox/modules/unwatermark"
)

type proofsModules struct {
	split *sheetsplit.Module
	unwm  *unwatermark.Module
	picks *picks.Module
}

type proofsConfig struct {
	DB          *store.DB
	Paths       core.Paths
	ProjectsDir string
	PDF         *pdfium.Renderer
	Deps        *deps.Service // nil in tests: every engine hook reports not ready
	Engine      sidecar.Caller
	Eraser      *eraser.Module
	Redact      *redact.Module
	// SearchModel reports whether the Smart search model is installed.
	SearchModel func() bool
}

func newProofsModules(c proofsConfig) proofsModules {
	engineReady := func() bool { return c.Deps != nil && c.Engine != nil && depReady(c.Deps, sidecar.DepID) }
	resolve := func(id string) (string, error) {
		if c.Deps == nil {
			return "", core.ErrDependencyMissing(id, "")
		}
		return c.Deps.Resolve(id)
	}
	h := proofsHooks{c: c}
	return proofsModules{
		split: sheetsplit.New(sheetsplit.Deps{
			PDF: c.PDF, TmpDir: filepath.Join(c.Paths.TmpDir, "sheet-split"),
			OCR: h.ocr, OCRReady: engineReady,
		}),
		unwm: unwatermark.New(unwatermark.Deps{
			Dir: filepath.Join(c.Paths.SupportDir, "watermarks"), TmpDir: filepath.Join(c.Paths.TmpDir, "unwatermark"),
			Resolve: resolve, Inpaint: h.inpaint,
			InpaintReady: func() bool {
				if !engineReady() || c.Eraser == nil {
					return false
				}
				_, ok := c.Eraser.ModelPath(string(eraser.ModelBest))
				return ok
			},
		}),
		picks: picks.New(picks.Deps{
			Store: c.DB, ProjectsDir: c.ProjectsDir,
			Embed: h.embed,
			EmbedReady: func() bool {
				return engineReady() && c.SearchModel != nil && c.SearchModel()
			},
			Faces: h.faces,
			FacesReady: func() bool {
				if !engineReady() || c.Redact == nil {
					return false
				}
				_, ok := c.Redact.FaceModelPath()
				return ok
			},
		}),
	}
}

func (p proofsModules) register(reg *core.Registry) error {
	if err := sheetsplit.Register(reg, p.split); err != nil {
		return err
	}
	if err := unwatermark.Register(reg, p.unwm); err != nil {
		return err
	}
	return picks.Register(reg, p.picks)
}

type proofsHooks struct{ c proofsConfig }

// ocr reads one picture's text with the engine's bundled OCR models.
func (h proofsHooks) ocr(ctx context.Context, imagePath string) (string, error) {
	if h.c.Engine == nil {
		return "", core.Errorf(core.CodeNotImplemented, "The AI engine isn't available")
	}
	dir, err := os.MkdirTemp(filepath.Join(h.c.Paths.TmpDir), "sheet-ocr-")
	if err != nil {
		return "", fmt.Errorf("ocr scratch dir: %w", err)
	}
	defer os.RemoveAll(dir)
	raw, err := h.c.Engine.Call(ctx, "ocr.image", map[string]any{
		"input": imagePath, "outputDir": dir, "baseName": "caption", "output": "text",
		"det": nil, "rec": nil, "modelDir": filepath.Join(h.c.Paths.ModelsDir, "ocr"),
	}, func(sidecar.Event) {})
	if err != nil {
		return "", err
	}
	var res struct {
		Lines   int    `json:"lines"`
		Output  string `json:"output"`
		Preview string `json:"preview"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return "", fmt.Errorf("unreadable ocr result: %w", err)
	}
	if res.Lines == 0 {
		return "", nil
	}
	if res.Output != "" {
		if b, err := os.ReadFile(res.Output); err == nil {
			return strings.TrimSpace(string(b)), nil
		}
	}
	return strings.TrimSpace(res.Preview), nil
}

// inpaint fills mask in image with LaMa and returns the written file.
func (h proofsHooks) inpaint(ctx context.Context, image, mask, outDir string) (string, error) {
	if h.c.Engine == nil || h.c.Eraser == nil {
		return "", core.Errorf(core.CodeNotImplemented, "The AI engine isn't available")
	}
	model, ok := h.c.Eraser.ModelPath(string(eraser.ModelBest))
	if !ok {
		return "", core.ErrDependencyMissing("inpaint", "Install the Image pack to fill solid logos")
	}
	raw, err := h.c.Engine.Call(ctx, "eraser.inpaint", map[string]any{
		"path": image, "mask": mask, "out": outDir, "model": string(eraser.ModelBest), "modelPath": model,
	}, func(sidecar.Event) {})
	if err != nil {
		return "", err
	}
	var res struct {
		Output string `json:"output"`
	}
	if err := json.Unmarshal(raw, &res); err != nil || res.Output == "" {
		return "", core.Errorf(core.CodeInternal, "The AI engine returned an unreadable result")
	}
	return res.Output, nil
}

// embed returns SigLIP 2 vectors for pictures (64 per engine call).
func (h proofsHooks) embed(ctx context.Context, paths []string) ([][]float32, error) {
	dir := mediaindex.ModelInfo(h.c.Paths.ModelsDir).Dir
	out := make([][]float32, 0, len(paths))
	for i := 0; i < len(paths); i += 64 {
		v, err := mediaindex.EmbedImages(ctx, h.c.Engine, dir, paths[i:min(i+64, len(paths))])
		if err != nil {
			return nil, err
		}
		out = append(out, v...)
	}
	return out, nil
}

// faces finds face boxes (normalised 0..1) with YuNet.
func (h proofsHooks) faces(ctx context.Context, path string) ([]picks.Rect, error) {
	if h.c.Engine == nil || h.c.Redact == nil {
		return nil, core.Errorf(core.CodeNotImplemented, "The AI engine isn't available")
	}
	model, ok := h.c.Redact.FaceModelPath()
	if !ok {
		return nil, core.ErrDependencyMissing("face-detect", "")
	}
	raw, err := h.c.Engine.Call(ctx, "redact.detect_image", map[string]any{
		"path": path, "faces": true, "plates": false, "sensitivity": "normal", "faceModel": model,
	}, func(sidecar.Event) {})
	if err != nil {
		return nil, err
	}
	var res struct {
		Width  float64 `json:"width"`
		Height float64 `json:"height"`
		Boxes  []struct {
			X, Y, W, H float64
			Kind       string
		} `json:"boxes"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, fmt.Errorf("unreadable face result: %w", err)
	}
	out := []picks.Rect{}
	if res.Width <= 0 || res.Height <= 0 {
		return out, nil
	}
	for _, b := range res.Boxes {
		if b.Kind != "" && b.Kind != "face" {
			continue
		}
		out = append(out, picks.Rect{X: b.X / res.Width, Y: b.Y / res.Height, W: b.W / res.Width, H: b.H / res.Height})
	}
	return out, nil
}
