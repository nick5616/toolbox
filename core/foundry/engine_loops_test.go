package foundry

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"toolbox/core/foundry/agent"
)

// failTests makes the project's test command fail with output(n).
func failTests(h *harness, out func(n int) []string) {
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mytest" {
			return 1, out(n), nil
		}
		return 0, nil, nil
	}
}

func (h *harness) toBuilding(text string) {
	h.t.Helper()
	items, err := h.e.AddItems(context.Background(), []NewItem{{ProjectID: "alpha", Request: text, Quick: true}})
	h.ok(err)
	h.waitStage(items[0].ID, StageSpecReview)
	h.approve(items[0].ID)
}

func TestFixLoopsThenEscalateThenStuck(t *testing.T) {
	h := newHarness(t)
	failTests(h, func(n int) []string { return []string{fmt.Sprintf("--- FAIL: TestX (attempt %d)", n)} })
	e := h.start()
	h.toBuilding("fails forever")
	h.waitStage("F-1", StageStuck)
	want := []RunKind{agent.KindQuickSpec, agent.KindBuild, agent.KindVerify, agent.KindFix, agent.KindVerify, agent.KindFix,
		agent.KindVerify, agent.KindFix, agent.KindEscalate}
	h.waitFor("retro", func() bool { return len(h.run.started(agent.KindRetro)) == 1 })
	got := h.run.kinds()
	if !reflect.DeepEqual(got[:len(want)], want) {
		t.Fatalf("kinds = %v\nwant    %v", got, want)
	}
	it := h.store.item("F-1")
	if it.FixLoops != 4 || !it.Escalated || it.Problem == nil || it.PausedFrom != StageVerifying {
		t.Fatalf("item = loops %d escalated %v problem %+v from %s", it.FixLoops, it.Escalated, it.Problem, it.PausedFrom)
	}
	if !strings.Contains(it.Problem.Message, "still fail after 4 fix loops") || it.Problem.Hint == "" {
		t.Fatalf("problem = %+v", it.Problem)
	}
	esc := h.run.started(agent.KindEscalate)[0]
	if esc.Model != "opus" || !esc.Fork || esc.Resume != it.BuildSession && !strings.HasPrefix(esc.Resume, "") || esc.Effort != "high" || esc.MaxBudgetUSD != 4 {
		t.Fatalf("escalate = %+v", esc)
	}
	if fx := h.run.started(agent.KindFix); len(fx) != 3 || fx[0].Model != "sonnet" || fx[0].Resume == "" {
		t.Fatalf("fixes = %+v", fx)
	}
	if h.store.counterSum("F-1", CountFixLoop) != 4 {
		t.Fatalf("fix loop counter = %d", h.store.counterSum("F-1", CountFixLoop))
	}
	if e.Status().NeedsYou != 1 {
		t.Fatalf("needs you = %d", e.Status().NeedsYou)
	}
	// Retry gives it a fresh set of loops
	var fixed atomic.Bool
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) { fixed.Store(true); return 0, nil, nil }
	h.ok(e.Retry(context.Background(), "F-1"))
	h.waitStage("F-1", StageYourCheck)
	if got := h.store.item("F-1"); got.FixLoops != 0 || got.Problem != nil || !fixed.Load() {
		t.Fatalf("after retry: %+v", got)
	}
}

func TestSameFailureTwiceEscalatesEarly(t *testing.T) {
	h := newHarness(t)
	failTests(h, func(n int) []string {
		return []string{"--- FAIL: TestX (0.0" + fmt.Sprint(n) + "s)", "expected 1 got 2"}
	})
	h.start()
	h.toBuilding("same failure")
	h.waitStage("F-1", StageStuck)
	got := h.run.kinds()
	want := []RunKind{agent.KindQuickSpec, agent.KindBuild, agent.KindVerify, agent.KindFix, agent.KindVerify, agent.KindFix, agent.KindEscalate}
	if len(got) < len(want) || !reflect.DeepEqual(got[:len(want)], want) {
		t.Fatalf("kinds = %v\nwant    %v (an identical failure after two fixes escalates instead of a third loop)", got, want)
	}
	if it := h.store.item("F-1"); it.FixLoops != 3 {
		t.Fatalf("loops = %d", it.FixLoops)
	}
}

func TestEscalationCanBeTurnedOff(t *testing.T) {
	h := newHarness(t)
	h.settings.s.Escalate = false
	failTests(h, func(n int) []string { return []string{fmt.Sprintf("FAIL %d", n)} })
	h.start()
	h.toBuilding("no escalation")
	h.waitStage("F-1", StageStuck)
	if len(h.run.started(agent.KindEscalate)) != 0 {
		t.Fatal("escalated although it's off")
	}
}

func TestPassingTestsSkipTheModel(t *testing.T) {
	h := newHarness(t)
	h.start()
	h.toBuilding("passes")
	h.waitStage("F-1", StageYourCheck)
	if len(h.run.started(agent.KindVerify)) != 0 {
		t.Fatal("verify ran a model although the tests passed")
	}
}

func TestVerifyGetsTrimmedFailingOutput(t *testing.T) {
	h := newHarness(t)
	var lines []string
	for i := 0; i < 300; i++ {
		lines = append(lines, fmt.Sprintf("ok line %d", i))
	}
	lines[150] = "--- FAIL: TestNeedle"
	failTests(h, func(n int) []string { return lines })
	h.start()
	h.toBuilding("trim")
	h.waitFor("verify", func() bool { return len(h.prompts.of(agent.KindVerify)) >= 1 })
	in := h.prompts.of(agent.KindVerify)[0]
	if !strings.Contains(in.TestOut, "TestNeedle") || strings.Contains(in.TestOut, "ok line 3\n") || strings.Contains(in.TestOut, "ok line 250") ||
		in.ExitCode != 1 || !reflect.DeepEqual(in.TestCmd, []string{"mytest", "./..."}) || len(in.TestOut) > testOutBytes {
		t.Fatalf("verify input out=%q exit=%d cmd=%v", in.TestOut, in.ExitCode, in.TestCmd)
	}
	spec := h.run.started(agent.KindVerify)[0]
	if spec.Model != "haiku" || spec.Effort != "low" || !reflect.DeepEqual(spec.Tools, []string{"Read", "Grep", "Glob", "Bash"}) {
		t.Fatalf("verify spec = %+v", spec)
	}
	for _, d := range EditTools {
		found := false
		for _, x := range spec.Deny {
			found = found || x == d
		}
		if !found {
			t.Fatalf("verify must deny %s: %v", d, spec.Deny)
		}
	}
}

func TestFlakyTicketsRerunTheTestsOnce(t *testing.T) {
	h := newHarness(t)
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mytest" && n == 1 {
			return 1, []string{"FAIL TestFlaky"}, nil
		}
		return 0, nil, nil
	}
	h.run.on(agent.KindVerify, func(s agent.Spec) script {
		sc := defaultScript(s)
		sc.res.Output = jraw(VerifyResult{Tickets: []Ticket{{ID: "T1", Test: "TestFlaky", Owner: "flaky"}}})
		return sc
	})
	h.start()
	h.toBuilding("flaky")
	h.waitStage("F-1", StageYourCheck)
	if n := len(h.cmds.callsFor("mytest")); n != 2 || len(h.run.started(agent.KindFix)) != 0 {
		t.Fatalf("test runs = %d, fixes = %d", n, len(h.run.started(agent.KindFix)))
	}
}

func TestTicketOwnedByAnotherItemWaitsForItsCheckpoint(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	blockOn(h, agent.KindBuild, rel, func(s agent.Spec) bool { return s.ItemID == "F-2" })
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mytest" && n == 1 {
			return 1, []string{"FAIL TestOther"}, nil
		}
		return 0, nil, nil
	}
	h.run.on(agent.KindVerify, func(s agent.Spec) script {
		sc := defaultScript(s)
		sc.res.Output = jraw(VerifyResult{Tickets: []Ticket{{ID: "T1", Test: "TestOther", Owner: "other:F-2"}}})
		return sc
	})
	h.start()
	h.addQuick(2)
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	h.approve("F-2")
	h.waitFor("F-2 building", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.approve("F-1")
	h.waitFor("F-1 waits", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "F-2's next checkpoint") })
	if h.store.counterSum("F-1", CountCollision) != 1 || len(h.run.started(agent.KindFix)) != 0 || h.claims.quietOwner("alpha") != "" {
		t.Fatalf("collision=%d fixes=%d quiet=%q", h.store.counterSum("F-1", CountCollision), len(h.run.started(agent.KindFix)), h.claims.quietOwner("alpha"))
	}
	close(rel)
	h.waitFor("both at your check", func() bool {
		h.e.Tick()
		return h.stage("F-1") == StageYourCheck && h.stage("F-2") == StageYourCheck
	})
	if len(h.store.item("F-2").Commits) != 1 || len(h.store.item("F-1").Commits) != 1 {
		t.Fatal("both items should be committed once")
	}
}

func TestCriticOffAndAlways(t *testing.T) {
	for _, tc := range []struct {
		setting string
		want    int
	}{{"off", 0}, {"always", 1}, {"large", 0}} {
		t.Run(tc.setting, func(t *testing.T) {
			h := newHarness(t)
			h.settings.s.Critic = tc.setting
			h.start()
			h.toBuilding("crit")
			h.waitStage("F-1", StageYourCheck)
			if n := len(h.run.started(agent.KindCritic)); n != tc.want {
				t.Fatalf("critic runs = %d, want %d", n, tc.want)
			}
		})
	}
}

// ---- claims ----

func TestRepeatedDenialsMakeTheItemWaitAndResume(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("collides")
	h.waitFor("build running", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.claims.hold("alpha", "F-9", "src/shared.txt")
	for i := 0; i < 3; i++ {
		h.claims.deny("alpha", Denial{Item: "F-1", Path: "src/shared.txt", Holder: "F-9"})
	}
	e.Tick()
	h.waitFor("waiting", func() bool { return h.store.item("F-1").Waiting == "F-9 holds src/shared.txt" })
	h.waitFor("run cancelled", func() bool {
		runs, _ := e.Runs(context.Background(), "F-1")
		for _, r := range runs {
			if r.Kind == agent.KindBuild && r.Status == RunCancelled {
				return true
			}
		}
		return false
	})
	if h.store.counterSum("F-1", CountCollision) != 1 {
		t.Fatalf("collisions = %d", h.store.counterSum("F-1", CountCollision))
	}
	h.steady("still waiting while held", 100*time.Millisecond, func() bool { e.Tick(); return len(h.run.started(agent.KindBuild)) == 1 })
	build := h.store.item("F-1")
	_ = h.claims.ReleaseItem("alpha", "F-9")
	h.waitFor("resumed", func() bool { e.Tick(); return len(h.run.started(agent.KindBuild)) == 2 })
	b2 := h.run.started(agent.KindBuild)[1]
	if b2.Resume != build.BuildSession || b2.Prompt != "src/shared.txt is free now." {
		t.Fatalf("resumed run = resume %q prompt %q", b2.Resume, b2.Prompt)
	}
	h.waitStage("F-1", StageYourCheck)
	if h.claims.holder("alpha", "src/shared.txt") != "" {
		t.Fatal("claim not released at the checkpoint")
	}
}

func TestDeadlockMakesTheNewerItemYield(t *testing.T) {
	h := newHarness(t)
	r1, r2 := make(chan struct{}), make(chan struct{})
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		if s.Resume == "" {
			if s.ItemID == "F-1" {
				sc.block = r1
			} else {
				sc.block = r2
			}
		}
		return sc
	})
	e := h.start()
	h.addQuick(2)
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	h.approve("F-1")
	h.approve("F-2")
	h.waitFor("both building", func() bool { return len(h.run.started(agent.KindBuild)) == 2 })
	h.claims.hold("alpha", "F-1", "a.txt")
	h.claims.hold("alpha", "F-2", "b.txt")
	for i := 0; i < 3; i++ {
		h.claims.deny("alpha", Denial{Item: "F-1", Path: "b.txt", Holder: "F-2"})
		h.claims.deny("alpha", Denial{Item: "F-2", Path: "a.txt", Holder: "F-1"})
	}
	e.Tick()
	h.waitFor("F-2 yields", func() bool { return strings.Contains(h.store.item("F-2").Waiting, "F-1's next checkpoint") })
	h.claims.mu.Lock()
	released := strings.Join(h.claims.rel, ",")
	h.claims.mu.Unlock()
	if !strings.Contains(released, "alpha/F-2") {
		t.Fatalf("the yielding item's claims must be released, releases = %q", released)
	}
	// F-1 gets b.txt and carries on; F-2 waits for F-1's checkpoint
	h.waitFor("F-1 resumes", func() bool {
		e.Tick()
		for _, b := range h.run.started(agent.KindBuild) {
			if b.ItemID == "F-1" && b.Resume != "" {
				return true
			}
		}
		return false
	})
	h.waitStage("F-1", StageYourCheck)
	h.waitFor("F-2 resumes", func() bool {
		e.Tick()
		for _, b := range h.run.started(agent.KindBuild) {
			if b.ItemID == "F-2" && b.Resume != "" {
				return true
			}
		}
		return false
	})
	if c := h.store.counterSum("F-2", CountCollision); c < 2 {
		t.Fatalf("yield should count as a collision: %d", c)
	}
	h.waitStage("F-2", StageYourCheck)
	if len(h.store.item("F-1").Commits) != 1 {
		t.Fatal("F-1 should have its own commit")
	}
}

// ---- stops and failures ----

func TestStalledRunIsCancelledAndStuck(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		for i := 0; i < stallTurns; i++ {
			sc.events = append(sc.events, agent.Event{Type: agent.EvText, Text: "thinking out loud"})
		}
		sc.block = rel
		return sc
	})
	h.start()
	h.toBuilding("stalls")
	h.waitStage("F-1", StageStuck)
	it := h.store.item("F-1")
	if !strings.Contains(it.Problem.Message, "stopped making progress") || it.PausedFrom != StageBuilding || it.BuildSession == "" {
		t.Fatalf("item = %+v from %s session %q", it.Problem, it.PausedFrom, it.BuildSession)
	}
}

func TestToolUseResetsTheStallCount(t *testing.T) {
	h := newHarness(t)
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		for i := 0; i < stallTurns*2; i++ {
			sc.events = append(sc.events, agent.Event{Type: agent.EvText, Text: "x"})
			if i%5 == 4 {
				sc.events = append(sc.events, agent.Event{Type: agent.EvToolUse, Tool: "Read", FilePath: "a"})
			}
		}
		return sc
	})
	h.start()
	h.toBuilding("busy")
	h.waitStage("F-1", StageYourCheck)
}

func TestInvalidStructuredResultRetriesOnceThenSticks(t *testing.T) {
	h := newHarness(t)
	var calls atomic.Int32
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		calls.Add(1)
		sc.res.Output = jraw(map[string]any{"summary": 5})
		return sc
	})
	h.start()
	h.toBuilding("bad json")
	h.waitStage("F-1", StageStuck)
	builds := h.run.started(agent.KindBuild)
	if len(builds) != 2 || builds[1].Resume == "" || !strings.HasPrefix(builds[1].Prompt, "Your result didn't match the schema") {
		t.Fatalf("builds = %d, second = %+v", len(builds), builds[len(builds)-1])
	}
	if p := h.store.item("F-1").Problem; !strings.Contains(p.Message, "didn't match its schema") {
		t.Fatalf("problem = %+v", p)
	}
}

func TestInvalidResultThenValidRecovers(t *testing.T) {
	h := newHarness(t)
	var calls atomic.Int32
	h.run.on(agent.KindQuickSpec, func(s agent.Spec) script {
		sc := defaultScript(s)
		if calls.Add(1) == 1 {
			sc.res.Output = jraw(SpecResult{Title: "no markdown"})
		}
		return sc
	})
	h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	if calls.Load() != 2 {
		t.Fatalf("spec runs = %d", calls.Load())
	}
}

func TestBlockedBuildGetsStuckWithTheReason(t *testing.T) {
	h := newHarness(t)
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		sc.res.Output = jraw(BuildResult{Blocked: "the API key for the thing is missing"})
		return sc
	})
	h.start()
	h.toBuilding("blocked")
	h.waitStage("F-1", StageStuck)
	if p := h.store.item("F-1").Problem; !strings.Contains(p.Hint, "API key for the thing") {
		t.Fatalf("problem = %+v", p)
	}
}

func TestRunFailureMapping(t *testing.T) {
	for _, tc := range []struct {
		name string
		res  agent.Result
		err  error
		want string
	}{
		{"budget", agent.Result{IsError: true, Subtype: "error_max_budget_usd", Terminal: "budget_exhausted"}, nil, "hit its budget cap"},
		{"turns", agent.Result{IsError: true, Subtype: "error_max_turns"}, nil, "ran out of turns"},
		{"no result", agent.Result{}, agent.ErrNoResult, "ended without a result"},
		{"sign in", agent.Result{IsError: true, Text: "Invalid API key · Please run /login"}, nil, "isn't signed in"},
		{"other", agent.Result{IsError: true, Text: "kaboom"}, nil, "stopped with an error"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t)
			h.run.on(agent.KindBuild, func(s agent.Spec) script {
				return script{res: tc.res, err: tc.err}
			})
			h.start()
			h.toBuilding("fails")
			h.waitStage("F-1", StageStuck)
			if p := h.store.item("F-1").Problem; !strings.Contains(p.Message, tc.want) || p.Hint == "" {
				t.Fatalf("problem = %+v", p)
			}
		})
	}
}

func TestBusyOrOverloadedBacksOffThenSucceeds(t *testing.T) {
	h := newHarness(t)
	var calls atomic.Int32
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		if calls.Add(1) == 1 {
			return script{res: agent.Result{IsError: true, Text: "API Error: 529 overloaded"}}
		}
		return defaultScript(s)
	})
	e := h.start()
	h.toBuilding("overload")
	h.waitFor("backoff text", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "Claude is busy") })
	if h.stage("F-1") != StageBuilding {
		t.Fatalf("stage = %s", h.stage("F-1"))
	}
	h.clock.Advance(time.Minute + time.Second)
	h.waitFor("retry", func() bool { e.Tick(); return h.stage("F-1") == StageYourCheck })
}

func TestStartFailureWithMissingCliSticks(t *testing.T) {
	h := newHarness(t)
	h.run.on(agent.KindQuickSpec, func(s agent.Spec) script { return script{startErr: agent.ErrNotFound} })
	h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageStuck)
	if p := h.store.item("F-1").Problem; !strings.Contains(p.Message, "Claude Code isn't installed") {
		t.Fatalf("problem = %+v", p)
	}
}

func TestPromptBuildErrorSticks(t *testing.T) {
	h := newHarness(t)
	h.e = nil
	pr := &errPrompts{}
	h.engine().o.Prompts = pr
	h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageStuck)
}

type errPrompts struct{}

func (errPrompts) Build(PromptInput) (Prompt, error) { return Prompt{}, errors.New("no template") }
