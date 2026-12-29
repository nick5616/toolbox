package projectdocs

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time        { return c.t }
func (c *clock) add(dur time.Duration) { c.t = c.t.Add(dur) }

func histDocs(t *testing.T) (*Docs, *clock, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "projects")
	c := &clock{t: time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC)}
	d := &Docs{Store: &memStore{m: map[string]core.StoredProject{}}, Root: root, Kind: core.ProjectPicks, Now: c.now,
		Loses: func(old, next string) bool { return len(next) < len(old)-10 }}
	return d, c, base
}

func reasonsOf(t *testing.T, d *Docs, id string) []string {
	t.Helper()
	vs, err := d.Versions(id)
	if err != nil {
		t.Fatal(err)
	}
	out := []string{}
	for _, v := range vs {
		out = append(out, v.Reason)
	}
	return out
}

func TestSaveWritesAutoOnceEveryTenMinutes(t *testing.T) {
	ctx := context.Background()
	d, c, base := histDocs(t)
	info, _ := d.Create(ctx, "A", doc{})
	for i := 0; i < 3600; i += 1 {
		c.add(time.Second)
		if _, err := d.Save(ctx, info.ID, "A", doc{Paths: []string{strings.Repeat("x", i%7+1)}}); err != nil {
			t.Fatal(err)
		}
	}
	vs, _ := d.Versions(info.ID)
	if len(vs) < 5 || len(vs) > 7 {
		t.Fatalf("%d versions in an hour", len(vs))
	}
	for _, v := range vs {
		if v.Reason != ReasonAuto {
			t.Fatalf("reason %s", v.Reason)
		}
	}
	// Nothing outside <base>/project-history was created, and projects/ is untouched.
	if _, err := os.Stat(d.Root); err == nil {
		t.Fatal("project folder created by history")
	}
	if _, err := os.Stat(filepath.Join(base, "project-history", info.ID)); err != nil {
		t.Fatal(err)
	}
}

func TestSaveSameDataWritesNothing(t *testing.T) {
	ctx := context.Background()
	d, c, _ := histDocs(t)
	info, _ := d.Create(ctx, "A", doc{Paths: []string{"a"}})
	c.add(time.Hour)
	if _, err := d.Save(ctx, info.ID, "A", doc{Paths: []string{"a"}}); err != nil {
		t.Fatal(err)
	}
	if got := reasonsOf(t, d, info.ID); len(got) != 0 {
		t.Fatalf("versions %v", got)
	}
}

func TestBeforeLossThrottledAndWinsOverAuto(t *testing.T) {
	ctx := context.Background()
	d, c, _ := histDocs(t)
	big := doc{Paths: []string{strings.Repeat("a", 100)}}
	info, _ := d.Create(ctx, "A", big)
	c.add(time.Hour)
	// Due for auto and a loss: before-loss wins, one file.
	if _, err := d.Save(ctx, info.ID, "A", doc{}); err != nil {
		t.Fatal(err)
	}
	if got := reasonsOf(t, d, info.ID); len(got) != 1 || got[0] != ReasonBeforeLoss {
		t.Fatalf("got %v", got)
	}
	// Undo clicks: more losses within a minute add nothing.
	for i := 0; i < 5; i++ {
		c.add(5 * time.Second)
		if _, err := d.Save(ctx, info.ID, "A", doc{Paths: []string{strings.Repeat("b", 100)}}); err != nil {
			t.Fatal(err)
		}
		if _, err := d.Save(ctx, info.ID, "A", doc{}); err != nil {
			t.Fatal(err)
		}
	}
	if got := reasonsOf(t, d, info.ID); len(got) != 1 {
		t.Fatalf("got %v", got)
	}
	// After a minute a loss is kept again.
	c.add(2 * time.Minute)
	_, _ = d.Save(ctx, info.ID, "A", doc{Paths: []string{strings.Repeat("c", 100)}})
	_, _ = d.Save(ctx, info.ID, "A", doc{})
	if got := reasonsOf(t, d, info.ID); len(got) != 2 {
		t.Fatalf("got %v", got)
	}
}

func TestRescueAndReadVersion(t *testing.T) {
	d, _, _ := histDocs(t)
	d.Rescue("p1", `{"x":1}`)
	d.Rescue("p1", `{"x":2}`)
	vs, _ := d.Versions("p1")
	if len(vs) != 2 || vs[0].Reason != ReasonRescue {
		t.Fatalf("%+v", vs)
	}
	if vs[0].ID == vs[1].ID {
		t.Fatal("clash not resolved")
	}
	got, err := d.ReadVersion("p1", vs[1].ID)
	if err != nil || got != `{"x":1}` {
		t.Fatalf("%q %v", got, err)
	}
	for _, bad := range []string{"../x", "a/b", `a\b`, "", "..", "nope.json.gz", "x"} {
		if _, err := d.ReadVersion("p1", bad); !core.IsCode(err, core.CodeValidation) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if _, err := d.ReadVersion("../p1", vs[0].ID); err == nil {
		t.Error("bad id accepted")
	}
}

func TestRestoreRoundTripAndDelete(t *testing.T) {
	ctx := context.Background()
	d, c, _ := histDocs(t)
	info, _ := d.Create(ctx, "Mine", doc{Paths: []string{"one"}})
	c.add(time.Hour)
	if _, err := d.Save(ctx, info.ID, "Mine", doc{Paths: []string{"two"}}); err != nil {
		t.Fatal(err)
	}
	vs, _ := d.Versions(info.ID)
	if len(vs) != 1 {
		t.Fatalf("%v", vs)
	}
	c.add(time.Second)
	if _, err := d.Restore(ctx, info.ID, vs[0].ID); err != nil {
		t.Fatal(err)
	}
	got, _ := Get[doc](ctx, d, info.ID)
	if len(got.Paths) != 1 || got.Paths[0] != "one" {
		t.Fatalf("%+v", got)
	}
	if r := reasonsOf(t, d, info.ID); r[0] != ReasonBeforeRestore {
		t.Fatalf("%v", r)
	}
	// Delete, then Restore brings it back.
	c.add(time.Second)
	if err := d.Delete(ctx, info.ID); err != nil {
		t.Fatal(err)
	}
	vs, _ = d.Versions(info.ID)
	if vs[0].Reason != ReasonBeforeDelete {
		t.Fatalf("%v", vs)
	}
	back, err := d.Restore(ctx, info.ID, vs[0].ID)
	if err != nil || back.Name != "Restored project" {
		t.Fatalf("%+v %v", back, err)
	}
	got, err = Get[doc](ctx, d, info.ID)
	if err != nil || got.Paths[0] != "one" {
		t.Fatalf("%+v %v", got, err)
	}
	// Wrong kind is refused.
	other := &Docs{Store: d.Store, Root: d.Root, Kind: core.ProjectVideo, Now: c.now}
	if _, err := other.Restore(ctx, info.ID, vs[0].ID); !core.IsCode(err, core.CodeNotFound) {
		t.Fatalf("%v", err)
	}
}

func TestPruneHistory(t *testing.T) {
	d, c, base := histDocs(t)
	now := c.t
	write := func(id string, ago time.Duration) {
		c.t = now.Add(-ago)
		if err := d.writeVersion(id, ReasonAuto, "{}"); err != nil {
			t.Fatal(err)
		}
	}
	// Two weeks old: kept. Three older days, two versions on the first day.
	write("p", 14*24*time.Hour)
	write("p", 40*24*time.Hour)
	write("p", 40*24*time.Hour+time.Hour)
	write("p", 41*24*time.Hour)
	// A project whose only versions are old keeps its newest.
	write("q", 90*24*time.Hour)
	write("q", 90*24*time.Hour+time.Hour)
	if err := os.MkdirAll(filepath.Join(base, "project-history", "empty"), 0o755); err != nil {
		t.Fatal(err)
	}
	PruneHistory(d.Root, now)
	if vs, _ := d.Versions("p"); len(vs) != 3 {
		t.Fatalf("p: %d", len(vs))
	}
	if vs, _ := d.Versions("q"); len(vs) != 1 {
		t.Fatalf("q: %d", len(vs))
	}
	if _, err := os.Stat(filepath.Join(base, "project-history", "empty")); err == nil {
		t.Fatal("empty folder stays")
	}
}

func TestRescueRunKeepsFirstLatestAndAboutOnePerMinute(t *testing.T) {
	d, c, _ := histDocs(t)
	for i := 0; i < 1800; i++ { // an hour of refused autosaves, one every 2 s
		c.add(2 * time.Second)
		d.Rescue("p1", `{"n":`+strings.Repeat("1", i%5+1)+`,"i":"`+time.Duration(i).String()+`"}`)
	}
	vs, _ := d.Versions("p1")
	if len(vs) < 30 || len(vs) > 70 {
		t.Fatalf("%d rescue versions in an hour", len(vs))
	}
	latest, err := d.ReadVersion("p1", vs[0].ID)
	if err != nil || !strings.Contains(latest, `"i":"1.799µs"`) {
		t.Fatalf("newest rescue isn't the latest document: %q %v", latest, err)
	}
	first, _ := d.ReadVersion("p1", vs[len(vs)-1].ID)
	if !strings.Contains(first, `"i":"0s"`) {
		t.Fatalf("first rescue of the run is gone: %q", first)
	}
}
