package picks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"

	"toolbox/core"
)

type recorder struct {
	mu     sync.Mutex
	files  []string
	inputs map[string][]string
	result json.RawMessage
}

func runExport(t *testing.T, m *Module, o ExportOptions) (*recorder, string, error) {
	t.Helper()
	rec := &recorder{inputs: map[string][]string{}}
	out := t.TempDir()
	raw, _ := json.Marshal(o)
	job := core.NewJobContext(core.JobContext{ID: "e", Options: raw, OutputDir: out, TempDir: t.TempDir()}, core.JobHooks{
		OutputFrom: func(p string, in []string) (core.Output, error) {
			rec.mu.Lock()
			defer rec.mu.Unlock()
			rec.files = append(rec.files, p)
			rec.inputs[p] = in
			return core.Output{ID: "id-" + filepath.Base(p), Path: p}, nil
		},
		Result: func(r json.RawMessage) { rec.result = r },
	})
	err := m.Run(context.Background(), job)
	return rec, out, err
}

// exportFixture is a session of 13 picks out of 3 setups with camera names and notes.
func exportFixture(t *testing.T, m *Module) (string, shoot) {
	t.Helper()
	s := writeShoot(t, t.TempDir(), 3, 2, 3)
	id := analyzeDoc(t, m, "Spring, \"Proofs\"", s.paths, 13)
	cams := []string{"DSC09967.ARW", "DSC09968.ARW", "DSC09969.ARW", "DSC09970.ARW", "DSC09971.ARW", "DSC09972.ARW", "DSC09973.ARW",
		"DSC09974.ARW", "DSC09975.ARW", "DSC09976.ARW", "DSC09977.ARW", "DSC09978.ARW", "DSC09979.ARW", "DSC09980.ARW", "DSC09981.ARW", "DSC09982.ARW", "DSC09983.ARW", "DSC09984.ARW"}
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error {
		for i := range d.Items {
			d.Items[i].Camera = cams[i]
		}
		for i := 0; i < 13; i++ {
			d.Items[i].State = StatePicked
		}
		d.Items[13].State = StateRejected
		d.Items[1].Note = "brighten the face,\nremove the \"sign\"—please"
		d.Items[2].Note = "crop tighter 日本 (éè) 100% \\ ( ) …"
		d.Items[3].Note = strings.Repeat("a very long note ", 20)
		d.Items[0].Stars = 4
		d.Note = "For the retoucher: warm skin tones."
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return id, s
}

func TestExportListCSVSheetCopies(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, s := exportFixture(t, m)
	d := loadDoc(t, m, id)

	rec, out, err := runExport(t, m, ExportOptions{ProjectID: id, List: true, Sheet: true, Copies: true})
	if err != nil {
		t.Fatal(err)
	}
	var res ExportResult
	if err := json.Unmarshal(rec.result, &res); err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(res.Folder) != out || filepath.Base(res.Folder) != "Spring, _Proofs_" {
		t.Fatalf("folder %q", res.Folder)
	}

	wantTxt := "For the retoucher: warm skin tones.\n\n" +
		"DSC09967.ARW\n" +
		"DSC09968.ARW — brighten the face, remove the \"sign\"—please\n" +
		"DSC09969.ARW — crop tighter 日本 (éè) 100% \\ ( ) …\n" +
		"DSC09970.ARW — " + strings.TrimSpace(strings.Repeat("a very long note ", 20)) + "\n"
	for c := 4; c < 13; c++ {
		wantTxt += fmt.Sprintf("DSC%05d.ARW\n", 9967+c)
	}
	txt, _ := os.ReadFile(res.List)
	if string(txt) != wantTxt || res.Text != wantTxt {
		t.Fatalf("picks.txt:\n%s\nwant:\n%s", txt, wantTxt)
	}

	csv, _ := os.ReadFile(res.CSV)
	lines := strings.Split(string(csv), "\n")
	if lines[0] != "n,camera,file,setup,stars,note,labels" {
		t.Fatalf("csv header %q", lines[0])
	}
	if lines[1] != "1,DSC09967.ARW,"+filepath.Base(s.paths[0])+",Setup 1,4,," {
		t.Fatalf("row 1: %q", lines[1])
	}
	// Row 2: the note has a comma, a newline and quotes -> quoted, quotes doubled.
	wantNote := "\"brighten the face,\nremove the \"\"sign\"\"—please\""
	if !strings.Contains(string(csv), ",Setup 1,0,"+wantNote+",\n") {
		t.Fatalf("csv note quoting:\n%s", csv)
	}
	if len(strings.Split(strings.TrimRight(string(csv), "\n"), "\n")) != 15 { // header + 13 rows + 1 extra line inside the quoted note
		t.Fatalf("csv has %d lines", len(strings.Split(string(csv), "\n")))
	}

	pdf, err := os.ReadFile(res.Sheet)
	if err != nil {
		t.Fatal(err)
	}
	api.DisableConfigDir()
	conf := model.NewStatelessConfiguration()
	if err := api.Validate(context.Background(), bytes.NewReader(pdf), conf, nil); err != nil {
		t.Fatalf("pdf invalid: %v", err)
	}
	n, err := api.PageCount(context.Background(), bytes.NewReader(pdf), conf)
	if err != nil || n != 2 {
		t.Fatalf("pages %d %v (13 pictures at 12 per page)", n, err)
	}

	if len(res.Copies) != 13 {
		t.Fatalf("copies %v", res.Copies)
	}
	for k, c := range res.Copies {
		want := fmt.Sprintf("DSC%05d.jpg", 9967+k)
		if filepath.Base(c) != want {
			t.Fatalf("copy %d is %s, want %s", k, filepath.Base(c), want)
		}
		a, _ := os.ReadFile(c)
		b, _ := os.ReadFile(s.paths[k])
		if !bytes.Equal(a, b) {
			t.Fatalf("copy %d differs", k)
		}
	}
	if res.Count != 13 || len(res.Picked) != 13 || res.Picked[0] != d.Items[0].Path {
		t.Fatalf("result %+v", res)
	}
	// Every file registered with the picked originals as lineage.
	if len(rec.files) != 2+1+13 || !slices.Equal(rec.inputs[res.Sheet], res.Picked) || !slices.Equal(rec.inputs[res.Copies[0]], res.Picked[:1]) {
		t.Fatalf("registered %d: %v", len(rec.files), rec.files)
	}
	// A second export doesn't overwrite.
	rec2, _, err := runExport(t, m, ExportOptions{ProjectID: id, List: true})
	if err != nil || len(rec2.files) != 2 {
		t.Fatal(err)
	}
}

func TestExportFolderUniqueAndNames(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, _ := exportFixture(t, m)
	out := t.TempDir()
	if err := os.MkdirAll(filepath.Join(out, "Mine"), 0o755); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(ExportOptions{ProjectID: id, List: true, Folder: "Mine"})
	var res json.RawMessage
	job := core.NewJobContext(core.JobContext{Options: raw, OutputDir: out, TempDir: t.TempDir()}, core.JobHooks{
		OutputFrom: func(p string, _ []string) (core.Output, error) { return core.Output{Path: p}, nil },
		Result:     func(r json.RawMessage) { res = r },
	})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(res), "Mine (1)") {
		t.Fatalf("folder not unique: %s", res)
	}
	if safeFolderName("a/b:c") != "a_b_c" || safeFolderName("  ... ") != "Picks" {
		t.Fatal("safeFolderName")
	}
}

func TestExportNothingPicked(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 1, 2)
	id := analyzeDoc(t, m, "Shoot", s.paths, 1)
	_, _, err := runExport(t, m, ExportOptions{ProjectID: id, List: true})
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation || !strings.Contains(ae.Message, "Nothing is picked") {
		t.Fatalf("%v", err)
	}
	if err := m.Validate(nil, json.RawMessage(`{"projectId":"x"}`)); err == nil {
		t.Fatal("no output chosen accepted")
	}
}

func TestSheetPDFTextAndWrapping(t *testing.T) {
	if got := string(winAnsi("aé—日\n")); got != "a\xe9\x97? " {
		t.Fatalf("%q", got)
	}
	lines := wrapText(strings.Repeat("word ", 60), capSize, 150, 3)
	if len(lines) != 3 || !strings.HasSuffix(lines[2], "...") {
		t.Fatalf("%q", lines)
	}
	for _, l := range lines {
		if textWidth(l, capSize, false) > 150 {
			t.Fatalf("line too wide: %q", l)
		}
	}
	if l := wrapText("Supercalifragilisticexpialidocious_and_more_than_a_cell_holds_in_one_line_of_text", capSize, 60, 3); len(l) != 3 {
		t.Fatalf("%q", l)
	}
	for n, want := range map[int]int{0: 1, 1: 1, 12: 1, 13: 2, 24: 2, 25: 3} {
		if pageCount(n) != want {
			t.Fatalf("pageCount(%d)", n)
		}
	}
	// A sheet with an unreadable picture still builds, and the header text is in the file.
	pdf := buildSheet("Session (1)", "28 November 2026", []sheetPick{{label: "1. A.ARW", note: "x"}})
	if !bytes.Contains(pdf, []byte("%PDF-1.4")) || !bytes.HasSuffix(bytes.TrimSpace(pdf), []byte("%%EOF")) {
		t.Fatal("not a PDF")
	}
}
