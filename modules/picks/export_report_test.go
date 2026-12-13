package picks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"toolbox/modules/picks/fixture"
)

func TestExportReportOnly(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, _ := shootSession(t, m, 9, 3)
	e := &evs{}
	for i := range 5 {
		e.add(1, i, 1, int64(i)*1000)
	}
	e.add(4, 1, 1, 9000) // not good enough: ignored
	setFunnel(t, m, id, funnelOf(e))

	// Nothing is picked and only the report is asked for: it works.
	rec, out, err := runExport(t, m, ExportOptions{ProjectID: id, Report: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.files) != 2 {
		t.Fatalf("outputs: %v", rec.files)
	}
	md, csvPath := rec.files[0], rec.files[1]
	if filepath.Dir(md) != filepath.Dir(csvPath) || !strings.HasPrefix(md, out) {
		t.Fatalf("not in the export folder under the output dir: %v", rec.files)
	}
	if !regexp.MustCompile(`^Report \d{4}-\d\d-\d\d\.md$`).MatchString(filepath.Base(md)) ||
		!regexp.MustCompile(`^Report \d{4}-\d\d-\d\d\.csv$`).MatchString(filepath.Base(csvPath)) {
		t.Fatalf("names: %v", rec.files)
	}
	raw, err := os.ReadFile(md)
	if err != nil || !strings.HasPrefix(string(raw), "# Rounds report: Shoot\n") || !strings.Contains(string(raw), "5 of 9") {
		t.Fatalf("markdown: %q %v", raw, err)
	}
	if raw, err := os.ReadFile(csvPath); err != nil || !strings.HasPrefix(string(raw), "set,key,first,last,") {
		t.Fatalf("csv: %q %v", raw, err)
	}
	var res ExportResult
	if err := json.Unmarshal(rec.result, &res); err != nil {
		t.Fatal(err)
	}
	if res.Report != md || res.ReportCSV != csvPath || res.List != "" || res.Sheet != "" || res.Count != 0 {
		t.Fatalf("result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(res.Folder, "picks.txt")); err == nil {
		t.Fatal("report-only export wrote picks.txt")
	}

	// The list still needs picks, with or without the report.
	if _, _, err := runExport(t, m, ExportOptions{ProjectID: id, List: true, Report: true}); err == nil {
		t.Fatal("list with no picks accepted")
	}
	if _, _, err := runExport(t, m, ExportOptions{ProjectID: id, List: true}); err == nil {
		t.Fatal("list with no picks accepted")
	}
}

func TestExportReportWithListAndUniqueNames(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, _ := shootSession(t, m, 6, 2)
	e := &evs{}
	e.add(1, 0, 1, 0)
	e.add(1, 1, 1, 1000)
	e.add(2, 0, 1, 1500)
	e.add(4, 0, 1, 2000)
	setFunnel(t, m, id, funnelOf(e))
	if _, err := svc(m).FinishRounds(id); err != nil {
		t.Fatal(err)
	}
	rec, _, err := runExport(t, m, ExportOptions{ProjectID: id, List: true, Report: true})
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, f := range rec.files {
		names = append(names, filepath.Base(f))
	}
	joined := strings.Join(names, "|")
	if !strings.Contains(joined, "picks.txt") || !strings.Contains(joined, "picks.csv") || !strings.Contains(joined, "Report ") {
		t.Fatalf("files: %v", names)
	}
	// A finished report says so.
	var res ExportResult
	_ = json.Unmarshal(rec.result, &res)
	raw, _ := os.ReadFile(res.Report)
	if !strings.Contains(string(raw), "You picked 1 from 6 in 4 rounds") {
		t.Fatalf("markdown: %s", raw)
	}
	// A report with no funnel at all still exports.
	id2, _ := shootSession(t, m, 4, 2)
	if _, _, err := runExport(t, m, ExportOptions{ProjectID: id2, Report: true}); err != nil {
		t.Fatal(err)
	}
	if err := (ExportOptions{ProjectID: id, Report: true}).Validate(); err != nil {
		t.Fatalf("report alone must validate: %v", err)
	}
}

func TestRegroupClearsVisited2(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 1, 3)
	id := analyzeDoc(t, m, "Shoot", s.paths, 3)
	f := funnelOf(&evs{})
	f.Visited2 = []int{0, 1}
	setFunnel(t, m, id, f)
	runAnalysis(t, m, id, true)
	d := loadDoc(t, m, id)
	if d.Funnel == nil || len(d.Funnel.Visited2) != 0 {
		t.Fatalf("visited2 after regroup: %+v", d.Funnel)
	}
	// Votes survive.
	f = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 0, V: 1, T: 1}}})
	f.Visited2 = []int{1}
	setFunnel(t, m, id, f)
	runAnalysis(t, m, id, true)
	if d := loadDoc(t, m, id); len(d.Funnel.Events) != 1 || len(d.Funnel.Visited2) != 0 {
		t.Fatalf("funnel after regroup: %+v", d.Funnel)
	}
}

func TestFixtureGenerator(t *testing.T) {
	dir := t.TempDir()
	photos, err := fixture.Write(dir, fixture.Spec{N: 40, Sets: 5, Seed: 3, LongSide: 60})
	if err != nil {
		t.Fatal(err)
	}
	if len(photos) != 40 {
		t.Fatalf("photos: %d", len(photos))
	}
	again, _ := fixture.Write(t.TempDir(), fixture.Spec{N: 40, Sets: 5, Seed: 3, LongSide: 60})
	var portrait, landscape, rotated int
	sets := map[int]bool{}
	last := -1
	for i, p := range photos {
		if base := filepath.Base(p.Path); !regexp.MustCompile(`^DSC0\d{4}\.JPG$`).MatchString(base) {
			t.Fatalf("name %s", base)
		}
		if p.Set < last {
			t.Fatalf("sets out of shooting order at %d", i)
		}
		last = p.Set
		sets[p.Set] = true
		if p.H > p.W {
			portrait++
		} else {
			landscape++
		}
		if p.Orient != 1 {
			rotated++
		}
		if again[i].Set != p.Set || again[i].Orient != p.Orient || again[i].W != p.W {
			t.Fatalf("not deterministic at %d", i)
		}
	}
	if len(sets) != 5 || portrait == 0 || landscape == 0 || rotated == 0 {
		t.Fatalf("mix: sets %d portrait %d landscape %d rotated %d", len(sets), portrait, landscape, rotated)
	}
}
