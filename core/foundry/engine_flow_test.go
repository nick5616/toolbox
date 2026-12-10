package foundry

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"toolbox/core/foundry/agent"
)

func TestHappyPathToDone(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	it := h.add("# Add export\nDetails here")
	if it.ID != "F-1" || it.Title != "Add export" || it.Stage != StageQueued || it.Priority != 1 {
		t.Fatalf("added = %+v", it)
	}
	h.waitStage("F-1", StageSpecReview)
	got := h.store.item("F-1")
	if got.SpecVersion != 1 || got.Spec == nil || got.Spec.By != "opus" || len(got.Checks) != 1 || got.Playbook == "" {
		t.Fatalf("after spec: %+v", got)
	}
	if got.SpecSession == "" {
		t.Fatal("spec session not recorded")
	}
	// spec files on disk
	if _, err := os.Stat(h.paths.SpecFile("F-1", 1)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(strings.TrimSuffix(h.paths.SpecFile("F-1", 1), ".json") + ".md"); err != nil {
		t.Fatal(err)
	}
	h.ok(e.ApproveSpec(ctx, "F-1", 1))
	h.waitStage("F-1", StageYourCheck)
	got = h.store.item("F-1")
	if len(got.Commits) != 1 || got.Commits[0] != "sha001" || got.BuildSession == "" || got.Summary != "Built it." || got.Branch != "main" {
		t.Fatalf("after build: %+v", got)
	}
	// the checkpoint commit
	cs := h.git.commitList()
	if len(cs) != 1 {
		t.Fatalf("commits = %+v", cs)
	}
	_ = cs
	// tests ran once through the command runner
	if n := len(h.cmds.callsFor("mytest")); n != 1 {
		t.Fatalf("test runs = %d", n)
	}
	// your check
	if _, err := e.MarkCheck(ctx, "F-1", "M1", CheckWorks, ""); err != nil {
		t.Fatal(err)
	}
	h.ok(e.ApproveCheck(ctx, "F-1"))
	if h.stage("F-1") != StageReady {
		t.Fatalf("stage = %s", h.stage("F-1"))
	}
	h.ok(e.Deploy(ctx, []string{"F-1"}, false))
	h.waitStage("F-1", StageDone)
	got = h.store.item("F-1")
	if got.DoneAt == 0 || got.DeployedHead != "sha001" {
		t.Fatalf("done = %+v", got)
	}
	if n := len(h.cmds.callsFor("mydeploy")); n != 1 {
		t.Fatalf("deploys = %d", n)
	}
	want := []Stage{StageQueued, StageSpeccing, StageSpecReview, StageBuilding, StageVerifying, StageYourCheck, StageReady, StageDeploying, StageDone}
	if got := h.store.stages("F-1"); !reflect.DeepEqual(got, want) {
		t.Fatalf("stages = %v\nwant     %v", got, want)
	}
	// the run kinds, in order: triage, spec, build, (tests aren't agent runs), retro
	h.waitFor("retro", func() bool { return len(h.run.started(agent.KindRetro)) == 1 })
	if k := h.run.kinds(); k[0] != agent.KindTriage || k[1] != agent.KindSpec || k[2] != agent.KindBuild {
		t.Fatalf("kinds = %v", k)
	}
	// run records include the deterministic runs
	runs, err := e.Runs(ctx, "F-1")
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[RunKind]int{}
	for _, r := range runs {
		kinds[r.Kind]++
	}
	if kinds[agent.KindTests] != 1 || kinds[agent.KindDeploy] != 1 || kinds[agent.KindBuild] != 1 {
		t.Fatalf("run kinds = %v", kinds)
	}
	// claims were released and quiet cleared
	if h.claims.quietOwner("alpha") != "" || h.claims.holder("alpha", "src/f1.txt") != "" {
		t.Fatal("claims or quiet left behind")
	}
}

func TestCheckpointCommitContents(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	// the user has their own dirty file; the item touched src/f1.txt
	h.git.setStatus("mine.txt", "src/untracked-claimed.txt")
	h.claims.hold("alpha", "F-1", "src/untracked-claimed.txt")
	h.add("Do a thing")
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitStage("F-1", StageYourCheck)
	cs := h.git.commitList()
	if len(cs) != 1 {
		t.Fatalf("commits = %+v", cs)
	}
	c := cs[0]
	if !reflect.DeepEqual(c.Paths, []string{"src/f1.txt", "src/untracked-claimed.txt"}) {
		t.Fatalf("paths = %v (your own mine.txt must not be committed)", c.Paths)
	}
	want := []string{"Spec for F-1 (F-1)", "Does the thing.", "Foundry-Item: F-1", "Foundry-Round: 1"}
	if !reflect.DeepEqual(c.Message, want) {
		t.Fatalf("message = %q", c.Message)
	}
	it, _ := e.Item(context.Background(), "F-1")
	if !reflect.DeepEqual(it.Commits, []string{"sha001"}) {
		t.Fatalf("commits = %v", it.Commits)
	}
	if h.claims.holder("alpha", "src/untracked-claimed.txt") != "" {
		t.Fatal("claims not released after the checkpoint")
	}
}

func TestSpecInRepoIsCommitted(t *testing.T) {
	h := newHarness(t)
	h.proj.SpecInRepo = true
	h.proj.Approval = ApprovalHash(h.proj)
	_ = h.store.SaveProject(context.Background(), h.proj)
	h.start()
	h.add("Make it better")
	h.waitStage("F-1", StageSpecReview)
	// the approval writes the doc into the repo; the repo sees it as a new file
	h.git.setStatus("docs/foundry/F-1-spec-for-f-1.md")
	h.approve("F-1")
	doc := filepath.Join(h.repo, "docs", "foundry", "F-1-spec-for-f-1.md")
	b, err := os.ReadFile(doc)
	if err != nil || !strings.Contains(string(b), "# Goal") {
		t.Fatalf("spec doc: %v %q", err, b)
	}
	// the doc is part of the item's touched files, so the first commit takes it
	h.waitStage("F-1", StageYourCheck)
	cs := h.git.commitList()
	if len(cs) != 1 || !reflect.DeepEqual(cs[0].Paths, []string{"docs/foundry/F-1-spec-for-f-1.md", "src/f1.txt"}) {
		t.Fatalf("commits = %+v", cs)
	}
}

func TestTriageXSMakesItQuick(t *testing.T) {
	h := newHarness(t)
	h.run.on(agent.KindTriage, func(s agent.Spec) script {
		sc := defaultScript(s)
		sc.res.Output = jraw(TriageResult{Size: SizeXS})
		return sc
	})
	h.start()
	h.add("Rename a label")
	h.waitStage("F-1", StageSpecReview)
	if !h.store.item("F-1").Quick {
		t.Fatal("xs item should be quick")
	}
	sp := h.run.started(agent.KindQuickSpec)
	if len(sp) != 1 || sp[0].Model != "sonnet" || sp[0].Effort != "medium" || sp[0].MaxBudgetUSD != 1 {
		t.Fatalf("quick spec = %+v", sp)
	}
	if got := h.store.item("F-1").Spec.By; got != "sonnet" {
		t.Fatalf("by = %s", got)
	}
}

func TestQuickFromTheStartSkipsTriage(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	if _, err := e.AddItems(context.Background(), []NewItem{{ProjectID: "alpha", Request: "tiny", Quick: true}}); err != nil {
		t.Fatal(err)
	}
	h.waitStage("F-1", StageSpecReview)
	if len(h.run.started(agent.KindTriage)) != 0 || len(h.run.started(agent.KindQuickSpec)) != 1 {
		t.Fatalf("kinds = %v", h.run.kinds())
	}
}

func TestSpecSendBackResumesSpecSession(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	h.add("Do X")
	h.waitStage("F-1", StageSpecReview)
	first := h.store.item("F-1")
	if err := e.SendBackSpec(ctx, "F-1", nil); err == nil {
		t.Fatal("send back without notes should fail")
	}
	notes := []ReviewNote{{Anchor: "A1", Quote: "works", Text: "be specific"}}
	h.ok(e.SendBackSpec(ctx, "F-1", notes))
	h.waitFor("v2", func() bool { return h.store.item("F-1").SpecVersion == 2 && h.stage("F-1") == StageSpecReview })
	specs := h.run.started(agent.KindSpec)
	if len(specs) != 2 || specs[1].Resume != first.SpecSession {
		t.Fatalf("second spec run should resume %q: %+v", first.SpecSession, specs[1])
	}
	in := h.prompts.of(agent.KindSpec)
	if len(in) != 2 || len(in[1].Notes) != 1 || in[1].Notes[0].Text != "be specific" || !in[1].Resumed {
		t.Fatalf("prompt input = %+v", in[1])
	}
	vs, err := e.SpecVersions(ctx, "F-1")
	if err != nil || len(vs) != 2 || len(vs[0].Notes) != 1 || vs[1].Version != 2 {
		t.Fatalf("versions = %+v %v", vs, err)
	}
	if h.store.counterSum("F-1", CountSpecSendBack) != 1 {
		t.Fatal("send-back not counted")
	}
}

func TestSaveSpecEditMakesVersionByYou(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	h.reviewReady("Do Y")
	it, err := e.SaveSpecEdit(ctx, "F-1", "# Edited", []Criterion{{ID: "A1", Text: "new"}}, []ManualTest{{Title: "t", Expected: "e"}})
	if err != nil {
		t.Fatal(err)
	}
	if it.SpecVersion != 2 || it.Spec.By != "you" || it.Spec.Markdown != "# Edited" || len(it.Checks) != 1 || it.Checks[0].ID != "M1" {
		t.Fatalf("edit = %+v", it)
	}
	vs, _ := e.SpecVersions(ctx, "F-1")
	if len(vs) != 2 || vs[0].By != "opus" {
		t.Fatalf("versions = %+v", vs)
	}
	if err := e.ApproveSpec(ctx, "F-1", 1); err == nil {
		t.Fatal("approving a stale version should fail")
	}
	if _, err := e.SaveSpecEdit(ctx, "F-1", " ", nil, nil); err == nil {
		t.Fatal("empty spec accepted")
	}
}

func TestSendBackCheckReworksTheBuildSession(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	h.add("Do Z")
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitStage("F-1", StageYourCheck)
	build := h.store.item("F-1")
	if err := e.ApproveCheck(ctx, "F-1"); err == nil {
		t.Fatal("approve with untested cards should fail")
	}
	if err := e.SendBackCheck(ctx, "F-1", ""); err == nil {
		t.Fatal("send back without a broken card or note should fail")
	}
	if _, err := e.MarkCheck(ctx, "F-1", "M1", CheckBroken, "the button is gone"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AttachShot(ctx, "F-1", "M1", []byte("\x89PNGfake")); err != nil {
		t.Fatal(err)
	}
	if err := e.ApproveCheck(ctx, "F-1"); err == nil {
		t.Fatal("approve with a broken card should fail")
	}
	h.ok(e.SendBackCheck(ctx, "F-1", "also the title"))
	h.waitStage("F-1", StageYourCheck) // rework → verify → commit → check again
	rw := h.run.started(agent.KindRework)
	if len(rw) != 1 || rw[0].Resume != build.BuildSession {
		t.Fatalf("rework should resume %q: %+v", build.BuildSession, rw)
	}
	in := h.prompts.of(agent.KindRework)
	if len(in) != 1 || len(in[0].Broken) != 1 || in[0].Broken[0].Note != "the button is gone" || len(in[0].Broken[0].Shots) != 1 || in[0].General != "also the title" {
		t.Fatalf("rework input = %+v", in)
	}
	got := h.store.item("F-1")
	if got.Round != 1 || got.Checks[0].Result != CheckUntested || len(got.Commits) != 2 {
		t.Fatalf("after rework: round=%d check=%+v commits=%v", got.Round, got.Checks[0], got.Commits)
	}
	if h.store.counterSum("F-1", CountCheckSendBack) != 1 {
		t.Fatal("check send-back not counted")
	}
	cs := h.git.commitList()
	if len(cs) != 2 || cs[1].Message[3] != "Foundry-Round: 2" {
		t.Fatalf("second commit = %+v", cs)
	}
}

func TestCriticMustFindingGetsOneFixLoop(t *testing.T) {
	h := newHarness(t)
	h.run.on(agent.KindSpec, func(s agent.Spec) script {
		sc := defaultScript(s)
		sc.res.Output = jraw(SpecResult{Title: "Big", Markdown: "# m", Size: SizeL, Files: []string{"a.txt"}})
		return sc
	})
	n := 0
	h.run.on(agent.KindCritic, func(s agent.Spec) script {
		sc := defaultScript(s)
		n++
		if n == 1 {
			sc.res.Output = jraw(CriticResult{Findings: []Finding{{Must: true, File: "a.txt", Text: "off by one"}, {Text: "nit"}}})
		}
		return sc
	})
	h.start()
	h.add("big thing")
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitFor("your-check after the critic fix", func() bool {
		return h.stage("F-1") == StageYourCheck && len(h.run.started(agent.KindFix)) == 1
	})
	it := h.store.item("F-1")
	if it.FixLoops != 1 || len(it.Critic) != 2 || len(it.Commits) != 2 {
		t.Fatalf("item = %+v", it)
	}
	if len(h.run.started(agent.KindCritic)) != 1 {
		t.Fatalf("critic should run once, kinds = %v", h.run.kinds())
	}
	fx := h.prompts.of(agent.KindFix)
	if len(fx) != 1 || len(fx[0].Tickets) != 1 || fx[0].Tickets[0].Cause != "off by one" {
		t.Fatalf("fix tickets = %+v", fx)
	}
	if h.run.started(agent.KindBuild)[0].Effort != "high" {
		t.Fatalf("large builds should use high effort: %+v", h.run.started(agent.KindBuild)[0])
	}
}
