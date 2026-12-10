package foundry

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core/foundry/agent"
)

func (h *harness) runStatus(itemID string, kind RunKind) []string {
	runs, _ := h.e.Runs(context.Background(), itemID)
	var out []string
	for _, r := range runs {
		if r.Kind == kind {
			out = append(out, r.Status)
		}
	}
	return out
}

func TestPauseAndResumeFromEachStage(t *testing.T) {
	ctx := context.Background()
	type tc struct {
		name  string
		setup func(h *harness, rel chan struct{}) // leaves F-1 in the stage
		stage Stage
		after Stage // where it ends once resumed and left alone
	}
	cases := []tc{
		{"queued", func(h *harness, rel chan struct{}) {
			h.ok(h.e.PauseFactory(true))
			h.addQuick(1)
		}, StageQueued, StageSpecReview},
		{"speccing", func(h *harness, rel chan struct{}) {
			firstOnly(h, agent.KindQuickSpec, rel)
			h.addQuick(1)
			h.waitFor("spec run", func() bool { return len(h.run.started(agent.KindQuickSpec)) == 1 })
		}, StageSpeccing, StageSpecReview},
		{"spec-review", func(h *harness, rel chan struct{}) {
			h.addQuick(1)
			h.waitStage("F-1", StageSpecReview)
		}, StageSpecReview, StageSpecReview},
		{"building", func(h *harness, rel chan struct{}) {
			firstOnly(h, agent.KindBuild, rel)
			h.toBuilding("pause me")
			h.waitFor("build run", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
		}, StageBuilding, StageYourCheck},
		{"verifying", func(h *harness, rel chan struct{}) {
			h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
				if c.Argv[0] == "mytest" && n == 1 {
					return 0, nil, rel
				}
				return 0, nil, nil
			}
			h.toBuilding("pause me")
			h.waitFor("tests", func() bool { return len(h.cmds.callsFor("mytest")) == 1 })
		}, StageVerifying, StageYourCheck},
		{"your-check", func(h *harness, rel chan struct{}) {
			h.toBuilding("pause me")
			h.waitStage("F-1", StageYourCheck)
		}, StageYourCheck, StageYourCheck},
		{"ready", func(h *harness, rel chan struct{}) {
			h.toBuilding("pause me")
			h.waitStage("F-1", StageYourCheck)
			_, err := h.e.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
			h.ok(err)
			h.ok(h.e.ApproveCheck(ctx, "F-1"))
		}, StageReady, StageReady},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness(t)
			rel := make(chan struct{})
			e := h.start()
			c.setup(h, rel)
			if h.stage("F-1") != c.stage {
				h.waitStage("F-1", c.stage)
			}
			h.ok(e.Pause(ctx, "F-1"))
			h.waitStage("F-1", StagePaused)
			if it := h.store.item("F-1"); it.PausedFrom != c.stage {
				t.Fatalf("pausedFrom = %s, want %s", it.PausedFrom, c.stage)
			}
			// a running run is cancelled and nothing new starts while paused
			h.waitFor("nothing running", func() bool { return e.Status().Running == 0 })
			if h.claims.quietOwner("alpha") != "" {
				t.Fatal("a paused item must not keep the project quiet")
			}
			before := len(h.run.kinds()) + len(h.cmds.calls)
			time.Sleep(60 * time.Millisecond)
			if after := len(h.run.kinds()) + len(h.cmds.calls); after != before {
				t.Fatalf("something started while paused (%d → %d)", before, after)
			}
			h.ok(e.Pause(ctx, "F-1")) // pausing twice is fine
			if c.name == "queued" {
				h.ok(e.PauseFactory(false))
			}
			h.ok(e.Resume(ctx, "F-1"))
			h.waitStage("F-1", c.after)
			if c.name == "building" {
				b := h.run.started(agent.KindBuild)
				if len(b) != 2 || b[1].Resume != h.store.item("F-1").BuildSession || b[1].Prompt != "You were interrupted; continue." {
					t.Fatalf("builds = %+v", b)
				}
				if st := h.runStatus("F-1", agent.KindBuild); !contains(st, RunCancelled) {
					t.Fatalf("build statuses = %v", st)
				}
			}
			if c.name == "speccing" {
				sp := h.run.started(agent.KindQuickSpec)
				if len(sp) != 2 || sp[1].Resume != h.store.item("F-1").SpecSession {
					t.Fatalf("specs = %+v", sp)
				}
			}
		})
	}
	t.Run("done and abandoned can't pause", func(t *testing.T) {
		h := newHarness(t)
		e := h.start()
		h.addQuick(1)
		h.waitStage("F-1", StageSpecReview)
		h.ok(e.Abandon(ctx, "F-1", AbandonOptions{}))
		if err := e.Pause(ctx, "F-1"); err == nil {
			t.Fatal("paused an abandoned item")
		}
		if err := e.Resume(ctx, "F-1"); err == nil {
			t.Fatal("resumed an abandoned item")
		}
	})
}

func TestCancelRunPausesTheItem(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("cancel me")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	var id string
	runs, _ := e.Runs(context.Background(), "F-1")
	for _, r := range runs {
		if r.Kind == agent.KindBuild {
			id = r.ID
			if r.Status != RunRunning {
				t.Fatalf("status = %s", r.Status)
			}
		}
	}
	h.ok(e.CancelRun(id))
	h.waitStage("F-1", StagePaused)
	if err := e.CancelRun("nope"); err == nil {
		t.Fatal("cancelled a run that doesn't exist")
	}
}

// ---- abandon ----

func TestAbandonRevertsAndDiscards(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	h.toBuilding("abandon me")
	h.waitStage("F-1", StageYourCheck)
	it := h.store.item("F-1")
	// the item edited a file again after its checkpoint, and another item holds a file it also touched
	h.claims.hold("alpha", "F-9", "src/shared.txt")
	h.git.setStatus("src/f1.txt", "src/shared.txt", "mine.txt")
	h.ok(e.PauseFactory(true))
	_ = it
	h.e.do(func() error {
		st := h.e.items["F-1"]
		st.it.Touched = append(st.it.Touched, "src/shared.txt")
		return nil
	})
	h.ok(e.Abandon(ctx, "F-1", AbandonOptions{Revert: true, Discard: true}))
	if h.stage("F-1") != StageAbandoned {
		t.Fatalf("stage = %s", h.stage("F-1"))
	}
	h.git.mu.Lock()
	restores, reverts := h.git.restores, h.git.reverts
	h.git.mu.Unlock()
	if len(restores) != 1 || strings.Join(restores[0], ",") != "src/f1.txt" {
		t.Fatalf("restores = %v (only the item's own uncommitted files, never one another item holds, never yours)", restores)
	}
	if len(reverts) != 1 || strings.Join(reverts[0], ",") != "sha001" {
		t.Fatalf("reverts = %v", reverts)
	}
	if h.claims.holder("alpha", "src/f1.txt") != "" {
		t.Fatal("claims not released")
	}
}

func TestAbandonRevertsNewestCommitFirst(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	h.toBuilding("two rounds")
	h.waitStage("F-1", StageYourCheck)
	_, err := e.MarkCheck(context.Background(), "F-1", "M1", CheckBroken, "no")
	h.ok(err)
	h.ok(e.SendBackCheck(context.Background(), "F-1", ""))
	h.waitFor("second commit", func() bool { return h.stage("F-1") == StageYourCheck && len(h.store.item("F-1").Commits) == 2 })
	h.ok(e.Abandon(context.Background(), "F-1", AbandonOptions{Revert: true}))
	h.git.mu.Lock()
	defer h.git.mu.Unlock()
	if len(h.git.reverts) != 1 || strings.Join(h.git.reverts[0], ",") != "sha002,sha001" || len(h.git.restores) != 0 {
		t.Fatalf("reverts = %v restores = %v", h.git.reverts, h.git.restores)
	}
}

func TestAbandonWithoutOptionsTouchesNoGit(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("stop it")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.ok(e.Abandon(context.Background(), "F-1", AbandonOptions{}))
	if h.stage("F-1") != StageAbandoned || e.Status().Running != 0 {
		t.Fatalf("stage %s running %d", h.stage("F-1"), e.Status().Running)
	}
	h.git.mu.Lock()
	defer h.git.mu.Unlock()
	if len(h.git.reverts)+len(h.git.restores) != 0 {
		t.Fatal("git was touched")
	}
	if err := e.Abandon(context.Background(), "F-1", AbandonOptions{}); err == nil {
		t.Fatal("abandoned twice")
	}
}

func TestAbandonRevertConflictKeepsTheItem(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	h.toBuilding("conflict")
	h.waitStage("F-1", StageYourCheck)
	h.git.revertErr = &ConflictError{Files: []string{"src/f1.txt"}}
	err := e.Abandon(context.Background(), "F-1", AbandonOptions{Revert: true})
	if err == nil || !strings.Contains(err.Error(), "conflicts") {
		t.Fatalf("err = %v", err)
	}
	if st := h.stage("F-1"); st == StageAbandoned {
		t.Fatal("the item must not be abandoned when the revert conflicts")
	}
	h.git.revertErr = errors.New("boom")
	if err := e.Abandon(context.Background(), "F-1", AbandonOptions{Revert: true}); err == nil {
		t.Fatal("expected the git error")
	}
}

// ---- deploy ----

func TestDeploySettlesThenRunsOnce(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	rel := make(chan struct{})
	blockOn(h, agent.KindBuild, rel, func(s agent.Spec) bool { return s.ItemID == "F-2" })
	e := h.start()
	h.addQuick(2)
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	h.approve("F-1")
	h.waitStage("F-1", StageYourCheck)
	_, err := e.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
	h.ok(err)
	h.ok(e.ApproveCheck(ctx, "F-1"))
	h.approve("F-2")
	h.waitFor("F-2 building", func() bool { return len(h.run.started(agent.KindBuild)) == 2 })
	h.ok(e.Deploy(ctx, []string{"F-1"}, false))
	h.waitFor("settling", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "reach a checkpoint") })
	if n := len(h.cmds.callsFor("mydeploy")); n != 0 {
		t.Fatal("deployed while a build was running")
	}
	close(rel)
	h.waitStage("F-1", StageDone)
	// F-2's tests only ran after the deploy: the project was settled and quiet
	h.waitStage("F-2", StageYourCheck)
	var order []string
	h.cmds.mu.Lock()
	for _, c := range h.cmds.calls {
		order = append(order, c.Argv[0])
	}
	h.cmds.mu.Unlock()
	if strings.Join(order, ",") != "mytest,mydeploy,mytest" {
		t.Fatalf("command order = %v", order)
	}
	if h.store.item("F-1").DeployedHead == "" {
		t.Fatal("deployed head not recorded")
	}
}

func TestDeployAnywayDoesNotWait(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	rel := make(chan struct{})
	blockOn(h, agent.KindBuild, rel, func(s agent.Spec) bool { return s.ItemID == "F-2" })
	e := h.start()
	h.addQuick(2)
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	h.approve("F-1")
	h.waitStage("F-1", StageYourCheck)
	_, _ = e.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
	h.ok(e.ApproveCheck(ctx, "F-1"))
	h.approve("F-2")
	h.waitFor("F-2 building", func() bool { return len(h.run.started(agent.KindBuild)) == 2 })
	h.ok(e.Deploy(ctx, []string{"F-1"}, true))
	h.waitStage("F-1", StageDone)
	close(rel)
}

func TestSeveralReadyItemsDeployTogether(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	e := h.start()
	h.addQuick(2)
	for _, id := range []string{"F-1", "F-2"} {
		h.waitStage(id, StageSpecReview)
		h.approve(id)
	}
	for _, id := range []string{"F-1", "F-2"} {
		h.waitStage(id, StageYourCheck)
		_, _ = e.MarkCheck(ctx, id, "M1", CheckWorks, "")
		h.ok(e.ApproveCheck(ctx, id))
	}
	h.ok(e.Deploy(ctx, []string{"F-1", "F-2"}, false))
	h.waitStage("F-1", StageDone)
	h.waitStage("F-2", StageDone)
	if n := len(h.cmds.callsFor("mydeploy")); n != 1 {
		t.Fatalf("deploy ran %d times", n)
	}
}

func TestDeployFailureSticksAndRetries(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	var fail = true
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mydeploy" && fail {
			return 2, []string{"upload failed: 403"}, nil
		}
		return 0, nil, nil
	}
	e := h.start()
	h.toBuilding("deploy me")
	h.waitStage("F-1", StageYourCheck)
	_, _ = e.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
	h.ok(e.ApproveCheck(ctx, "F-1"))
	h.ok(e.Deploy(ctx, []string{"F-1"}, false))
	h.waitStage("F-1", StageStuck)
	it := h.store.item("F-1")
	if it.PausedFrom != StageDeploying || !strings.Contains(it.Problem.Message, "exit 2") || !strings.Contains(it.Problem.Hint, "upload failed: 403") {
		t.Fatalf("item = %+v from %s", it.Problem, it.PausedFrom)
	}
	if h.claims.quietOwner("alpha") != "" {
		t.Fatal("quiet left on after a failed deploy")
	}
	fail = false
	h.ok(e.Retry(ctx, "F-1"))
	h.waitStage("F-1", StageDone)
	// and a stuck deploy can be marked done instead
	h2 := newHarness(t)
	h2.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mydeploy" {
			return 1, nil, nil
		}
		return 0, nil, nil
	}
	e2 := h2.start()
	h2.toBuilding("deploy me")
	h2.waitStage("F-1", StageYourCheck)
	_, _ = e2.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
	h2.ok(e2.ApproveCheck(ctx, "F-1"))
	h2.ok(e2.Deploy(ctx, []string{"F-1"}, false))
	h2.waitStage("F-1", StageStuck)
	h2.ok(e2.MarkDone(ctx, "F-1"))
	if h2.stage("F-1") != StageDone {
		t.Fatalf("stage = %s", h2.stage("F-1"))
	}
}

func TestDeployPreconditions(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	e := h.start()
	h.toBuilding("preconditions")
	h.waitStage("F-1", StageYourCheck)
	if err := e.Deploy(ctx, []string{"F-1"}, false); err == nil {
		t.Fatal("deployed an item that isn't ready")
	}
	if err := e.Deploy(ctx, nil, false); err == nil {
		t.Fatal("deployed nothing")
	}
	if err := e.Deploy(ctx, []string{"F-99"}, false); err == nil {
		t.Fatal("deployed a missing item")
	}
	_, _ = e.MarkCheck(ctx, "F-1", "M1", CheckWorks, "")
	h.ok(e.ApproveCheck(ctx, "F-1"))
	// the command changes, so the project disarms, so deploy is refused
	p := h.proj
	p.DeployCmd = []string{"otherdeploy"}
	if _, err := e.SaveProject(ctx, p); err != nil {
		t.Fatal(err)
	}
	if err := e.Deploy(ctx, []string{"F-1"}, false); err == nil || !strings.Contains(err.Error(), "Approve") {
		t.Fatalf("err = %v", err)
	}
	// no deploy command: Mark done is the way
	p.DeployCmd = []string{}
	p2, _ := e.SaveProject(ctx, p)
	if _, err := e.Arm(ctx, p2.ID, ApprovalHash(p2)); err != nil {
		t.Fatal(err)
	}
	if err := e.Deploy(ctx, []string{"F-1"}, false); err == nil || !strings.Contains(err.Error(), "no deploy command") {
		t.Fatalf("err = %v", err)
	}
	h.ok(e.MarkDone(ctx, "F-1"))
	if err := e.MarkDone(ctx, "F-1"); err == nil {
		t.Fatal("marked done twice")
	}
}

// ---- restart and stop ----

func TestStopInterruptsRunsAndRestartResumesThem(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("quit me")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	session := ""
	h.waitFor("session", func() bool { session = h.store.item("F-1").BuildSession; return session != "" })
	e.Stop()
	if h.run.live != 0 {
		t.Fatalf("runs still live after Stop: %d", h.run.live)
	}
	st := h.runStatusFromStore("F-1", agent.KindBuild)
	if len(st) != 1 || st[0] != RunInterrupted {
		t.Fatalf("run statuses = %v", st)
	}
	if h.stage("F-1") != StageBuilding {
		t.Fatalf("a quit must not move the item: %s", h.stage("F-1"))
	}
	// a new engine on the same state picks it up from its session
	h.e = nil
	h.run.on(agent.KindBuild, nil)
	delete(h.run.handlers, agent.KindBuild)
	h.start()
	h.waitStage("F-1", StageYourCheck)
	b := h.run.started(agent.KindBuild)
	if len(b) != 2 || b[1].Resume != session || b[1].Prompt != "You were interrupted; continue." {
		t.Fatalf("builds = %+v", b)
	}
}

func (h *harness) runStatusFromStore(item string, kind RunKind) []string {
	runs, _ := h.store.Runs(context.Background(), item)
	var out []string
	for _, r := range runs {
		if r.Kind == kind {
			out = append(out, r.Status)
		}
	}
	return out
}

func TestOpenRunsFromACrashAreMarkedInterruptedAndResumed(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	now := h.clock.Now().UnixMilli()
	sp := Spec{Version: 1, Title: "t", Markdown: "# m", Files: []string{"a.txt"}, Size: SizeM}
	it := Item{ID: "F-1", ProjectID: "alpha", Title: "t", Request: "r", Priority: 1, Stage: StageBuilding, Spec: &sp, SpecVersion: 1,
		BuildSession: "sess-crashed", Branch: "main", CreatedAt: now, UpdatedAt: now, Checks: []ManualTest{{ID: "M1", Title: "x", Result: CheckUntested}}}
	_ = h.store.SaveItem(ctx, it)
	_ = h.store.SaveRun(ctx, RunRecord{ID: "r-old", ItemID: "F-1", ProjectID: "alpha", Kind: agent.KindBuild, Status: RunRunning, StartedAt: now - 1000})
	h.start()
	h.waitStage("F-1", StageYourCheck)
	if st := h.runStatusFromStore("F-1", agent.KindBuild); st[0] != RunInterrupted {
		t.Fatalf("old run = %v", st)
	}
	b := h.run.started(agent.KindBuild)
	if len(b) != 1 || b[0].Resume != "sess-crashed" || b[0].Prompt != "You were interrupted; continue." {
		t.Fatalf("builds = %+v", b)
	}
}

func TestInterruptedDeployIsNotRerun(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	now := h.clock.Now().UnixMilli()
	it := Item{ID: "F-1", ProjectID: "alpha", Title: "t", Request: "r", Priority: 1, Stage: StageDeploying, CreatedAt: now, UpdatedAt: now}
	_ = h.store.SaveItem(ctx, it)
	_ = h.store.SaveRun(ctx, RunRecord{ID: "r-dep", ItemID: "F-1", ProjectID: "alpha", Kind: agent.KindDeploy, Status: RunRunning, StartedAt: now})
	h.start()
	h.waitStage("F-1", StageStuck)
	if n := len(h.cmds.callsFor("mydeploy")); n != 0 {
		t.Fatalf("deploy re-ran %d times", n)
	}
	if p := h.store.item("F-1").Problem; !strings.Contains(p.Message, "interrupted") {
		t.Fatalf("problem = %+v", p)
	}
}

// ---- start checks ----

func TestDirtyUserFileInSpecFilesWaitsForBuildAnyway(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	h.git.setStatus("src/f1.txt", "unrelated.txt")
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitFor("dirty wait", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "uncommitted changes in src/f1.txt") })
	h.steady("no build", 100*time.Millisecond, func() bool { return len(h.run.started(agent.KindBuild)) == 0 })
	h.ok(e.Resume(context.Background(), "F-1")) // Resume acts as "Build anyway"
	h.waitStage("F-1", StageYourCheck)
	in := h.prompts.of(agent.KindBuild)
	if len(in) != 1 || len(in[0].Dirty) != 1 || in[0].Dirty[0] != "src/f1.txt" {
		t.Fatalf("the build prompt should list your dirty files: %+v", in)
	}
}

func TestBusyRepoBlocksBuildRuns(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	h.git.mu.Lock()
	h.git.busy = "merge"
	h.git.mu.Unlock()
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview) // reading is fine
	h.approve("F-1")
	h.waitFor("busy wait", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "middle of a merge") })
	h.git.mu.Lock()
	h.git.busy = ""
	h.git.mu.Unlock()
	h.clock.Advance(20 * time.Second)
	h.waitFor("builds after the merge", func() bool { e.Tick(); return h.stage("F-1") == StageYourCheck })
}

func TestBranchChangeBeforeCommitSticks(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	h.start()
	h.toBuilding("switch branch")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.waitFor("branch recorded", func() bool { return h.store.item("F-1").Branch == "main" })
	h.git.mu.Lock()
	h.git.branch = "experiment"
	h.git.mu.Unlock()
	close(rel)
	h.waitStage("F-1", StageStuck)
	p := h.store.item("F-1").Problem
	if p == nil || p.Message != "You switched main to experiment" || !strings.Contains(p.Hint, "switch back to main") {
		t.Fatalf("problem = %+v", p)
	}
	if len(h.git.commitList()) != 0 {
		t.Fatal("committed on the wrong branch")
	}
}

func TestGitHookFailureSticksWithItsOutput(t *testing.T) {
	h := newHarness(t)
	h.git.commitErr = errors.New("pre-commit hook failed: lint error in src/f1.txt")
	h.start()
	h.toBuilding("hook")
	h.waitStage("F-1", StageStuck)
	p := h.store.item("F-1").Problem
	if !strings.Contains(p.Message, "refused the checkpoint") || !strings.Contains(p.Hint, "lint error in src/f1.txt") {
		t.Fatalf("problem = %+v", p)
	}
	h.git.mu.Lock()
	h.git.commitErr = nil
	h.git.mu.Unlock()
	h.ok(h.e.Retry(context.Background(), "F-1"))
	h.waitStage("F-1", StageYourCheck)
}

func TestUnarmedProjectNeverStartsBuilds(t *testing.T) {
	h := newHarness(t)
	h.proj.Armed, h.proj.Approval = false, ""
	_ = h.store.SaveProject(context.Background(), h.proj)
	e := h.start()
	h.addQuick(1)
	h.steady("nothing runs", 150*time.Millisecond, func() bool { return len(h.run.kinds()) == 0 })
	if _, err := e.Arm(context.Background(), "alpha", ApprovalHash(h.proj)); err != nil {
		t.Fatal(err)
	}
	h.waitStage("F-1", StageSpecReview)
}

// ---- take the wheel ----

func TestTakeTheWheelPausesAndHandBackResumes(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	ctx := context.Background()
	h.toBuilding("wheel")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 && h.store.item("F-1").BuildSession != "" })
	session := h.store.item("F-1").BuildSession
	argv, env, dir, err := e.WheelCommand(ctx, "F-1")
	if err != nil {
		t.Fatal(err)
	}
	if len(argv) != 3 || argv[2] != session || len(env) != 1 || dir != h.repo {
		t.Fatalf("wheel = %v %v %q", argv, env, dir)
	}
	h.waitFor("paused", func() bool { return h.stage("F-1") == StagePaused && e.Status().Running == 0 })
	h.run.mu.Lock()
	sp := h.run.args[0]
	h.run.mu.Unlock()
	if sp.Resume != session || sp.Mode != ModeBypass || len(sp.Deny) == 0 || len(sp.HookCommand) != 2 {
		t.Fatalf("interactive spec = %+v", sp)
	}
	// the person edited a claimed file in the session
	h.claims.hold("alpha", "F-1", "src/by-hand.txt")
	h.git.setStatus("src/by-hand.txt", "mine.txt")
	h.ok(e.HandBack(ctx, "F-1"))
	h.waitStage("F-1", StageYourCheck)
	if it := h.store.item("F-1"); !contains(it.Touched, "src/by-hand.txt") || contains(it.Touched, "mine.txt") {
		t.Fatalf("touched = %v", it.Touched)
	}
	if err := e.HandBack(ctx, "F-1"); err == nil {
		t.Fatal("handed back an item that isn't paused")
	}
	if _, _, _, err := e.WheelCommand(ctx, "F-99"); err == nil {
		t.Fatal("wheel on a missing item")
	}
}

func contains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}

// ---- command lines per kind ----

func TestRunSpecsPerKind(t *testing.T) {
	h := newHarness(t)
	h.proj.Mode = ModeAcceptEdits
	h.proj.Models = StageModels{Models: map[string]string{"build": "opus"}, Efforts: map[string]string{"build": "low"}, Caps: map[string]float64{"build": 9}}
	h.proj.Approval = ApprovalHash(h.proj)
	_ = h.store.SaveProject(context.Background(), h.proj)
	h.start()
	h.toBuilding("specs")
	h.waitStage("F-1", StageYourCheck)
	sp := h.run.started(agent.KindQuickSpec)[0]
	if sp.Mode != "default" || strings.Join(sp.Tools, ",") != "Read,Grep,Glob" || sp.Dir != h.repo || sp.Kind != agent.KindQuickSpec {
		t.Fatalf("spec run = %+v", sp)
	}
	if len(sp.Session) != 36 || sp.Resume != "" || sp.RunID == "" || sp.ItemID != "F-1" {
		t.Fatalf("spec ids = %+v", sp)
	}
	b := h.run.started(agent.KindBuild)[0]
	if b.Mode != ModeAcceptEdits || b.Tools != nil || b.Model != "opus" || b.Effort != "low" || b.MaxBudgetUSD != 9 || b.MaxTurns != 200 {
		t.Fatalf("build run = %+v", b)
	}
	for _, d := range AlwaysDenied {
		if !contains(b.Deny, d) {
			t.Fatalf("build must always deny %s", d)
		}
	}
	if strings.Join(b.Allow, ",") != "Bash(mytest:*)" {
		t.Fatalf("allow = %v", b.Allow)
	}
	if strings.Join(b.HookCommand, " ") != "/abs/toolbox foundry-hook" || b.HookTimeout != 660 {
		t.Fatalf("hook = %v %d", b.HookCommand, b.HookTimeout)
	}
	env := strings.Join(b.HookEnv, ";")
	for _, want := range []string{"FOUNDRY_ITEM=F-1", "FOUNDRY_PROJECT=alpha", "FOUNDRY_PROJECT_DIR=" + h.repo, "FOUNDRY_CLAIMS=" + h.paths.ClaimsDir()} {
		if !strings.Contains(env, want) {
			t.Fatalf("hook env %q lacks %s", env, want)
		}
	}
	tmp := filepath.Join(h.paths.Root, "tmp")
	if strings.Join(b.Env, ";") != "TMP="+tmp+";TEMP="+tmp+";TMPDIR="+tmp {
		t.Fatalf("env = %v", b.Env)
	}
	if b.Transcript != h.paths.TranscriptFile(b.RunID) || b.Fallback != "" && b.Fallback == b.Model {
		t.Fatalf("transcript %q fallback %q", b.Transcript, b.Fallback)
	}
	if b.APIKey != "" {
		t.Fatal("plan run with a key")
	}
	if len(b.Schema) == 0 || len(sp.Schema) == 0 {
		t.Fatal("runs need their schemas")
	}
	// a prompt came through the prompts interface for each
	if p := h.prompts.of(agent.KindBuild); len(p) != 1 || p[0].Brief == "" || p[0].Project.ID != "alpha" || len(p[0].Playbook) < 10 {
		t.Fatalf("build prompt input = %+v", p)
	}
	if !strings.Contains(b.SystemAppend, "sys-build BRIEF alpha") || b.Prompt != "user-build-F-1" {
		t.Fatalf("system %q prompt %q", b.SystemAppend, b.Prompt)
	}
}
