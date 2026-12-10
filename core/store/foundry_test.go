package store

import (
	"context"
	"testing"

	"toolbox/core"
	"toolbox/core/foundry"
)

func TestFoundryItemNumbersAndItems(t *testing.T) {
	ctx := context.Background()
	fs := openTemp(t).FoundryStore()
	for want := 1; want <= 3; want++ {
		n, err := fs.NextItemNumber(ctx)
		if err != nil || n != want {
			t.Fatalf("next = %d %v, want %d", n, err, want)
		}
	}
	now := core.NowMillis()
	mk := func(id, proj string, st foundry.Stage, pri float64, doneAt int64) foundry.Item {
		return foundry.Item{ID: id, ProjectID: proj, Title: "Title " + id, Request: "req " + id, Stage: st, Priority: pri, CreatedAt: now, UpdatedAt: now, DoneAt: doneAt}
	}
	for _, it := range []foundry.Item{
		mk("F-1", "a", foundry.StageQueued, 2, 0),
		mk("F-2", "a", foundry.StageBuilding, 1, 0),
		mk("F-3", "b", foundry.StageDone, 3, now),
		mk("F-4", "b", foundry.StageDone, 4, now-30*24*3600*1000),
	} {
		if err := fs.SaveItem(ctx, it); err != nil {
			t.Fatal(err)
		}
	}
	got, ok, err := fs.Item(ctx, "F-1")
	if err != nil || !ok || got.Checks == nil || got.Commits == nil || got.Title != "Title F-1" {
		t.Fatalf("item = %+v %v %v", got, ok, err)
	}
	if _, ok, _ := fs.Item(ctx, "F-99"); ok {
		t.Fatal("missing item found")
	}
	ids := func(f foundry.ItemFilter) []string {
		items, err := fs.Items(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, it := range items {
			out = append(out, it.ID)
		}
		return out
	}
	eq := func(got []string, want ...string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("got %v want %v", got, want)
		}
		for i := range got {
			if got[i] != want[i] {
				t.Fatalf("got %v want %v", got, want)
			}
		}
	}
	eq(ids(foundry.ItemFilter{}), "F-2", "F-1", "F-3") // priority order; old done hidden
	eq(ids(foundry.ItemFilter{ProjectID: "b"}), "F-3")
	eq(ids(foundry.ItemFilter{Stages: []foundry.Stage{foundry.StageDone}}), "F-3", "F-4")
	eq(ids(foundry.ItemFilter{Stages: foundry.AllStages, DoneSince: 1}), "F-2", "F-1", "F-3", "F-4")
	eq(ids(foundry.ItemFilter{Search: "title f-1"}), "F-1")
	eq(ids(foundry.ItemFilter{Stages: foundry.AllStages, Limit: 2}), "F-2", "F-1")

	it := mk("F-1", "a", foundry.StageSpeccing, 2, 0)
	if err := fs.SaveItem(ctx, it); err != nil {
		t.Fatal(err)
	}
	if got, _, _ := fs.Item(ctx, "F-1"); got.Stage != foundry.StageSpeccing {
		t.Fatalf("update stage = %s", got.Stage)
	}
	if err := fs.DeleteItem(ctx, "F-1"); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := fs.Item(ctx, "F-1"); ok {
		t.Fatal("deleted item found")
	}
	if err := fs.SaveItem(ctx, foundry.Item{ID: "bogus"}); err == nil {
		t.Fatal("bad id accepted")
	}
}

func TestFoundryProjectsRunsCounters(t *testing.T) {
	ctx := context.Background()
	fs := openTemp(t).FoundryStore()
	if err := fs.SaveProject(ctx, foundry.Project{ID: "b", Path: "/b", Name: "B"}); err != nil {
		t.Fatal(err)
	}
	_ = fs.SaveProject(ctx, foundry.Project{ID: "a", Path: "/a", Name: "A"})
	_ = fs.SaveProject(ctx, foundry.Project{ID: "a", Path: "/a2", Name: "A2", Armed: true})
	ps, err := fs.Projects(ctx)
	if err != nil || len(ps) != 2 || ps[0].ID != "a" || ps[0].Path != "/a2" || !ps[0].Armed {
		t.Fatalf("projects = %+v %v", ps, err)
	}

	r1 := foundry.RunRecord{ID: "r1", ItemID: "F-1", ProjectID: "a", Kind: "build", Status: foundry.RunRunning, StartedAt: 100}
	r2 := foundry.RunRecord{ID: "r2", ItemID: "F-1", ProjectID: "a", Kind: "verify", Status: foundry.RunOK, StartedAt: 200, Cost: foundry.Cost{USD: 1.5, APIUSD: 1}}
	r3 := foundry.RunRecord{ID: "r3", ItemID: "", ProjectID: "", Kind: "scout", Status: foundry.RunOK, StartedAt: 300}
	for _, r := range []foundry.RunRecord{r1, r2, r3} {
		if err := fs.SaveRun(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	r1.Status, r1.EndedAt = foundry.RunInterrupted, 150
	_ = fs.SaveRun(ctx, r1)
	runs, _ := fs.Runs(ctx, "F-1")
	if len(runs) != 2 || runs[0].ID != "r1" || runs[0].Status != foundry.RunInterrupted || runs[1].Cost.APIUSD != 1 {
		t.Fatalf("runs = %+v", runs)
	}
	if open, _ := fs.OpenRuns(ctx); len(open) != 0 {
		t.Fatalf("open = %+v", open)
	}
	_ = fs.SaveRun(ctx, foundry.RunRecord{ID: "r4", ItemID: "F-2", Kind: "build", Status: foundry.RunRunning, StartedAt: 400})
	if open, _ := fs.OpenRuns(ctx); len(open) != 1 || open[0].ID != "r4" {
		t.Fatalf("open = %+v", open)
	}
	if b, _ := fs.RunsBetween(ctx, 150, 300); len(b) != 1 || b[0].ID != "r2" {
		t.Fatalf("between = %+v", b)
	}
	if b, _ := fs.RunsBetween(ctx, 150, 0); len(b) != 3 {
		t.Fatalf("open-ended between = %d", len(b))
	}

	for i, name := range []string{foundry.CountCollision, foundry.CountFixLoop} {
		if err := fs.AddCounter(ctx, "F-1", name, int64(i+1), int64(1000*(i+1))); err != nil {
			t.Fatal(err)
		}
	}
	cs, err := fs.Counters(ctx, 0, 0)
	if err != nil || len(cs) != 2 || cs[0].Name != foundry.CountCollision || cs[1].N != 2 {
		t.Fatalf("counters = %+v %v", cs, err)
	}
	if cs, _ = fs.Counters(ctx, 1500, 2500); len(cs) != 1 || cs[0].Name != foundry.CountFixLoop {
		t.Fatalf("ranged counters = %+v", cs)
	}
}

func TestFoundrySettingsDefaultsAndMerge(t *testing.T) {
	db := openTemp(t)
	ss := db.FoundrySettings()
	got, err := ss.Load()
	if err != nil || got.MaxAgents != 4 || got.Defaults.Models["build"] != "sonnet" {
		t.Fatalf("defaults = %+v %v", got, err)
	}
	got.MaxAgents = 2
	got.ReposFolder = "/repos"
	got.Defaults.Models = map[string]string{"build": "opus"} // other kinds missing on purpose
	if err := ss.Save(got); err != nil {
		t.Fatal(err)
	}
	back, err := ss.Load()
	if err != nil || back.MaxAgents != 2 || back.ReposFolder != "/repos" {
		t.Fatalf("saved = %+v %v", back, err)
	}
	if back.Defaults.Models["build"] != "opus" || back.Defaults.Models["spec"] != "opus" || back.Defaults.Efforts["verify"] != "low" || back.Defaults.Caps["verify"] != 0.5 {
		t.Fatalf("merge = %+v", back.Defaults)
	}
}
