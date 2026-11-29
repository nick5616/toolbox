// Command gen writes the Phase 23 synthetic contact sheets into a folder for
// manual and UI QA (never into the repo):
//
//	go run ./core/contactsheet/fixture/gen .dev/fixtures/contactsheet
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image/png"
	"os"
	"path/filepath"

	"toolbox/core/contactsheet/fixture"
	"toolbox/core/pdfium"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: gen <out dir>")
		os.Exit(2)
	}
	if err := run(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	ctx := context.Background()
	pdf, truth := fixture.SheetPDF(fixture.SheetOptions{LogoOpacity: 0.35})
	if err := os.WriteFile(filepath.Join(dir, "grid4x4.pdf"), pdf, 0o644); err != nil {
		return err
	}
	r := pdfium.New(filepath.Join(dir, ".pdfium-cache"))
	defer r.Close()
	pages, err := fixture.RenderPages(ctx, r, pdf, 150)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, "grid4x4-flat.pdf"), fixture.FlatPDF(pages), 0o644); err != nil {
		return err
	}
	hi, err := fixture.RenderPages(ctx, r, pdf, 200)
	if err != nil {
		return err
	}
	scan, _ := fixture.Scan(hi[0], 1.2, 7)
	if err := os.WriteFile(filepath.Join(dir, "scan.jpg"), fixture.JPEG(scan, 80), 0o644); err != nil {
		return err
	}
	irr, boxes := fixture.Irregular()
	f, err := os.Create(filepath.Join(dir, "irregular.png"))
	if err != nil {
		return err
	}
	if err := png.Encode(f, irr); err != nil {
		f.Close()
		return err
	}
	f.Close()
	b, _ := json.MarshalIndent(map[string]any{"grid4x4": truth, "irregular": boxes}, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, "expected.json"), b, 0o644); err != nil {
		return err
	}
	_ = os.RemoveAll(filepath.Join(dir, ".pdfium-cache"))
	fmt.Println("wrote", dir)
	return nil
}
