package main

// Phase 23 (Proofs to picks): the Contact Sheet Splitter, the Watermark
// Remover and Picks. Their engine hooks (OCR, inpainting, image vectors,
// faces) are built here so the modules never import each other.

import (
	"path/filepath"

	"toolbox/core"
	"toolbox/core/pdfium"
	"toolbox/core/store"
	"toolbox/modules/picks"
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
	Resolve     func(depID string) (string, error)
}

func newProofsModules(c proofsConfig) proofsModules {
	return proofsModules{
		split: sheetsplit.New(sheetsplit.Deps{PDF: c.PDF, TmpDir: filepath.Join(c.Paths.TmpDir, "sheet-split")}),
		unwm: unwatermark.New(unwatermark.Deps{
			Dir: filepath.Join(c.Paths.SupportDir, "watermarks"), TmpDir: filepath.Join(c.Paths.TmpDir, "unwatermark"),
			Resolve: c.Resolve,
		}),
		picks: picks.New(picks.Deps{Store: c.DB, ProjectsDir: c.ProjectsDir}),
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
