package crate

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

// packFixture makes a folder with nested and hidden files plus a loose file.
func packFixture(t *testing.T) (proj, loose string) {
	root := t.TempDir()
	proj = filepath.Join(root, "proj")
	write(t, filepath.Join(proj, "a.txt"), []byte("alpha"))
	write(t, filepath.Join(proj, "sub", "b.bin"), []byte(pseudo(70_000)))
	write(t, filepath.Join(proj, ".hidden"), []byte("secret"))
	write(t, filepath.Join(proj, "sub", ".git", "config"), []byte("x"))
	if err := os.MkdirAll(filepath.Join(proj, "emptydir"), 0o755); err != nil {
		t.Fatal(err)
	}
	loose = write(t, filepath.Join(root, "loose.txt"), []byte("loose"))
	if err := os.Symlink(filepath.Join(proj, "a.txt"), filepath.Join(proj, "link.txt")); err != nil {
		t.Logf("symlinks unavailable here: %v", err)
	}
	return proj, loose
}

func wantPacked() map[string]string {
	return map[string]string{
		"proj/a.txt": "alpha", "proj/sub/b.bin": pseudo(70_000), "loose.txt": "loose",
	}
}

func readZip(t *testing.T, p string) (files map[string]string, names []string) {
	t.Helper()
	zr, err := zip.OpenReader(p)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	files = map[string]string{}
	for _, f := range zr.File {
		names = append(names, f.Name)
		if strings.HasSuffix(f.Name, "/") {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(rc)
		rc.Close()
		files[f.Name] = string(b)
	}
	return
}

func readTarGz(t *testing.T, p string) (files map[string]string, names []string) {
	t.Helper()
	raw, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	files = map[string]string{}
	for {
		h, err := tr.Next()
		if err != nil {
			break
		}
		names = append(names, h.Name)
		if h.Typeflag == tar.TypeReg {
			b, _ := io.ReadAll(tr)
			files[h.Name] = string(b)
		}
	}
	return
}

func TestPackZipAndTarGz(t *testing.T) {
	proj, loose := packFixture(t)
	m := newModule()
	for _, tc := range []struct {
		format PackFormat
		ext    string
		read   func(*testing.T, string) (map[string]string, []string)
	}{{PackZip, ".zip", readZip}, {PackTarGz, ".tar.gz", readTarGz}} {
		t.Run(string(tc.format), func(t *testing.T) {
			o := DefaultOptions()
			o.Action, o.PackFormat, o.PackName = ActionPack, tc.format, "bundle"
			r, out, err := runJob(t, m, []string{proj, loose}, o)
			if err != nil {
				t.Fatal(err)
			}
			want := filepath.Join(out, "bundle"+tc.ext)
			if len(r.outs) != 1 || r.outs[0] != want {
				t.Fatalf("outputs = %v, want %s", r.outs, want)
			}
			if fmt.Sprint(r.outIn[0]) != fmt.Sprint([]string{proj, loose}) {
				t.Errorf("lineage = %v", r.outIn[0])
			}
			files, names := tc.read(t, want)
			for k, v := range wantPacked() {
				if files[k] != v {
					t.Errorf("%s differs or missing", k)
				}
			}
			if len(files) != 3 {
				t.Errorf("files = %v", names)
			}
			for _, n := range names {
				if strings.Contains(n, ".hidden") || strings.Contains(n, ".git") || strings.Contains(n, "link.txt") {
					t.Errorf("packed a hidden file or a link: %s", n)
				}
			}
			if !contains(names, "proj/") || !contains(names, "proj/emptydir/") || !contains(names, "proj/sub/") {
				t.Errorf("folders are not kept: %v", names)
			}
			if ents, _ := os.ReadDir(out); len(ents) != 1 {
				t.Errorf("leftovers in the output folder: %v", ents)
			}
			// the same name again is numbered, never overwritten
			out2 := out
			r2 := &rec{}
			if err := m.Run(context.Background(), r2.job([]string{proj, loose}, out2, o)); err != nil {
				t.Fatal(err)
			}
			if r2.outs[0] != filepath.Join(out, "bundle (2)"+tc.ext) {
				t.Errorf("second pack = %s", r2.outs[0])
			}
		})
	}
}

func TestPackRoundTripThroughExtract(t *testing.T) {
	proj, loose := packFixture(t)
	m := newModule()
	for _, f := range []PackFormat{PackZip, PackTarGz} {
		o := DefaultOptions()
		o.Action, o.PackFormat = ActionPack, f
		r, _, err := runJob(t, m, []string{proj, loose}, o)
		if err != nil {
			t.Fatal(err)
		}
		// default name comes from the first input
		if got := archiveBase(r.outs[0]); got != "proj" {
			t.Errorf("default pack name = %q", got)
		}
		r2, _, err := runJob(t, m, []string{r.outs[0]}, DefaultOptions())
		if err != nil {
			t.Fatal(err)
		}
		got := tree(t, extractResult(t, r2).Folder)
		for k, v := range wantPacked() {
			if got[k] != v {
				t.Errorf("%s: %s differs after the round trip", f, k)
			}
		}
	}
}

func TestPackCancelLeavesNothing(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "big.bin"), []byte(pseudo(6<<20)))
	out := filepath.Join(t.TempDir(), "out")
	os.MkdirAll(out, 0o755)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := &rec{onProg: func(pct float64) {
		if pct > 0.2 {
			cancel()
		}
	}}
	o := DefaultOptions()
	o.Action = ActionPack
	err := newModule().Run(ctx, r.job([]string{filepath.Join(root, "big.bin")}, out, o))
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if ents, _ := os.ReadDir(out); len(ents) != 0 {
		t.Errorf("leftovers: %v", ents)
	}
}

func TestPackNothingToPack(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "d", ".only-hidden"), []byte("x"))
	o := DefaultOptions()
	o.Action = ActionPack
	// a folder with only hidden files still holds the folder itself
	if _, _, err := runJob(t, newModule(), []string{filepath.Join(root, "d")}, o); err != nil {
		t.Errorf("folder with hidden files: %v", err)
	}
	// a lone hidden file is skipped only inside folders; a named input is packed
	hidden := write(t, filepath.Join(root, ".named"), []byte("x"))
	if _, _, err := runJob(t, newModule(), []string{hidden}, o); err != nil {
		t.Errorf("explicit hidden file: %v", err)
	}
}

// ---- peek

func TestPeek(t *testing.T) {
	tmp := t.TempDir()
	m := New(Config{TmpDir: tmp})
	base := filepath.Join(tmp, "crate")
	// old peeks are pruned on first use; recent ones stay
	oldDir := filepath.Join(base, "old")
	newDir := filepath.Join(base, "new")
	for _, d := range []string{oldDir, newDir} {
		write(t, filepath.Join(d, "x.txt"), []byte("x"))
	}
	past := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(oldDir, past, past); err != nil {
		t.Fatal(err)
	}
	p := write(t, filepath.Join(t.TempDir(), "p.zip"), zipBytes(t, []fe{
		{name: "docs", dir: true},
		{name: "docs/a.txt", data: "peek me"},
		{name: "setup.exe", data: "MZ"},
		{name: "Tool.app/Contents/x", data: "x"},
		{name: "ln", link: "docs/a.txt"},
		{name: "../evil.txt", data: "x"},
	}, false))
	got, err := m.peek(context.Background(), p, "docs/a.txt", "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(got, base+string(filepath.Separator)) || filepath.Base(got) != "a.txt" {
		t.Errorf("path = %s", got)
	}
	if b, _ := os.ReadFile(got); string(b) != "peek me" {
		t.Errorf("content = %q", b)
	}
	if exists(oldDir) || !exists(newDir) {
		t.Errorf("prune: old exists=%v new exists=%v", exists(oldDir), exists(newDir))
	}
	for entry, want := range map[string]string{
		"setup.exe":           "never opens programs",
		"Tool.app/Contents/x": "never opens programs",
		"docs":                "folder",
		"ln":                  "link",
		"../evil.txt":         "isn't a file",
		"missing.txt":         "isn't in the archive",
	} {
		_, err := m.peek(context.Background(), p, entry, "")
		if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation || !strings.Contains(ae.Message, want) {
			t.Errorf("peek %q: %v, want %q", entry, err, want)
		}
	}
	// nothing was written for the refused ones
	dirs, _ := os.ReadDir(base)
	if len(dirs) != 2 { // "new" and the one real peek
		t.Errorf("tmp entries = %v", dirs)
	}
	if _, err := New(Config{}).peek(context.Background(), p, "docs/a.txt", ""); err == nil {
		t.Error("peek without a tmp dir worked")
	}
}

func TestPeekRefusesHugeAndWorksInSolidAndStreams(t *testing.T) {
	m := New(Config{TmpDir: t.TempDir()})
	// a tar header that claims 3 GiB: refused before reading it
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	tw.WriteHeader(&tar.Header{Name: "huge.dat", Mode: 0o644, Size: 3 << 30, Typeflag: tar.TypeReg})
	tw.Flush()
	p := write(t, filepath.Join(t.TempDir(), "huge.tar"), buf.Bytes())
	if _, err := m.peek(context.Background(), p, "huge.dat", ""); err == nil || !strings.Contains(err.Error(), "too big") {
		t.Errorf("huge: %v", err)
	}
	for _, f := range formats {
		fp := write(t, filepath.Join(t.TempDir(), f.file), f.data(t, sample))
		got, err := m.peek(context.Background(), fp, "docs/a.txt", "")
		if err != nil {
			t.Errorf("%s: %v", f.name, err)
			continue
		}
		if b, _ := os.ReadFile(got); string(b) != sample[2].data {
			t.Errorf("%s: wrong content", f.name)
		}
	}
	// RAR with a solid entry after the skipped ones still decodes: peek skips by draining
	sp := write(t, filepath.Join(t.TempDir(), "multi.rar"), rarSingle(sample))
	if _, err := m.peek(context.Background(), sp, "empty.txt", ""); err != nil {
		t.Errorf("rar empty: %v", err)
	}
}

// ---- pipeline step

func TestPipelineStep(t *testing.T) {
	m := newModule()
	dir := t.TempDir()
	a := write(t, filepath.Join(dir, "one.zip"), zipBytes(t, sample, false))
	b := write(t, filepath.Join(dir, "two.tar.gz"), gzBytes(tarBytes(t, sample)))
	plain := write(t, filepath.Join(dir, "x.txt"), []byte("x"))
	if d := m.StepDefaults().(Options); d.Action != ActionExtract || d.Dest != DestLibrary {
		t.Errorf("defaults = %+v", d)
	}
	// describe
	for _, tc := range []struct {
		opts     string
		roles    []string
		anyFiles bool
		vars     int
	}{
		{`{}`, []string{"files"}, false, 1},
		{`{"action":"test"}`, []string{""}, false, 0},
		{`{"action":"pack","packFormat":"tar.gz"}`, []string{"archive"}, true, 0},
	} {
		info, err := m.DescribeStep(json.RawMessage(tc.opts))
		if err != nil {
			t.Fatalf("%s: %v", tc.opts, err)
		}
		var roles []string
		for _, p := range info.Produces {
			roles = append(roles, p.Role)
		}
		if fmt.Sprint(roles) != fmt.Sprint(tc.roles) || info.Accepts.Any != tc.anyFiles || len(info.Vars) != tc.vars {
			t.Errorf("%s: roles %v any %v vars %v", tc.opts, roles, info.Accepts.Any, info.Vars)
		}
		if info.Summary == "" || info.Templates == nil || info.Secrets == nil || info.Warnings == nil {
			t.Errorf("%s: info = %+v", tc.opts, info)
		}
		if !tc.anyFiles && len(info.Accepts.Extensions) == 0 {
			t.Errorf("%s: accepts no extensions", tc.opts)
		}
	}
	if info, _ := m.DescribeStep(json.RawMessage(`{"action":"pack","packFormat":"zip"}`)); info.Produces[0].Exts[0] != ".zip" {
		t.Errorf("pack exts = %v", info.Produces[0].Exts)
	}
	for _, bad := range []string{`{"action":"burn"}`, `{"dest":"folder","folder":"rel"}`, `{"passwordRef":"x"}`, `{"nope":1}`, `{"packFormat":"rar"}`} {
		if _, err := m.DescribeStep(json.RawMessage(bad)); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	// a template in the folder or name is fine to describe
	if _, err := m.DescribeStep(json.RawMessage(`{"dest":"folder","folder":"{dest}/x","action":"extract"}`)); err != nil {
		t.Errorf("template folder: %v", err)
	}

	// prepare: one job per archive
	jobs, err := m.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(`{}`),
		Item:    core.StepItem{Files: []core.RunFile{{Path: a, Name: "one.zip"}, {Path: b, Name: "two.tar.gz"}}},
	})
	if err != nil || len(jobs) != 2 || jobs[0].Inputs[0] != a || jobs[1].Inputs[0] != b {
		t.Fatalf("jobs = %+v, %v", jobs, err)
	}
	if _, err := m.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(`{}`), Item: core.StepItem{Files: []core.RunFile{{Path: plain, Name: "x.txt"}}},
	}); err == nil {
		t.Error("a plain file prepared as an archive")
	}
	// pack: one job for the whole item, name from a variable
	jobs, err = m.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(`{"action":"pack","packName":"{name}-pack"}`),
		Item:    core.StepItem{Files: []core.RunFile{{Path: plain, Name: "x.txt"}, {Path: a, Name: "one.zip"}}},
	})
	if err != nil || len(jobs) != 1 || len(jobs[0].Inputs) != 2 || jobs[0].Options.(Options).PackName != "x-pack" {
		t.Fatalf("pack jobs = %+v, %v", jobs, err)
	}
	// the job really runs and its outputs read back
	o := jobs[0].Options.(Options)
	r, _, err := runJob(t, m, jobs[0].Inputs, o)
	if err != nil || len(r.outs) != 1 || filepath.Base(r.outs[0]) != "x-pack.zip" {
		t.Fatalf("pack run: %v %v", r.outs, err)
	}
	raw, _ := json.Marshal(o)
	res, err := m.StepOutputs(core.Job{OptionsJSON: string(raw), Inputs: jobs[0].Inputs, Outputs: []core.Output{{ID: "o1", Path: r.outs[0], Name: "x-pack.zip"}}})
	if err != nil || len(res.Files) != 1 || res.Files[0].Role != "archive" || res.Files[0].OutputID != "o1" {
		t.Errorf("pack outputs = %+v, %v", res, err)
	}
	// extract outputs: files with role "files" and {folder}
	er, _, err := runJob(t, m, []string{a}, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	var outs []core.Output
	for _, p := range er.outs {
		outs = append(outs, core.Output{Path: p, Name: filepath.Base(p)})
	}
	res, err = m.StepOutputs(core.Job{OptionsJSON: `{}`, Inputs: []string{a}, Outputs: outs, ResultJSON: string(er.result)})
	if err != nil || len(res.Files) != 4 || res.Files[0].Role != "files" || res.Vars["folder"] != extractResult(t, er).Folder {
		t.Errorf("extract outputs = %+v, %v", res, err)
	}
	// test passes its inputs through
	res, err = m.StepOutputs(core.Job{OptionsJSON: `{"action":"test"}`, Inputs: []string{a, b}})
	if err != nil || len(res.Files) != 2 || res.Files[0].Path != a || res.Files[1].Path != b {
		t.Errorf("test outputs = %+v, %v", res, err)
	}
}
