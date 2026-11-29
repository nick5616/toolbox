package picks

import (
	"context"
	"encoding/json"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/pdfium"
)

// The sheet renders and its text layer carries the header, camera names and notes.
func TestSheetRendersWithText(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, _ := exportFixture(t, m)
	rec, _, err := runExport(t, m, ExportOptions{ProjectID: id, Sheet: true})
	if err != nil {
		t.Fatal(err)
	}
	var res ExportResult
	if err := json.Unmarshal(rec.result, &res); err != nil {
		t.Fatal(err)
	}
	pdf, err := os.ReadFile(res.Sheet)
	if err != nil {
		t.Fatal(err)
	}
	r := pdfium.New(t.TempDir())
	defer r.Close()
	ctx := context.Background()
	text, err := r.PageText(ctx, pdf, "", 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Spring", "Page 1 of 2", "1. DSC09967.ARW", "2. DSC09968.ARW", "brighten the face", "12. DSC09978.ARW"} {
		if !strings.Contains(text, want) {
			t.Fatalf("page 1 text lacks %q:\n%s", want, text)
		}
	}
	text2, err := r.PageText(ctx, pdf, "", 2)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text2, "13. DSC09979.ARW") || !strings.Contains(text2, "Page 2 of 2") {
		t.Fatalf("page 2: %s", text2)
	}
	img, err := r.RenderWidth(ctx, pdf, "", 1, 800)
	if err != nil {
		t.Fatal(err)
	}
	if dir := os.Getenv("PICKS_SHEET_PNG"); dir != "" { // look at it by hand
		f, err := os.Create(filepath.Join(dir, "sheet.png"))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if err := png.Encode(f, img); err != nil {
			t.Fatal(err)
		}
	}
}
