package notes_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/notes"
	"toolbox/core/store"
	"toolbox/core/trash"
)

type rig struct {
	nb      *notes.Notebook
	lib     string
	root    string
	history string
	trash   *trash.Fake
	now     time.Time
	events  *recorder
}

type recorder struct {
	mu  sync.Mutex
	got []notes.Changed
}

func (r *recorder) Emit(name string, data any) {
	if name != notes.EventChanged {
		return
	}
	r.mu.Lock()
	r.got = append(r.got, data.(notes.Changed))
	r.mu.Unlock()
}

func newRig(t *testing.T) *rig {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	r := &rig{lib: t.TempDir(), history: filepath.Join(t.TempDir(), "hist"), trash: &trash.Fake{},
		now: time.Date(2026, 12, 13, 14, 5, 0, 0, time.Local), events: &recorder{}}
	r.root = filepath.Join(r.lib, "Notes")
	r.nb = notes.New(notes.Config{
		Root: func() string { return r.root }, Library: func() string { return r.lib },
		HistoryDir: r.history, Store: db, Trash: r.trash, Emit: r.events,
		Now: func() time.Time { return r.now },
	})
	t.Cleanup(func() { r.nb.Close(); db.Close() })
	return r
}

func (r *rig) write(t *testing.T, rel, content string) {
	t.Helper()
	p := filepath.Join(r.root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSaveOpenRoundTripAndIndex(t *testing.T) {
	r := newRig(t)
	res, err := r.nb.Save("Projects/Synth", "# Synth build\n\nSee [[Filter]] #synth\n", 0, false)
	if err != nil || res.Conflict || res.MTime == 0 || res.Title != "Synth build" {
		t.Fatalf("save = %+v, %v", res, err)
	}
	d, err := r.nb.Open("Projects/Synth.md")
	if err != nil || d.Title != "Synth build" || d.MTime != res.MTime || !strings.Contains(d.Content, "[[Filter]]") {
		t.Fatalf("open = %+v, %v", d, err)
	}
	l, err := r.nb.List()
	if err != nil || len(l.Notes) != 1 || !reflect.DeepEqual(l.Notes[0].Tags, []string{"synth"}) || !reflect.DeepEqual(l.Folders, []string{"Projects"}) {
		t.Fatalf("list = %+v, %v", l, err)
	}
	links, _ := r.nb.LinksOf("Projects/Synth")
	if len(links) != 1 || links[0].Target != "filter" {
		t.Errorf("links = %+v", links)
	}
	if len(r.events.got) == 0 {
		t.Error("no change event")
	}
	// No temp files are left behind.
	ents, _ := os.ReadDir(filepath.Join(r.root, "Projects"))
	if len(ents) != 1 {
		t.Errorf("folder has %d entries", len(ents))
	}
}

func TestSaveConflict(t *testing.T) {
	r := newRig(t)
	res, _ := r.nb.Save("a", "one", 0, false)
	// Someone else edits the file.
	r.write(t, "a.md", "two")
	later := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(filepath.Join(r.root, "a.md"), later, later); err != nil {
		t.Fatal(err)
	}
	c, err := r.nb.Save("a", "mine", res.MTime, false)
	if err != nil || !c.Conflict || c.DiskTime == 0 {
		t.Fatalf("conflict = %+v, %v", c, err)
	}
	if b, _ := os.ReadFile(filepath.Join(r.root, "a.md")); string(b) != "two" {
		t.Errorf("a conflict must not write: %q", b)
	}
	f, err := r.nb.Save("a", "mine", res.MTime, true)
	if err != nil || f.Conflict {
		t.Fatalf("force = %+v, %v", f, err)
	}
	if b, _ := os.ReadFile(filepath.Join(r.root, "a.md")); string(b) != "mine" {
		t.Errorf("forced save: %q", b)
	}
}

func TestHistoryKeepsPreviousVersionAndPrunes(t *testing.T) {
	r := newRig(t)
	r.nb.Save("n", "v1", 0, false)
	vs, _ := r.nb.Versions("n")
	if len(vs) != 0 {
		t.Fatalf("a new note has no previous version: %v", vs)
	}
	r.nb.Save("n", "v2", 0, false)
	vs, _ = r.nb.Versions("n")
	if len(vs) != 1 {
		t.Fatalf("versions = %v", vs)
	}
	if got, _ := r.nb.ReadVersion("n", vs[0].ID); got != "v1" {
		t.Errorf("version text = %q", got)
	}
	// A save a minute later is inside the snapshot window; one 5 minutes later is not.
	r.now = r.now.Add(time.Minute)
	r.nb.Save("n", "v3", 0, false)
	if vs, _ = r.nb.Versions("n"); len(vs) != 1 {
		t.Errorf("snapshot window: %v", vs)
	}
	r.now = r.now.Add(5 * time.Minute)
	r.nb.Save("n", "v4", 0, false)
	if vs, _ = r.nb.Versions("n"); len(vs) != 2 {
		t.Errorf("after the window: %v", vs)
	}
	if _, err := r.nb.ReadVersion("n", "../../x"); err == nil {
		t.Error("a version id must be validated")
	}
	r.now = r.now.AddDate(0, 0, 31)
	if removed := r.nb.PruneHistory(); removed != 2 {
		t.Errorf("pruned %d", removed)
	}
	if _, err := os.Stat(filepath.Join(r.history, "n.md")); err == nil {
		t.Error("the empty history folder stays")
	}
}

func TestBacklinksAndRename(t *testing.T) {
	r := newRig(t)
	r.write(t, "Filter.md", "# Filter\n")
	r.write(t, "Synth.md", "# Synth\nUses [[Filter]] and [[filter#Q|res]].\n")
	r.write(t, "Projects/Song.md", "# Song\nMade with [[Filter]] ![[Filter]]\n")
	r.write(t, "Other.md", "# Other\nthe filter mentioned in passing\n")
	if _, err := r.nb.Rescan(context.Background()); err != nil {
		t.Fatal(err)
	}
	bl, err := r.nb.Backlinks("Filter", 0)
	if err != nil || len(bl) != 2 {
		t.Fatalf("backlinks = %+v, %v", bl, err)
	}
	if !strings.Contains(bl[0].Snippet, "[[Filter]]") {
		t.Errorf("snippet = %q", bl[0].Snippet)
	}
	un, err := r.nb.Unlinked(context.Background(), "Filter", 0)
	if err != nil || len(un) != 1 || un[0].Path != "Other.md" {
		t.Fatalf("unlinked = %+v, %v", un, err)
	}

	res, err := r.nb.Rename("Filter", "Audio/Ladder Filter")
	if err != nil || res.Path != "Audio/Ladder Filter.md" || res.Updated != 2 {
		t.Fatalf("rename = %+v, %v", res, err)
	}
	if _, err := os.Stat(filepath.Join(r.root, "Filter.md")); err == nil {
		t.Error("old file remains")
	}
	b, _ := os.ReadFile(filepath.Join(r.root, "Synth.md"))
	if !strings.Contains(string(b), "[[Ladder Filter]]") || !strings.Contains(string(b), "[[Ladder Filter#Q|res]]") {
		t.Errorf("links not rewritten: %q", b)
	}
	if bl, _ := r.nb.Backlinks("Audio/Ladder Filter", 0); len(bl) != 2 {
		t.Errorf("backlinks after rename = %+v", bl)
	}
	if bl, _ := r.nb.Backlinks("Filter", 0); len(bl) != 0 {
		t.Errorf("old name still has backlinks: %+v", bl)
	}
	if _, err := r.nb.Rename("Synth", "Other"); err == nil {
		t.Error("rename onto an existing note must fail")
	}
	// The rewritten note kept its old text as a version.
	if vs, _ := r.nb.Versions("Synth"); len(vs) != 1 {
		t.Errorf("versions of a rewritten note = %v", vs)
	}
}

func TestRenameKeepsBareLinksWhenOnlyMoved(t *testing.T) {
	r := newRig(t)
	r.write(t, "A.md", "# A\n")
	r.write(t, "B.md", "[[A]] and [[a]]\n")
	r.nb.Rescan(context.Background())
	res, err := r.nb.Rename("A", "Sub/A")
	if err != nil || res.Updated != 0 {
		t.Fatalf("rename = %+v, %v", res, err)
	}
	if bl, _ := r.nb.Backlinks("Sub/A", 0); len(bl) != 1 {
		t.Errorf("bare links should still resolve: %+v", bl)
	}
}

func TestDailyAndAppend(t *testing.T) {
	r := newRig(t)
	d, err := r.nb.Daily("")
	if err != nil || d.Path != "Daily/2026-12-13.md" || !d.Created || !strings.HasPrefix(d.Content, "# 2026-12-13\n") {
		t.Fatalf("daily = %+v, %v", d, err)
	}
	again, err := r.nb.Daily("2026-12-13")
	if err != nil || again.Created || again.MTime != d.MTime {
		t.Errorf("second open = %+v, %v", again, err)
	}
	if _, err := r.nb.Daily("13/12/2026"); err == nil {
		t.Error("bad date accepted")
	}
	a, err := r.nb.Append("today", "- 14:05 ![[Music/loop.wav]]")
	if err != nil || !strings.HasSuffix(a.Content, "- 14:05 ![[Music/loop.wav]]\n") || a.Path != d.Path {
		t.Fatalf("append = %+v, %v", a, err)
	}
	if !strings.HasPrefix(a.Content, d.Content[:len(d.Content)-1]) {
		t.Errorf("append changed existing text: %q", a.Content)
	}
	n, err := r.nb.Append("Projects/New", "first line")
	if err != nil || !n.Created || n.Content != "# New\n\nfirst line\n" {
		t.Errorf("append to a missing note = %+v, %v", n, err)
	}
	if _, err := r.nb.Append("x", "  \n"); err == nil {
		t.Error("an empty append must fail")
	}
}

func TestCreateFromTemplateNeverOverwrites(t *testing.T) {
	r := newRig(t)
	a, err := r.nb.Create("Projects", "Bass patch", "patch-sheet")
	if err != nil || a.Path != "Projects/Bass patch.md" || !strings.Contains(a.Content, "# Bass patch") || !strings.Contains(a.Content, "2026-12-13") {
		t.Fatalf("create = %+v, %v", a, err)
	}
	b, err := r.nb.Create("Projects", "Bass patch", "patch-sheet")
	if err != nil || b.Path != "Projects/Bass patch 2.md" {
		t.Errorf("second create = %+v, %v", b, err)
	}
	if _, err := r.nb.Create("", "x", "nope"); err == nil {
		t.Error("unknown template accepted")
	}
	if _, err := r.nb.Create("../escape", "x", ""); err == nil {
		t.Error("a folder outside Notes accepted")
	}
	for _, tpl := range notes.Templates() {
		if !strings.Contains(tpl.Body, "{{title}}") {
			t.Errorf("template %s has no title", tpl.ID)
		}
	}
}

func TestOnlyInsideNotes(t *testing.T) {
	r := newRig(t)
	os.WriteFile(filepath.Join(r.lib, "outside.md"), []byte("secret"), 0o644)
	for _, bad := range []string{"../outside", "..\\outside.md", "/abs.md"} {
		if _, err := r.nb.Open(bad); err == nil {
			t.Errorf("Open(%q) worked", bad)
		}
		if _, err := r.nb.Save(bad, "x", 0, true); err == nil {
			t.Errorf("Save(%q) worked", bad)
		}
	}
	if _, err := os.Stat(filepath.Join(r.root, "..", "x.md")); err == nil {
		t.Error("wrote outside Notes")
	}
}

func TestSymlinkedFolderIsRefused(t *testing.T) {
	r := newRig(t)
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "leak.md"), []byte("# leak\n"), 0o644)
	os.MkdirAll(r.root, 0o755)
	if err := os.Symlink(outside, filepath.Join(r.root, "link")); err != nil {
		t.Skip("can't make symlinks here:", err)
	}
	if _, err := r.nb.Open("link/leak"); err == nil {
		t.Error("opened through a link out of Notes")
	}
	if _, err := r.nb.Save("link/new", "x", 0, true); err == nil {
		t.Error("saved through a link out of Notes")
	}
	r.nb.Rescan(context.Background())
	if l, _ := r.nb.List(); len(l.Notes) != 0 {
		t.Errorf("scan followed a link: %+v", l.Notes)
	}
}

func TestRescanSeesOutsideChanges(t *testing.T) {
	r := newRig(t)
	r.write(t, "a.md", "# A\n#one\n")
	r.write(t, "sub/b.md", "# B\n[[a]]\n")
	r.write(t, "ignore.txt", "x")
	r.write(t, ".hidden/c.md", "x")
	ch, err := r.nb.Rescan(context.Background())
	if err != nil || len(ch.Paths) != 2 {
		t.Fatalf("scan = %+v, %v", ch, err)
	}
	if ch, _ = r.nb.Rescan(context.Background()); len(ch.Paths) != 0 || len(ch.Removed) != 0 {
		t.Errorf("an idle rescan changed %+v", ch)
	}
	r.write(t, "a.md", "# A renamed\n#two\n")
	later := time.Now().Add(3 * time.Second)
	os.Chtimes(filepath.Join(r.root, "a.md"), later, later)
	os.Remove(filepath.Join(r.root, "sub", "b.md"))
	ch, _ = r.nb.Rescan(context.Background())
	if !reflect.DeepEqual(ch.Paths, []string{"a.md"}) || !reflect.DeepEqual(ch.Removed, []string{"sub/b.md"}) {
		t.Errorf("changes = %+v", ch)
	}
	l, _ := r.nb.List()
	if len(l.Notes) != 1 || l.Notes[0].Title != "A renamed" || !reflect.DeepEqual(l.Notes[0].Tags, []string{"two"}) {
		t.Errorf("list = %+v", l.Notes)
	}
	tags, _ := r.nb.Tags()
	if len(tags) != 1 || tags[0].Tag != "two" {
		t.Errorf("tags = %+v", tags)
	}
}

func TestTrashAndSearch(t *testing.T) {
	r := newRig(t)
	r.nb.Save("Projects/Garden bench", "# Garden bench\n", 0, false)
	r.nb.Save("Garden", "# Garden\n", 0, false)
	r.nb.Save("Idea about gardens", "# Idea\n", 0, false)
	rows, err := r.nb.SearchTitles("gard", 10)
	if err != nil || len(rows) != 3 || rows[0].Title != "Garden" {
		t.Fatalf("search = %+v, %v", rows, err)
	}
	if rows, _ := r.nb.SearchTitles("100%", 10); len(rows) != 0 {
		t.Errorf("wildcards leaked: %+v", rows)
	}
	if err := r.nb.Trash("Garden"); err != nil {
		t.Fatal(err)
	}
	if len(r.trash.Trashed) != 1 || !strings.HasSuffix(filepath.ToSlash(r.trash.Trashed[0]), "Notes/Garden.md") {
		t.Errorf("trashed = %v", r.trash.Trashed)
	}
	if l, _ := r.nb.List(); len(l.Notes) != 2 {
		t.Errorf("list after trash = %d", len(l.Notes))
	}
	r.trash.Off = true
	if err := r.nb.Trash("Idea about gardens"); err == nil {
		t.Error("trash without an OS trash must fail, never delete")
	}
	if _, err := os.Stat(filepath.Join(r.root, "Idea about gardens.md")); err != nil {
		t.Error("the note was removed anyway")
	}
}

func TestResolveEmbedAndRef(t *testing.T) {
	r := newRig(t)
	os.MkdirAll(filepath.Join(r.lib, "Music"), 0o755)
	loop := filepath.Join(r.lib, "Music", "loop.wav")
	os.WriteFile(loop, []byte("RIFF"), 0o644)
	outside := filepath.Join(t.TempDir(), "secret.png")
	os.WriteFile(outside, []byte("x"), 0o644)
	r.nb.Save("Other", "# Other\n", 0, false)

	e := r.nb.ResolveEmbed("Music/loop.wav|300")
	if !e.Found || e.Kind != notes.EmbedAudio || e.Path != loop || e.Rel != "Music/loop.wav" {
		t.Errorf("embed = %+v", e)
	}
	if e := r.nb.ResolveEmbed(loop); !e.Found {
		t.Errorf("absolute inside the library: %+v", e)
	}
	if e := r.nb.ResolveEmbed(outside); e.Found {
		t.Errorf("a file outside the library resolved: %+v", e)
	}
	if e := r.nb.ResolveEmbed("../" + filepath.Base(r.lib) + "/../../etc/hosts"); e.Found {
		t.Errorf("traversal resolved: %+v", e)
	}
	if e := r.nb.ResolveEmbed("Other"); !e.Found || e.Kind != notes.EmbedNote || e.NotePath != "Other.md" {
		t.Errorf("note embed = %+v", e)
	}
	if e := r.nb.ResolveEmbed("Nope.png"); e.Found {
		t.Errorf("missing resolved: %+v", e)
	}

	if got := r.nb.RefFor(loop); got != "![[Music/loop.wav]]" {
		t.Errorf("ref = %q", got)
	}
	if got := r.nb.RefFor(filepath.Join(r.root, "Projects", "x.md")); got != "[[Projects/x]]" {
		t.Errorf("note ref = %q", got)
	}
	if got := r.nb.RefFor(outside); !strings.HasPrefix(got, "[secret.png](<") {
		t.Errorf("outside ref = %q", got)
	}
	entry := r.nb.SendEntry([]string{loop}, "Transcript", "hello there", r.now)
	if entry != "- 14:05 ![[Music/loop.wav]]\n\n**Transcript** (14:05)\n\nhello there" {
		t.Errorf("entry = %q", entry)
	}
}

// TestScale reports the budgets of SPEC §B5 on 5,000 notes: open < 150 ms,
// backlinks < 50 ms, save < 30 ms. The limits here are 3x looser so a busy
// CI box doesn't flake; the measured numbers are logged.
func TestScale(t *testing.T) {
	if testing.Short() {
		t.Skip("scale test")
	}
	r := newRig(t)
	const N = 5000
	for i := 0; i < N; i++ {
		body := fmt.Sprintf("# Note %d\n\nSome text about topic %d. #t%d\n", i, i%50, i%20)
		if i%10 == 0 {
			body += "Links to [[Hub]] and [[Note 7]].\n"
		}
		r.write(t, fmt.Sprintf("f%d/note %d.md", i%25, i), body)
	}
	r.write(t, "Hub.md", "# Hub\n")
	start := time.Now()
	if _, err := r.nb.Rescan(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Logf("first scan of %d notes: %v", N, time.Since(start))

	timeIt := func(name string, limit time.Duration, f func()) {
		best := time.Hour
		for i := 0; i < 5; i++ {
			s := time.Now()
			f()
			if d := time.Since(s); d < best {
				best = d
			}
		}
		t.Logf("%s: %v (budget %v)", name, best, limit/3)
		if best > limit {
			t.Errorf("%s took %v, over %v", name, best, limit)
		}
	}
	timeIt("open", 450*time.Millisecond, func() { r.nb.Open("f1/note 1.md") })
	timeIt("backlinks", 150*time.Millisecond, func() {
		bl, err := r.nb.Backlinks("Hub", 0)
		if err != nil || len(bl) != 100 {
			t.Errorf("backlinks = %d, %v", len(bl), err)
		}
	})
	i := 0
	timeIt("save", 90*time.Millisecond, func() {
		i++
		if _, err := r.nb.Save("f1/note 1.md", fmt.Sprintf("# Note 1\n\nedit %d [[Hub]]\n", i), 0, true); err != nil {
			t.Error(err)
		}
	})
	timeIt("idle rescan", 600*time.Millisecond, func() { r.nb.Rescan(context.Background()) })
	timeIt("title search", 150*time.Millisecond, func() { r.nb.SearchTitles("note 12", 20) })
	un := time.Now()
	r.nb.Unlinked(context.Background(), "Hub", 30)
	t.Logf("unlinked mentions: %v", time.Since(un))
}

func TestErrorsAreAppErrors(t *testing.T) {
	r := newRig(t)
	_, err := r.nb.Open("missing")
	if ae, ok := err.(*core.AppError); !ok || ae.Code != core.CodeNotFound {
		t.Errorf("err = %#v", err)
	}
}
