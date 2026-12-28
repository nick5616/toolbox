package crate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nwaples/rardecode/v2"

	"toolbox/core"
	"toolbox/core/motw"
)

// ---- harness

type rec struct {
	mu       sync.Mutex
	outs     []string
	outIn    [][]string
	progress []float64
	logs     []string
	result   json.RawMessage
	onProg   func(pct float64)
}

func (r *rec) job(inputs []string, out string, o Options) *core.JobContext {
	raw, _ := json.Marshal(o)
	reg := func(p string, in []string) (core.Output, error) {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.outs = append(r.outs, p)
		r.outIn = append(r.outIn, in)
		return core.Output{Path: p, Name: filepath.Base(p)}, nil
	}
	return core.NewJobContext(core.JobContext{ID: "j", ModuleID: ModuleID, Inputs: inputs, Options: raw, OutputDir: out, TempDir: filepath.Join(out, "..", "tmp")}, core.JobHooks{
		Progress: func(pct float64, msg string) {
			r.mu.Lock()
			r.progress = append(r.progress, pct)
			cb := r.onProg
			r.mu.Unlock()
			if cb != nil {
				cb(pct)
			}
		},
		Log: func(_ core.LogStream, line string) {
			r.mu.Lock()
			r.logs = append(r.logs, line)
			r.mu.Unlock()
		},
		Output:     func(p string) (core.Output, error) { return reg(p, nil) },
		OutputFrom: reg,
		Result:     func(b json.RawMessage) { r.result = b },
	})
}

func newModule() *Module { return New(Config{}) }

// runJob runs a job over inputs into <t.TempDir()>/out.
func runJob(t *testing.T, m *Module, inputs []string, o Options) (*rec, string, error) {
	t.Helper()
	out := filepath.Join(t.TempDir(), "out")
	if err := os.MkdirAll(out, 0o755); err != nil {
		t.Fatal(err)
	}
	r := &rec{}
	err := m.Run(context.Background(), r.job(inputs, out, o))
	return r, out, err
}

func extractResult(t *testing.T, r *rec) ExtractResult {
	t.Helper()
	var res ExtractResult
	if err := json.Unmarshal(r.result, &res); err != nil {
		t.Fatalf("result: %v (%s)", err, r.result)
	}
	return res
}

// tree lists every file under dir as slash paths → content.
func tree(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		b, _ := os.ReadFile(p)
		rel, _ := filepath.Rel(dir, p)
		out[filepath.ToSlash(rel)] = string(b)
		return nil
	})
	return out
}

func keys(m map[string]string) []string {
	var k []string
	for x := range m {
		k = append(k, x)
	}
	sort.Strings(k)
	return k
}

func pseudo(n int) string {
	b := make([]byte, n)
	x := uint32(12345)
	for i := range b {
		x = x*1664525 + 1013904223
		b[i] = byte(x >> 24)
	}
	return string(b)
}

var sample = []fe{
	{name: "readme.txt", data: "hello"},
	{name: "docs", dir: true},
	{name: "docs/a.txt", data: strings.Repeat("a", 5000)},
	{name: "docs/deep", dir: true},
	{name: "docs/deep/b.bin", data: pseudo(300_000)},
	{name: "empty.txt", data: ""},
}

func sampleFiles() map[string]string {
	m := map[string]string{}
	for _, e := range sample {
		if !e.dir {
			m[e.name] = e.data
		}
	}
	return m
}

type format struct {
	name string
	file string
	data func(t *testing.T, e []fe) []byte
	want string // Listing.Format
}

var formats = []format{
	{"zip", "s.zip", func(t *testing.T, e []fe) []byte { return zipBytes(t, e, false) }, "zip"},
	{"rar", "s.rar", func(_ *testing.T, e []fe) []byte { return rarSingle(e) }, "rar"},
	{"7z", "s.7z", func(t *testing.T, e []fe) []byte { return sevenZip(t, e, "") }, "7z"},
	{"tar", "s.tar", func(t *testing.T, e []fe) []byte { return tarBytes(t, e) }, "tar"},
	{"tar.gz", "s.tar.gz", func(t *testing.T, e []fe) []byte { return gzBytes(tarBytes(t, e)) }, "tar.gz"},
	{"tgz", "s.tgz", func(t *testing.T, e []fe) []byte { return gzBytes(tarBytes(t, e)) }, "tar.gz"},
	{"tar.xz", "s.tar.xz", func(t *testing.T, e []fe) []byte { return xzBytes(t, tarBytes(t, e)) }, "tar.xz"},
	{"tar.zst", "s.tar.zst", func(t *testing.T, e []fe) []byte { return zstBytes(t, tarBytes(t, e)) }, "tar.zst"},
}

// ---- formats: detection, listing, round trip

func TestSniffByBytesNotName(t *testing.T) {
	dir := t.TempDir()
	for _, f := range formats {
		// a misleading name: the bytes decide
		p := write(t, filepath.Join(dir, f.name+".dat"), f.data(t, sample))
		if got := sniff(p); got != f.want {
			t.Errorf("%s: sniff = %q, want %q", f.name, got, f.want)
		}
		if !newModule().isArchive(p) {
			t.Errorf("%s: isArchive false", f.name)
		}
	}
	single := map[string][]byte{
		"gz":  gzBytes([]byte("just text, not a tar")),
		"xz":  xzBytes(t, []byte("just text")),
		"zst": zstBytes(t, []byte("just text")),
	}
	for want, b := range single {
		if got := sniff(write(t, filepath.Join(dir, "single."+want), b)); got != want {
			t.Errorf("single %s: sniff = %q", want, got)
		}
	}
	for name, b := range map[string][]byte{"text.zip": []byte("not a zip at all"), "empty.rar": nil} {
		p := write(t, filepath.Join(dir, name), b)
		if newModule().isArchive(p) {
			t.Errorf("%s reported as an archive", name)
		}
	}
	if newModule().isArchive(dir) || newModule().isArchive(filepath.Join(dir, "missing")) || newModule().isArchive("") {
		t.Error("folder or missing path reported as an archive")
	}
}

func TestListEveryFormat(t *testing.T) {
	for _, f := range formats {
		t.Run(f.name, func(t *testing.T) {
			p := write(t, filepath.Join(t.TempDir(), f.file), f.data(t, sample))
			l, err := newModule().list(context.Background(), p, "")
			if err != nil {
				t.Fatal(err)
			}
			if l.Format != f.want || l.Name != f.file {
				t.Errorf("format/name = %q/%q", l.Format, l.Name)
			}
			if l.Files != 4 || l.Folders != 2 {
				t.Errorf("files/folders = %d/%d, want 4/2", l.Files, l.Folders)
			}
			if want := int64(5 + 5000 + 300_000); l.Unpacked != want {
				t.Errorf("unpacked = %d, want %d", l.Unpacked, want)
			}
			if l.Size == 0 || len(l.Volumes) != 1 || l.NeedsPassword || l.Truncated {
				t.Errorf("listing = %+v", l)
			}
			var paths []string
			for _, e := range l.Entries {
				paths = append(paths, e.Path)
			}
			for _, w := range []string{"readme.txt", "docs", "docs/a.txt", "docs/deep/b.bin"} {
				if !contains(paths, w) {
					t.Errorf("entries %v lack %q", paths, w)
				}
			}
		})
	}
}

func contains(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

func TestRoundTripEveryFormat(t *testing.T) {
	for _, f := range formats {
		t.Run(f.name, func(t *testing.T) {
			p := write(t, filepath.Join(t.TempDir(), f.file), f.data(t, sample))
			r, out, err := runJob(t, newModule(), []string{p}, DefaultOptions())
			if err != nil {
				t.Fatal(err)
			}
			res := extractResult(t, r)
			base := archiveBase(p)
			if filepath.Base(res.Folder) != base || filepath.Dir(res.Folder) != out {
				t.Errorf("folder = %q, want %s/%s", res.Folder, out, base)
			}
			got := tree(t, res.Folder)
			want := sampleFiles()
			if fmt.Sprint(keys(got)) != fmt.Sprint(keys(want)) {
				t.Fatalf("files = %v, want %v", keys(got), keys(want))
			}
			for k, v := range want {
				if got[k] != v {
					t.Errorf("%s differs", k)
				}
			}
			if res.Files != 4 || len(r.outs) != 4 {
				t.Errorf("files %d, outputs %d", res.Files, len(r.outs))
			}
			for i, in := range r.outIn {
				if len(in) != 1 || in[0] != p {
					t.Errorf("output %d lineage = %v", i, in)
				}
			}
		})
	}
}

func TestSingleCompressedFiles(t *testing.T) {
	for _, tc := range []struct {
		file string
		data func() []byte
		want string
	}{
		{"notes.txt.gz", func() []byte { return gzBytes([]byte("single data")) }, "gz"},
		{"notes.txt.xz", func() []byte { return xzBytes(t, []byte("single data")) }, "xz"},
		{"notes.txt.zst", func() []byte { return zstBytes(t, []byte("single data")) }, "zst"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			p := write(t, filepath.Join(t.TempDir(), tc.file), tc.data())
			l, err := newModule().list(context.Background(), p, "")
			if err != nil || l.Format != tc.want || len(l.Entries) != 1 || l.Entries[0].Name != "notes.txt" {
				t.Fatalf("list = %+v, %v", l, err)
			}
			o := DefaultOptions()
			o.OwnFolder = false
			r, out, err := runJob(t, newModule(), []string{p}, o)
			if err != nil {
				t.Fatal(err)
			}
			if got := tree(t, out); fmt.Sprint(got) != "map[notes.txt:single data]" {
				t.Errorf("tree = %v", got)
			}
			if len(r.outs) != 1 {
				t.Errorf("outputs = %v", r.outs)
			}
		})
	}
}

func TestMultiVolumeRARFromAnyPart(t *testing.T) {
	dir := t.TempDir()
	big := pseudo(3000)
	whole := []byte(big)
	small := rarPart{fe: fe{name: "readme.txt"}, piece: []byte("hi"), whole: []byte("hi")}
	mk := func(piece []byte, first, last bool) rarPart {
		return rarPart{fe: fe{name: "big.bin"}, piece: piece, whole: whole, notFirst: !first, notLast: !last}
	}
	vols := [][]byte{
		rarVolume([]rarPart{small, mk(whole[:1000], true, false)}, true, 0, false),
		rarVolume([]rarPart{mk(whole[1000:2000], false, false)}, true, 1, false),
		rarVolume([]rarPart{mk(whole[2000:], false, true)}, true, 2, true),
	}
	var paths []string
	for i, v := range vols {
		paths = append(paths, write(t, filepath.Join(dir, fmt.Sprintf("multi.part%d.rar", i+1)), v))
	}
	for i, from := range paths {
		t.Run(fmt.Sprintf("part%d", i+1), func(t *testing.T) {
			l, err := newModule().list(context.Background(), from, "")
			if err != nil {
				t.Fatal(err)
			}
			if len(l.Volumes) != 3 || l.Files != 2 {
				t.Fatalf("volumes %v, files %d", l.Volumes, l.Files)
			}
			var total int64
			for _, p := range paths {
				total += fileSize(p)
			}
			if l.Size != total {
				t.Errorf("size = %d, want %d", l.Size, total)
			}
			r, _, err := runJob(t, newModule(), []string{from}, DefaultOptions())
			if err != nil {
				t.Fatal(err)
			}
			got := tree(t, extractResult(t, r).Folder)
			if got["big.bin"] != big || got["readme.txt"] != "hi" {
				t.Errorf("extracted %v", keys(got))
			}
		})
	}
	if archiveBase(paths[1]) != "multi" {
		t.Errorf("archiveBase = %q", archiveBase(paths[1]))
	}
}

func TestSplitVolumes(t *testing.T) {
	for _, tc := range []struct {
		name string
		data []byte
	}{
		{"pack.zip", zipBytes(t, sample, false)},
		{"pack.7z", sevenZip(t, sample, "")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			n := len(tc.data)
			cuts := []int{0, n / 3, 2 * n / 3, n}
			var first string
			for i := 0; i < 3; i++ {
				p := write(t, filepath.Join(dir, fmt.Sprintf("%s.%03d", tc.name, i+1)), tc.data[cuts[i]:cuts[i+1]])
				if i == 0 {
					first = p
				}
			}
			l, err := newModule().list(context.Background(), first, "")
			if err != nil {
				t.Fatal(err)
			}
			if len(l.Volumes) != 3 || l.Files != 4 || l.Size != int64(n) {
				t.Fatalf("volumes %d files %d size %d (want %d)", len(l.Volumes), l.Files, l.Size, n)
			}
			r, _, err := runJob(t, newModule(), []string{first}, DefaultOptions())
			if err != nil {
				t.Fatal(err)
			}
			got := tree(t, extractResult(t, r).Folder)
			for k, v := range sampleFiles() {
				if got[k] != v {
					t.Errorf("%s differs", k)
				}
			}
			if archiveBase(first) != "pack" {
				t.Errorf("archiveBase = %q", archiveBase(first))
			}
		})
	}
}

// ---- safety

func TestZipSlipNeverEscapes(t *testing.T) {
	entries := []fe{
		{name: "ok.txt", data: "fine"},
		{name: "../evil.txt", data: "x"},
		{name: "/abs.txt", data: "x"},
		{name: `C:\win.txt`, data: "x"},
		{name: "a/../../up.txt", data: "x"},
		{name: `..\back.txt`, data: "x"},
		{name: `\\server\share\unc.txt`, data: "x"},
		{name: "a/../inside.txt", data: "stays"},
	}
	for _, f := range formats {
		if f.name == "tgz" || f.name == "tar.xz" || f.name == "tar.zst" {
			continue
		}
		t.Run(f.name, func(t *testing.T) {
			root := t.TempDir()
			p := write(t, filepath.Join(root, "arc", f.file), f.data(t, entries))
			out := filepath.Join(root, "out")
			os.MkdirAll(out, 0o755)
			r := &rec{}
			if err := newModule().Run(context.Background(), r.job([]string{p}, out, DefaultOptions())); err != nil {
				t.Fatal(err)
			}
			res := extractResult(t, r)
			got := tree(t, root)
			for k := range got {
				if !strings.HasPrefix(k, "arc/") && !strings.HasPrefix(k, "out/s/") && !strings.HasPrefix(k, "out/s (") {
					t.Errorf("file written outside the destination: %s", k)
				}
			}
			files := tree(t, res.Folder)
			if files["ok.txt"] != "fine" || files["inside.txt"] != "stays" || len(files) != 2 {
				t.Errorf("unpacked = %v", keys(files))
			}
			unsafe := 0
			for _, s := range res.Skipped {
				if strings.HasSuffix(s, ": unsafe path") {
					unsafe++
				}
			}
			if unsafe != 6 {
				t.Errorf("skipped %d unsafe, want 6: %v", unsafe, res.Skipped)
			}
			ents, _ := os.ReadDir(root)
			if len(ents) != 2 {
				t.Errorf("root has extra entries: %v", ents)
			}
		})
	}
}

func TestLinksAndSpecialsAreSkipped(t *testing.T) {
	entries := []fe{
		{name: "real.txt", data: "real"},
		{name: "ln", link: "real.txt"},
		{name: "evil", link: "../../etc/passwd"},
	}
	cases := []struct {
		name string
		file string
		data []byte
	}{
		{"zip", "l.zip", zipBytes(t, entries, false)},
		{"tar", "l.tar", tarBytes(t, append(append([]fe{}, entries...), fe{name: "hard", hard: "real.txt"}))},
		{"rar", "l.rar", rarSingle(entries)},
		{"7z", "l.7z", sevenZip(t, entries, "")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := write(t, filepath.Join(t.TempDir(), tc.file), tc.data)
			l, err := newModule().list(context.Background(), p, "")
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range l.Entries {
				if (e.Name == "ln" || e.Name == "evil" || e.Name == "hard") && e.Skip != "link" {
					t.Errorf("%s: Skip = %q", e.Name, e.Skip)
				}
			}
			r, _, err := runJob(t, newModule(), []string{p}, DefaultOptions())
			if err != nil {
				t.Fatal(err)
			}
			res := extractResult(t, r)
			if got := tree(t, res.Folder); fmt.Sprint(keys(got)) != "[real.txt]" {
				t.Errorf("unpacked %v", keys(got))
			}
			if len(res.Skipped) < 2 || !strings.HasSuffix(res.Skipped[0], ": link") {
				t.Errorf("skipped = %v", res.Skipped)
			}
			for _, n := range []string{"ln", "evil", "hard"} {
				if exists(filepath.Join(res.Folder, n)) {
					t.Errorf("%s was created", n)
				}
			}
		})
	}
}

func TestSpecialTarEntriesSkipped(t *testing.T) {
	// a tar with a FIFO entry
	var entries []byte
	{
		b := tarBytes(t, []fe{{name: "a.txt", data: "a"}})
		entries = b[:512*2] // header + data block
	}
	hdr := make([]byte, 512)
	copy(hdr, "pipe")
	copy(hdr[100:], "0000644\x00")
	copy(hdr[124:], "00000000000\x00")
	hdr[156] = '6' // FIFO
	copy(hdr[257:], "ustar\x0000")
	for i := 148; i < 156; i++ {
		hdr[i] = ' '
	}
	sum := 0
	for _, c := range hdr {
		sum += int(c)
	}
	copy(hdr[148:], fmt.Sprintf("%06o\x00 ", sum))
	data := append(append(entries, hdr...), make([]byte, 1024)...)
	p := write(t, filepath.Join(t.TempDir(), "s.tar"), data)
	r, _, err := runJob(t, newModule(), []string{p}, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	res := extractResult(t, r)
	if fmt.Sprint(res.Skipped) != "[pipe: special]" || fmt.Sprint(keys(tree(t, res.Folder))) != "[a.txt]" {
		t.Errorf("skipped %v, files %v", res.Skipped, keys(tree(t, res.Folder)))
	}
}

func TestSanitizeSegment(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"CON.txt", "_CON.txt"},
		{"con", "_con"},
		{"NUL", "_NUL"},
		{"aux.tar.gz", "_aux.tar.gz"},
		{"COM1", "_COM1"},
		{"lpt9.log", "_lpt9.log"},
		{"COM10", "COM10"},
		{"console.txt", "console.txt"},
		{`bad<>:"|?*name.txt`, "bad_______name.txt"},
		{"trailing.", "trailing"},
		{"trailing ", "trailing"},
		{"tab\tname", "tab_name"},
		{"...", "_"},
		{"ok name.txt", "ok name.txt"},
		{"ünï.txt", "ünï.txt"},
	} {
		if got := sanitizeSegment(tc.in, true); got != tc.want {
			t.Errorf("windows %q = %q, want %q", tc.in, got, tc.want)
		}
	}
	if got := sanitizeSegment("CON.txt", false); got != "CON.txt" {
		t.Errorf("non-windows changed a fine name: %q", got)
	}
	long := strings.Repeat("é", 200) + ".txt"
	if got := sanitizeSegment(long, false); len(got) > maxSegment || !strings.HasSuffix(got, ".txt") {
		t.Errorf("long name = %d bytes %q", len(got), got[len(got)-8:])
	}
}

func TestReservedNamesExtract(t *testing.T) {
	p := write(t, filepath.Join(t.TempDir(), "r.zip"), zipBytes(t, []fe{
		{name: "CON.txt", data: "1"}, {name: "dir/NUL", data: "2"}, {name: "bad:name?.txt", data: "3"},
	}, false))
	r, _, err := runJob(t, newModule(), []string{p}, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	res := extractResult(t, r)
	got := keys(tree(t, res.Folder))
	if runtime.GOOS == "windows" {
		if fmt.Sprint(got) != "[_CON.txt bad_name_.txt dir/_NUL]" {
			t.Errorf("files = %v", got)
		}
		if len(res.Renamed) != 3 || !strings.Contains(strings.Join(res.Renamed, "|"), "CON.txt → _CON.txt") {
			t.Errorf("renamed = %v", res.Renamed)
		}
	} else if fmt.Sprint(got) != "[CON.txt bad:name?.txt dir/NUL]" {
		t.Errorf("files = %v", got)
	}
}

func TestDuplicateNamesAndNeverOverwrite(t *testing.T) {
	p := write(t, filepath.Join(t.TempDir(), "d.zip"), zipBytes(t, []fe{
		{name: "dup.txt", data: "first"}, {name: "dup.txt", data: "second"}, {name: "readme.txt", data: "theirs"},
	}, false))
	dest := t.TempDir()
	write(t, filepath.Join(dest, "readme.txt"), []byte("mine"))
	o := DefaultOptions()
	o.Dest, o.Folder, o.OwnFolder = DestFolder, dest, false
	r, _, err := runJob(t, newModule(), []string{p}, o)
	if err != nil {
		t.Fatal(err)
	}
	got := tree(t, dest)
	if got["readme.txt"] != "mine" || got["readme (2).txt"] != "theirs" || got["dup.txt"] != "first" || got["dup (2).txt"] != "second" {
		t.Errorf("files = %v", got)
	}
	if res := extractResult(t, r); len(res.Renamed) != 2 {
		t.Errorf("renamed = %v", res.Renamed)
	}
}

func TestExistingFolderIsMergedButLinksAreNot(t *testing.T) {
	p := write(t, filepath.Join(t.TempDir(), "m.zip"), zipBytes(t, []fe{{name: "docs/new.txt", data: "n"}}, false))
	dest := t.TempDir()
	write(t, filepath.Join(dest, "docs", "old.txt"), []byte("o"))
	o := DefaultOptions()
	o.Dest, o.Folder, o.OwnFolder = DestFolder, dest, false
	if _, _, err := runJob(t, newModule(), []string{p}, o); err != nil {
		t.Fatal(err)
	}
	if got := tree(t, dest); fmt.Sprint(keys(got)) != "[docs/new.txt docs/old.txt]" {
		t.Errorf("files = %v", keys(got))
	}
	// a file where the archive wants a folder: the folder gets a new name
	dest2 := t.TempDir()
	write(t, filepath.Join(dest2, "docs"), []byte("i am a file"))
	o.Folder = dest2
	if _, _, err := runJob(t, newModule(), []string{p}, o); err != nil {
		t.Fatal(err)
	}
	if got := tree(t, dest2); got["docs"] != "i am a file" || got["docs (2)/new.txt"] != "n" {
		t.Errorf("files = %v", got)
	}
}

func TestSelectionByEntryAndFolder(t *testing.T) {
	p := write(t, filepath.Join(t.TempDir(), "s.zip"), zipBytes(t, sample, false))
	for _, tc := range []struct {
		sel  []string
		want string
	}{
		{[]string{"docs"}, "[docs/a.txt docs/deep/b.bin]"},
		{[]string{"docs/deep"}, "[docs/deep/b.bin]"},
		{[]string{"readme.txt", "docs/a.txt"}, "[docs/a.txt readme.txt]"},
		{[]string{"doc"}, ""}, // a prefix of a name is not a folder
	} {
		o := DefaultOptions()
		o.OwnFolder = false
		o.Entries = tc.sel
		r, out, err := runJob(t, newModule(), []string{p}, o)
		if tc.want == "" {
			if err == nil || core.AsAppError(err).Code != core.CodeValidation {
				t.Errorf("%v: err = %v, want a validation error", tc.sel, err)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if got := keys(tree(t, out)); fmt.Sprint(got) != tc.want {
			t.Errorf("%v: files = %v, want %s", tc.sel, got, tc.want)
		}
		if int(extractResult(t, r).Files) != len(tree(t, out)) {
			t.Errorf("%v: result files differ", tc.sel)
		}
	}
}

func TestOwnFolderIsUniqueAndDestinations(t *testing.T) {
	dir := t.TempDir()
	p := write(t, filepath.Join(dir, "pack.tar.gz"), gzBytes(tarBytes(t, sample)))
	out := filepath.Join(t.TempDir(), "out")
	os.MkdirAll(out, 0o755)
	m := newModule()
	var folders []string
	for i := 0; i < 3; i++ {
		r := &rec{}
		if err := m.Run(context.Background(), r.job([]string{p}, out, DefaultOptions())); err != nil {
			t.Fatal(err)
		}
		folders = append(folders, filepath.Base(extractResult(t, r).Folder))
	}
	if fmt.Sprint(folders) != "[pack pack (2) pack (3)]" {
		t.Errorf("folders = %v", folders)
	}
	// beside the archive
	o := DefaultOptions()
	o.Dest = DestBeside
	r, _, err := runJob(t, m, []string{p}, o)
	if err != nil {
		t.Fatal(err)
	}
	if res := extractResult(t, r); filepath.Dir(res.Folder) != dir || filepath.Base(res.Folder) != "pack" {
		t.Errorf("beside folder = %s", res.Folder)
	}
	// straight into a chosen folder
	to := t.TempDir()
	o = DefaultOptions()
	o.Dest, o.Folder, o.OwnFolder = DestFolder, to, false
	if _, _, err := runJob(t, m, []string{p}, o); err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(to, "readme.txt")) || !exists(filepath.Join(to, "docs", "deep", "b.bin")) {
		t.Errorf("not unpacked straight into the folder: %v", keys(tree(t, to)))
	}
}

func TestArchiveBase(t *testing.T) {
	for in, want := range map[string]string{
		"a.zip": "a", "a.tar.gz": "a", "A.TGZ": "A", "a.tar.bz2": "a", "a.tar": "a", "a.rar": "a",
		"a.part1.rar": "a", "a.part01.rar": "a", "a.r00": "a", "a.7z.001": "a", "a.001": "a",
		"report.2024.zip": "report.2024", "notes.txt.gz": "notes.txt", ".zip": ".zip", "x.PART2.RAR": "x",
	} {
		if got := archiveBase(filepath.Join("dir", in)); got != want {
			t.Errorf("archiveBase(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCleanEntryPath(t *testing.T) {
	for _, tc := range []struct {
		in    string
		clean string
		bad   bool
	}{
		{"a/b.txt", "a/b.txt", false},
		{"./a//b/./c", "a/b/c", false},
		{"a/../b", "b", false},
		{"../x", "", true},
		{"a/../../x", "", true},
		{"/etc/passwd", "", true},
		{`C:\x`, "", true},
		{"c:/x", "", true},
		{`\\srv\share\f`, "", true},
		{`..\x`, "", true},
		{"a\x00b", "", true},
		{"./", "", false},
		{"dir/", "dir", false},
	} {
		clean, bad := cleanEntryPath(tc.in)
		if bad != tc.bad || (!bad && clean != tc.clean) {
			t.Errorf("cleanEntryPath(%q) = %q, %v", tc.in, clean, bad)
		}
	}
}

func TestIsProgram(t *testing.T) {
	for p, want := range map[string]bool{
		"setup.exe": true, "A/B.PS1": true, "x.sh": true, "Foo.app/Contents/Info.plist": true, "x.txt": false,
		"noext": false, "a.b/c": false, "lib.dll": true, "photo.jpg": false, "x.js": true,
	} {
		if isProgram(p) != want {
			t.Errorf("isProgram(%q) = %v", p, !want)
		}
	}
}

func TestMarkOfTheWebIsCopied(t *testing.T) {
	p := write(t, filepath.Join(t.TempDir(), "w.zip"), zipBytes(t, sample, false))
	if err := motw.Write(p, motw.ForURL("https://example.com/w.zip", "")); err != nil {
		t.Skipf("can't write a mark here: %v", err)
	}
	if _, ok := motw.Read(p); !ok {
		t.Skip("this OS keeps no marks")
	}
	r, _, err := runJob(t, newModule(), []string{p}, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	res := extractResult(t, r)
	if _, ok := motw.Read(filepath.Join(res.Folder, "readme.txt")); !ok {
		t.Error("unpacked file has no mark")
	}
	// no mark on the archive: none on the files
	q := write(t, filepath.Join(t.TempDir(), "n.zip"), zipBytes(t, sample, false))
	r, _, err = runJob(t, newModule(), []string{q}, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := motw.Read(filepath.Join(extractResult(t, r).Folder, "readme.txt")); ok {
		t.Error("file got a mark the archive didn't have")
	}
}

func TestModifiedTimesAreKept(t *testing.T) {
	when := time.Date(2020, 5, 17, 12, 30, 0, 0, time.UTC)
	for _, tc := range []struct{ name, file string }{{"tar", "t.tar"}, {"rar", "t.rar"}, {"zip", "t.zip"}} {
		var data []byte
		e := []fe{{name: "a.txt", data: "a", mod: when}}
		switch tc.name {
		case "tar":
			data = tarBytes(t, e)
		case "rar":
			data = rarSingle(e)
		default:
			data = zipBytes(t, e, false)
		}
		p := write(t, filepath.Join(t.TempDir(), tc.file), data)
		r, _, err := runJob(t, newModule(), []string{p}, DefaultOptions())
		if err != nil {
			t.Fatal(err)
		}
		fi, err := os.Stat(filepath.Join(extractResult(t, r).Folder, "a.txt"))
		if err != nil {
			t.Fatal(err)
		}
		if d := fi.ModTime().Sub(when); d < -2*time.Second || d > 2*time.Second {
			t.Errorf("%s: mtime = %v, want %v", tc.name, fi.ModTime(), when)
		}
	}
}

// ---- bombs, cancel, damage

func TestCopyBodyEnforcesDeclaredSize(t *testing.T) {
	x := &extractor{ctx: context.Background()}
	for _, tc := range []struct {
		name     string
		n        int
		declared int64
		bad      bool
	}{
		{"exact", 1000, 1000, false}, {"unknown", 1000, -1, false}, {"longer", 1000, 10, true}, {"shorter", 10, 1000, true},
	} {
		var sink strings.Builder
		_, err := x.copyBody(&sink, strings.NewReader(strings.Repeat("x", tc.n)), tc.declared, nil)
		if (err != nil) != tc.bad {
			t.Errorf("%s: err = %v", tc.name, err)
		}
		if err != nil && !strings.Contains(core.AsAppError(err).Message, "damaged") {
			t.Errorf("%s: message = %q", tc.name, core.AsAppError(err).Message)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := (&extractor{ctx: ctx}).copyBody(io.Discard, strings.NewReader("abc"), -1, nil); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled copy: %v", err)
	}
}

func TestCancelMidEntryLeavesNoHalfFile(t *testing.T) {
	big := pseudo(6 << 20)
	zp := write(t, filepath.Join(t.TempDir(), "big.zip"), zipBytes(t, []fe{{name: "first.txt", data: "ok"}, {name: "big.bin", data: big}}, true))
	rp := write(t, filepath.Join(t.TempDir(), "big.rar"), rarSingle([]fe{{name: "first.txt", data: "ok"}, {name: "big.bin", data: big}}))
	for _, p := range []string{zp, rp} {
		t.Run(filepath.Ext(p), func(t *testing.T) {
			out := filepath.Join(t.TempDir(), "out")
			os.MkdirAll(out, 0o755)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			r := &rec{}
			r.onProg = func(pct float64) {
				if pct > 0.3 {
					cancel()
				}
			}
			err := newModule().Run(ctx, r.job([]string{p}, out, DefaultOptions()))
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("err = %v, want cancelled", err)
			}
			got := tree(t, out)
			if _, half := got[archiveBase(p)+"/big.bin"]; half {
				t.Errorf("half-written file left behind: %v", keys(got))
			}
			if got[archiveBase(p)+"/first.txt"] != "ok" {
				t.Errorf("finished file removed: %v", keys(got))
			}
		})
	}
}

func TestTestActionFindsCorruption(t *testing.T) {
	payload := strings.Repeat("PAYLOAD-", 500)
	good := zipBytes(t, []fe{{name: "a.txt", data: "fine"}, {name: "b.txt", data: payload}}, true)
	bad := append([]byte{}, good...)
	i := strings.Index(string(bad), "PAYLOAD-")
	bad[i+3] ^= 0xff
	rarGood := []fe{{name: "a.txt", data: "fine"}, {name: "b.txt", data: payload}}
	rarBad := rarVolume([]rarPart{
		{fe: fe{name: "a.txt"}, piece: []byte("fine"), whole: []byte("fine")},
		{fe: fe{name: "b.txt"}, piece: []byte(payload), whole: []byte(payload), corruptCRC: true},
	}, false, 0, true)
	sz := sevenZip(t, rarGood, "")
	sz[strings.Index(string(sz), "PAYLOAD-")+5] ^= 0xff
	o := DefaultOptions()
	o.Action = ActionTest
	for _, tc := range []struct {
		name string
		data []byte
		file string
		ok   bool
	}{
		{"zip ok", good, "t.zip", true}, {"zip bad", bad, "t.zip", false},
		{"rar ok", rarSingle(rarGood), "t.rar", true}, {"rar bad", rarBad, "t.rar", false},
		{"7z ok", sevenZip(t, rarGood, ""), "t.7z", true}, {"7z bad", sz, "t.7z", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := write(t, filepath.Join(t.TempDir(), tc.file), tc.data)
			r, out, err := runJob(t, newModule(), []string{p}, o)
			var res TestResult
			if jerr := json.Unmarshal(r.result, &res); jerr != nil {
				t.Fatalf("no result: %v", jerr)
			}
			if got := tree(t, filepath.Dir(out)); len(got) != 0 {
				t.Errorf("test wrote files: %v", keys(got))
			}
			if tc.ok {
				if err != nil || !res.OK || res.Files != 2 || len(res.Bad) != 0 {
					t.Errorf("err %v, result %+v", err, res)
				}
				return
			}
			if err == nil || res.OK || len(res.Bad) != 1 || !strings.HasPrefix(res.Bad[0], "b.txt: ") {
				t.Errorf("err %v, result %+v", err, res)
			}
			if err != nil && core.AsAppError(err).Message != "1 file is damaged" {
				t.Errorf("message = %q", core.AsAppError(err).Message)
			}
		})
	}
	// a truncated tar.gz stops the test with the rest of the archive bad
	tg := gzBytes(tarBytes(t, sample))
	p := write(t, filepath.Join(t.TempDir(), "cut.tar.gz"), tg[:len(tg)/2])
	if sniff(p) != "tar.gz" {
		t.Skip("truncated archive no longer sniffs")
	}
	_, _, err := runJob(t, newModule(), []string{p}, o)
	if err == nil {
		t.Error("a truncated tar.gz tested fine")
	}
}

// ---- passwords

func TestSevenZipPasswords(t *testing.T) {
	m := newModule()
	entries := []fe{{name: "secret.txt", data: "top secret " + pseudo(500)}, {name: "n.txt", data: "n"}}
	p := write(t, filepath.Join(t.TempDir(), "locked.7z"), sevenZip(t, entries, "s3cret!pw"))
	good := m.sec.put("s3cret!pw")
	wrong := m.sec.put("nope-nope")

	l, err := m.list(context.Background(), p, "")
	if err != nil || l.Files != 2 {
		t.Fatalf("list = %+v, %v", l, err)
	}
	// wrong password: refused, nothing left behind, password not in the error or logs
	o := DefaultOptions()
	o.PasswordRef = wrong
	r, out, err := runJob(t, m, []string{p}, o)
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeValidation || ae.Message != "That password didn't open it." || ae.Fields["password"] != "wrong" {
		t.Fatalf("wrong password error = %v", err)
	}
	if got := tree(t, out); len(got) != 0 {
		t.Errorf("files left after a wrong password: %v", keys(got))
	}
	checkNoSecret(t, "nope-nope", err, r)
	// no password at all: still refused
	if _, _, err := runJob(t, m, []string{p}, DefaultOptions()); err == nil {
		t.Error("an encrypted 7z unpacked without a password")
	}
	// the right one
	o.PasswordRef = good
	r, _, err = runJob(t, m, []string{p}, o)
	if err != nil {
		t.Fatal(err)
	}
	got := tree(t, extractResult(t, r).Folder)
	if got["secret.txt"] != entries[0].data || got["n.txt"] != "n" {
		t.Errorf("unpacked %v", keys(got))
	}
	checkNoSecret(t, "s3cret!pw", nil, r)
	// test action with the right and wrong password
	o.Action = ActionTest
	if _, _, err := runJob(t, m, []string{p}, o); err != nil {
		t.Errorf("test with the right password: %v", err)
	}
	o.PasswordRef = wrong
	if _, _, err := runJob(t, m, []string{p}, o); passwordField(err) != "wrong" {
		t.Errorf("test with a wrong password: %v", err)
	}
	// a forgotten reference
	m.sec.drop(good)
	o.PasswordRef = good
	_, _, err = runJob(t, m, []string{p}, o)
	if ae := core.AsAppError(err); ae == nil || ae.Message != "Enter the password again." || ae.Fields["password"] != "needed" {
		t.Errorf("forgotten ref error = %v", err)
	}
}

func checkNoSecret(t *testing.T, secret string, err error, r *rec) {
	t.Helper()
	if err != nil && strings.Contains(fmt.Sprintf("%v %+v", err, core.AsAppError(err)), secret) {
		t.Error("the password is in the error")
	}
	for _, l := range r.logs {
		if strings.Contains(l, secret) {
			t.Error("the password is in the log")
		}
	}
	if strings.Contains(string(r.result), secret) {
		t.Error("the password is in the result")
	}
}

func TestPasswordErrorMapping(t *testing.T) {
	rar := func(pw string) *archive { return &archive{format: "rar", password: pw} }
	for _, tc := range []struct {
		name  string
		a     *archive
		err   error
		enc   bool
		field string
		msg   string
	}{
		{"rar bad password", rar("x"), rardecode.ErrBadPassword, false, "wrong", "That password didn't open it."},
		{"rar names encrypted", rar(""), rardecode.ErrArchiveEncrypted, false, "needed", "This archive needs a password."},
		{"rar files encrypted", rar(""), rardecode.ErrArchivedFileEncrypted, true, "needed", "This archive needs a password."},
		{"rar wrong key bad crc", rar("x"), rardecode.ErrBadFileChecksum, true, "wrong", ""},
		{"rar bad crc plain", rar("x"), rardecode.ErrBadFileChecksum, false, "", "This file is damaged"},
		{"rar plain damage", rar(""), rardecode.ErrCorruptBlockHeader, false, "", "This file is damaged"},
		{"7z wrong via crc", &archive{format: "7z", password: "x"}, errCRC, false, "wrong", ""},
		{"7z crc no password", &archive{format: "7z"}, errCRC, false, "", "This file is damaged"},
	} {
		err := tc.a.mapRead(fmt.Errorf("wrapped: %w", tc.err), tc.enc)
		ae := core.AsAppError(err)
		if ae == nil {
			t.Errorf("%s: %v", tc.name, err)
			continue
		}
		if got := ae.Fields["password"]; got != tc.field {
			t.Errorf("%s: password field = %q, want %q", tc.name, got, tc.field)
		}
		if tc.msg != "" && ae.Message != tc.msg {
			t.Errorf("%s: message = %q, want %q", tc.name, ae.Message, tc.msg)
		}
	}
	if err := (&archive{format: "zip"}).mapRead(errors.New("x"), false); core.AsAppError(err).Message != "This file is damaged" {
		t.Errorf("generic = %v", err)
	}
	if err := (&archive{}).mapRead(context.Canceled, false); !errors.Is(err, context.Canceled) {
		t.Errorf("cancel was mapped: %v", err)
	}
}

func TestEncryptedZipIsRefusedClearly(t *testing.T) {
	b := zipBytes(t, []fe{{name: "a.txt", data: "a"}}, false)
	// set the "encrypted" bit in both headers (general-purpose flag)
	for i := 0; i+8 < len(b); i++ {
		if (b[i] == 'P' && b[i+1] == 'K' && b[i+2] == 3 && b[i+3] == 4) || (b[i] == 'P' && b[i+1] == 'K' && b[i+2] == 1 && b[i+3] == 2) {
			off := i + 6
			if b[i+2] == 1 {
				off = i + 8
			}
			b[off] |= 1
		}
	}
	p := write(t, filepath.Join(t.TempDir(), "enc.zip"), b)
	l, err := newModule().list(context.Background(), p, "")
	if err != nil || !l.Encrypted || !l.Entries[0].Encrypted {
		t.Fatalf("list = %+v, %v", l, err)
	}
	_, out, err := runJob(t, newModule(), []string{p}, DefaultOptions())
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "password-protected zips") {
		t.Fatalf("err = %v", err)
	}
	if got := tree(t, out); len(got) != 0 {
		t.Errorf("files = %v", keys(got))
	}
}

func TestSecretsStore(t *testing.T) {
	s := newSecrets()
	now := time.Now()
	s.now = func() time.Time { return now }
	ref := s.put("pw")
	if pw, ok := s.get(ref); !ok || pw != "pw" {
		t.Fatal("get after put")
	}
	if ref2 := s.put("pw"); ref2 == ref {
		t.Error("references repeat")
	}
	now = now.Add(secretTTL + time.Minute)
	if _, ok := s.get(ref); ok {
		t.Error("an expired password is still there")
	}
	ref3 := s.put("x")
	s.drop(ref3)
	if _, ok := s.get(ref3); ok {
		t.Error("drop did nothing")
	}
}

// ---- validate

func TestValidate(t *testing.T) {
	m := newModule()
	dir := t.TempDir()
	zp := write(t, filepath.Join(dir, "a.zip"), zipBytes(t, sample, false))
	txt := write(t, filepath.Join(dir, "a.txt"), []byte("plain"))
	opts := func(f func(o *Options)) json.RawMessage {
		o := DefaultOptions()
		f(&o)
		b, _ := json.Marshal(o)
		return b
	}
	for _, tc := range []struct {
		name   string
		inputs []string
		opts   json.RawMessage
		field  string // "" = valid
	}{
		{"extract an archive", []string{zp}, opts(func(*Options) {}), ""},
		{"empty options", []string{zp}, json.RawMessage(`{}`), ""},
		{"no inputs", nil, opts(func(*Options) {}), "inputs"},
		{"not an archive", []string{txt}, opts(func(*Options) {}), "inputs.0"},
		{"missing file", []string{filepath.Join(dir, "gone.zip")}, opts(func(*Options) {}), "inputs.0"},
		{"test needs archives too", []string{txt}, opts(func(o *Options) { o.Action = ActionTest }), "inputs.0"},
		{"unknown action", []string{zp}, opts(func(o *Options) { o.Action = "burn" }), "action"},
		{"unknown dest", []string{zp}, opts(func(o *Options) { o.Dest = "moon" }), "dest"},
		{"folder dest needs a folder", []string{zp}, opts(func(o *Options) { o.Dest = DestFolder }), "folder"},
		{"folder must be absolute", []string{zp}, opts(func(o *Options) { o.Dest, o.Folder = DestFolder, "rel/dir" }), "folder"},
		{"folder must exist", []string{zp}, opts(func(o *Options) { o.Dest, o.Folder = DestFolder, filepath.Join(dir, "nope") }), "folder"},
		{"folder ok", []string{zp}, opts(func(o *Options) { o.Dest, o.Folder = DestFolder, dir }), ""},
		{"pack any existing file", []string{txt}, opts(func(o *Options) { o.Action = ActionPack }), ""},
		{"pack a folder", []string{dir}, opts(func(o *Options) { o.Action = ActionPack }), ""},
		{"pack needs inputs", nil, opts(func(o *Options) { o.Action = ActionPack }), "inputs"},
		{"pack missing input", []string{filepath.Join(dir, "gone")}, opts(func(o *Options) { o.Action = ActionPack }), "inputs.0"},
		{"pack bad format", []string{txt}, opts(func(o *Options) { o.Action, o.PackFormat = ActionPack, "rar" }), "packFormat"},
		{"pack bad name", []string{txt}, opts(func(o *Options) { o.Action, o.PackName = ActionPack, "a/b" }), "packName"},
		{"unknown password ref", []string{zp}, opts(func(o *Options) { o.PasswordRef = "nope" }), "password"},
		{"unknown option", []string{zp}, json.RawMessage(`{"action":"extract","bogus":1}`), "?"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := m.Validate(tc.inputs, tc.opts)
			switch {
			case tc.field == "" && err != nil:
				t.Errorf("unexpected: %v", err)
			case tc.field != "" && err == nil:
				t.Error("accepted")
			case tc.field != "" && err != nil:
				ae := core.AsAppError(err)
				if ae == nil || ae.Code != core.CodeValidation {
					t.Fatalf("not a validation error: %v", err)
				}
				if _, ok := ae.Fields[tc.field]; tc.field != "?" && !ok {
					t.Errorf("fields = %v, want %q", ae.Fields, tc.field)
				}
			}
		})
	}
}

func TestRunRefusesUnknownAction(t *testing.T) {
	o := DefaultOptions()
	o.Action = "burn"
	_, _, err := runJob(t, newModule(), nil, o)
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation {
		t.Errorf("err = %v", err)
	}
}

func TestExtensionsCoverTheSpec(t *testing.T) {
	for _, e := range []string{".rar", ".zip", ".7z", ".tar", ".tgz", ".gz", ".001"} {
		if !contains(Extensions, e) {
			t.Errorf("Extensions lacks %s", e)
		}
	}
}
