package foundry_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/foundry/agent"
	"toolbox/core/foundry/brief"
	"toolbox/core/foundry/claims"
	"toolbox/core/foundry/cmdrun"
	gitfd "toolbox/core/foundry/git"
	"toolbox/core/foundry/fixture"
	"toolbox/core/foundry/prompt"
	"toolbox/core/foundry/scan"
	"toolbox/core/store"
)

// TestRealFactorySmoke runs one feature through the whole factory with the
// real Claude Code CLI on Haiku, in a throwaway fixture repo (CLAUDE.md:
// Haiku only, under .dev/foundry, ≤ $1). Run it by hand:
//
//	TOOLBOX_FOUNDRY_REAL=1 TOOLBOX_FOUNDRY_SMOKE_DIR=<repo>/.dev/foundry/smoke \
//	  [TOOLBOX_FOUNDRY_HOOK_EXE=<a toolbox build>] go test ./core/foundry/ -run TestRealFactorySmoke -v
func TestRealFactorySmoke(t *testing.T) {
	if os.Getenv("TOOLBOX_FOUNDRY_REAL") != "1" {
		t.Skip("set TOOLBOX_FOUNDRY_REAL=1 to run the real factory")
	}
	root := os.Getenv("TOOLBOX_FOUNDRY_SMOKE_DIR")
	if root == "" || !strings.Contains(filepath.ToSlash(root), "/.dev/foundry/") {
		t.Skip("TOOLBOX_FOUNDRY_SMOKE_DIR must be a folder under .dev/foundry/")
	}
	claude, err := agent.Find(os.Getenv("TOOLBOX_FOUNDRY_CLAUDE"), exec.LookPath)
	if err != nil {
		t.Skipf("claude not found: %v", err)
	}
	run := filepath.Join(root, time.Now().Format("20060102-150405"))
	repos := filepath.Join(run, "repos")
	if _, err := fixture.Make(filepath.Join(repos, "calc"), "python"); err != nil {
		t.Fatal(err)
	}
	support := filepath.Join(run, "support")
	tmp := filepath.Join(support, "tmp")
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(filepath.Join(support, "toolbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// Haiku everywhere, low effort, small caps: the whole run stays well under $1.
	st := foundry.DefaultSettings()
	for k := range st.Defaults.Models {
		st.Defaults.Models[k] = "haiku"
		st.Defaults.Efforts[k] = "low"
		st.Defaults.Caps[k] = 0.25
	}
	st.Critic, st.MaxFixLoops, st.Escalate, st.MaxAgents = "off", 1, false, 2
	st.ItemUSD, st.DailyUSD = 1, 1
	if err := db.FoundrySettings().Save(st); err != nil {
		t.Fatal(err)
	}
	var hook []string
	if exe := os.Getenv("TOOLBOX_FOUNDRY_HOOK_EXE"); exe != "" {
		hook = []string{exe, foundry.HookArg}
	}
	fp := foundry.Paths{Root: filepath.Join(support, "foundry")}
	g := gitfd.NewClient("")
	eng := foundry.New(foundry.Options{
		Store: db.FoundryStore(), Runner: agent.NewClaudeCode(claude),
		Scanner: scan.NewWith(g), Briefer: brief.NewWith(g), Git: g,
		Claims: claims.New(fp.ClaimsDir()), Prompts: prompt.New(), Commands: cmdrun.New(),
		Secrets: foundry.FileSecrets{Path: fp.APIKeyFile()}, Emitter: core.NopEmitter{},
		Settings: db.FoundrySettings(), Paths: fp, HookCommand: hook, TmpDir: tmp,
		ClaudePath: func() string { return claude },
		GitOK:      func() bool { return true },
	})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	if err := eng.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer eng.Stop()

	if err := eng.SetReposFolder(ctx, repos); err != nil {
		t.Fatal(err)
	}
	ps, err := eng.Projects(ctx)
	if err != nil || len(ps) != 1 {
		t.Fatalf("projects %v %v", ps, err)
	}
	p := ps[0]
	t.Logf("project %s: stack %v, test %v", p.ID, p.Scan.Stack, p.TestCmd)
	if _, err := eng.Arm(ctx, p.ID, foundry.ApprovalHash(p)); err != nil {
		t.Fatal(err)
	}
	items, err := eng.AddItems(ctx, []foundry.NewItem{{ProjectID: p.ID,
		Request: "Add a subtract(a, b) function to calc.py that returns a - b, with a unit test next to the existing ones."}})
	if err != nil || len(items) != 1 {
		t.Fatalf("add %v %v", items, err)
	}
	id := items[0].ID

	wait := func(want ...foundry.Stage) foundry.Item {
		t.Helper()
		last := foundry.Stage("")
		for {
			it, err := eng.Item(ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			if it.Stage != last {
				t.Logf("%s: %s %s", id, it.Stage, it.Waiting)
				last = it.Stage
			}
			for _, w := range want {
				if it.Stage == w {
					return it
				}
			}
			if it.Stage == foundry.StageStuck {
				msg := ""
				if it.Problem != nil {
					msg = it.Problem.Message + " / " + it.Problem.Hint
				}
				t.Fatalf("stuck: %s", msg)
			}
			select {
			case <-ctx.Done():
				t.Fatalf("timed out at %s", it.Stage)
			case <-time.After(2 * time.Second):
			}
		}
	}

	it := wait(foundry.StageSpecReview)
	t.Logf("spec v%d %q: %d criteria, %d manual tests, files %v, size %s",
		it.Spec.Version, it.Spec.Title, len(it.Spec.Acceptance), len(it.Spec.ManualTests), it.Spec.Files, it.Spec.Size)
	if err := eng.ApproveSpec(ctx, id, it.Spec.Version); err != nil {
		t.Fatal(err)
	}
	it = wait(foundry.StageYourCheck, foundry.StageReady)
	t.Logf("built: %s; commits %v; touched %v", it.Summary, it.Commits, it.Touched)
	if it.Stage == foundry.StageYourCheck {
		for _, c := range it.Checks {
			if _, err := eng.MarkCheck(ctx, id, c.ID, "works", ""); err != nil {
				t.Fatal(err)
			}
		}
		if err := eng.ApproveCheck(ctx, id); err != nil {
			t.Fatal(err)
		}
		it = wait(foundry.StageReady)
	}
	if err := eng.MarkDone(ctx, id); err != nil {
		t.Fatal(err)
	}
	it = wait(foundry.StageDone)
	t.Logf("done: $%.4f (plan $%.4f, api $%.4f), %d runs, %d in / %d out, cache read %d, %s",
		it.Cost.USD, it.Cost.PlanUSD, it.Cost.APIUSD, it.Cost.Runs, it.Cost.InTokens, it.Cost.OutTokens, it.Cost.CacheRead,
		time.Duration(it.Cost.WallMs)*time.Millisecond)
	if len(it.Commits) == 0 {
		t.Error("no checkpoint commit")
	}
	out, _ := exec.Command("git", "-C", filepath.Join(repos, "calc"), "log", "--format=%h %s%n%b", "-n", "3").CombinedOutput()
	t.Logf("git log:\n%s", out)
	if !strings.Contains(string(out), "Foundry-Item: "+id) {
		t.Error("the commit has no Foundry-Item trailer")
	}
	if it.Cost.USD > 1 {
		t.Errorf("cost $%.2f is over the $1 smoke budget", it.Cost.USD)
	}
}
