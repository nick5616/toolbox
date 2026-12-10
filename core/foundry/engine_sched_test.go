package foundry

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"toolbox/core/foundry/agent"
)

// blockWhile makes every run of kind (matching pred) wait until release.
func blockOn(h *harness, kind RunKind, release chan struct{}, pred func(agent.Spec) bool) {
	h.run.on(kind, func(s agent.Spec) script {
		sc := defaultScript(s)
		if pred == nil || pred(s) {
			sc.block = release
		}
		return sc
	})
}

// firstOnly blocks only the first run of kind.
func firstOnly(h *harness, kind RunKind, release chan struct{}) {
	var first atomic.Bool
	h.run.on(kind, func(s agent.Spec) script {
		sc := defaultScript(s)
		if first.CompareAndSwap(false, true) {
			sc.block = release
		}
		return sc
	})
}

func (h *harness) addQuick(n int) []Item {
	h.t.Helper()
	in := make([]NewItem, n)
	for i := range in {
		in[i] = NewItem{ProjectID: "alpha", Request: fmt.Sprintf("Quick job %d", i+1), Quick: true}
	}
	items, err := h.e.AddItems(context.Background(), in)
	h.ok(err)
	return items
}

func (h *harness) steady(what string, d time.Duration, cond func() bool) {
	h.t.Helper()
	end := time.Now().Add(d)
	for time.Now().Before(end) {
		if !cond() {
			h.t.Fatalf("%s stopped being true", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestMaxAgentsLimitsConcurrentRuns(t *testing.T) {
	h := newHarness(t)
	s := h.settings.s
	s.MaxAgents, s.SpecAhead = 2, 10
	h.settings.s = s
	rel := make(chan struct{})
	blockOn(h, agent.KindQuickSpec, rel, nil)
	e := h.start()
	h.addQuick(4)
	h.waitFor("two live", func() bool { return len(h.run.started(agent.KindQuickSpec)) == 2 })
	h.steady("only two runs", 150*time.Millisecond, func() bool { return len(h.run.started(agent.KindQuickSpec)) == 2 })
	if st := e.Status(); st.Running != 2 || st.Queued != 2 {
		t.Fatalf("status = %+v", st)
	}
	close(rel)
	for i := 1; i <= 4; i++ {
		h.waitStage(fmt.Sprintf("F-%d", i), StageSpecReview)
	}
	if h.run.maxLive > 2 {
		t.Fatalf("max live = %d", h.run.maxLive)
	}
}

func TestProjectParallelLimitsBuildRuns(t *testing.T) {
	h := newHarness(t)
	h.proj.Parallel = 1
	h.proj.Approval = ApprovalHash(h.proj)
	_ = h.store.SaveProject(context.Background(), h.proj)
	rel := make(chan struct{})
	blockOn(h, agent.KindBuild, rel, nil)
	e := h.start()
	h.addQuick(3)
	for i := 1; i <= 3; i++ {
		h.waitStage(fmt.Sprintf("F-%d", i), StageSpecReview)
		h.approve(fmt.Sprintf("F-%d", i))
	}
	h.waitFor("one build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.steady("one build at a time", 150*time.Millisecond, func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	_ = e
	close(rel)
	for i := 1; i <= 3; i++ {
		h.waitStage(fmt.Sprintf("F-%d", i), StageYourCheck)
	}
	if h.run.maxBy[agent.KindBuild] != 1 {
		t.Fatalf("max parallel builds = %d", h.run.maxBy[agent.KindBuild])
	}
}

func TestSpecAheadLimitsUnreviewedSpecs(t *testing.T) {
	h := newHarness(t)
	h.settings.s.SpecAhead = 2
	h.start()
	h.addQuick(4)
	h.waitFor("two specs", func() bool {
		return h.stage("F-1") == StageSpecReview && h.stage("F-2") == StageSpecReview
	})
	h.steady("only two specs ahead", 150*time.Millisecond, func() bool {
		return h.stage("F-3") == StageQueued && h.stage("F-4") == StageQueued
	})
	h.approve("F-1") // approving frees a place: the next spec starts at once
	h.waitStage("F-3", StageSpecReview)
	if h.stage("F-4") != StageQueued {
		t.Fatalf("F-4 = %s", h.stage("F-4"))
	}
}

func TestPriorityOrderThenAge(t *testing.T) {
	h := newHarness(t)
	h.settings.s.MaxAgents = 1
	e := h.start()
	ctx := context.Background()
	h.ok(e.PauseFactory(true))
	items := h.addQuick(3)
	h.ok(e.SetPriority(ctx, items[2].ID, 0.5))
	h.ok(e.PauseFactory(false))
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	var order []string
	for _, s := range h.run.started(agent.KindQuickSpec) {
		order = append(order, s.ItemID)
	}
	if strings.Join(order, ",") != "F-3,F-1,F-2" {
		t.Fatalf("start order = %v", order)
	}
}

func TestFactoryPauseStopsNewRuns(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	h.ok(e.PauseFactory(true))
	h.addQuick(1)
	h.steady("nothing starts", 150*time.Millisecond, func() bool { return len(h.run.kinds()) == 0 })
	if !e.Status().Paused {
		t.Fatal("status should show paused")
	}
	h.ok(e.PauseFactory(false))
	h.waitStage("F-1", StageSpecReview)
}

func TestVerifyIsSerializedPerProject(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mytest" {
			return 0, nil, rel
		}
		return 0, nil, nil
	}
	h.start()
	h.addQuick(2)
	h.waitStage("F-1", StageSpecReview)
	h.waitStage("F-2", StageSpecReview)
	h.approve("F-1")
	h.approve("F-2")
	h.waitFor("a test run", func() bool { return len(h.cmds.callsFor("mytest")) == 1 })
	h.steady("one test run at a time", 200*time.Millisecond, func() bool { return len(h.cmds.callsFor("mytest")) == 1 })
	if o := h.claims.quietOwner("alpha"); o == "" {
		t.Fatal("the project should be quiet during verify")
	}
	close(rel)
	h.waitStage("F-1", StageYourCheck)
	h.waitStage("F-2", StageYourCheck)
	if h.cmds.maxLive[h.repo] != 1 {
		t.Fatalf("parallel test runs = %d", h.cmds.maxLive[h.repo])
	}
	if o := h.claims.quietOwner("alpha"); o != "" {
		t.Fatalf("quiet left on for %s", o)
	}
}

// ---- budgets and billing ----

func TestBudgetCapsCountPlanSpendAsNothing(t *testing.T) {
	h := newHarness(t)
	h.settings.s.DailyUSD, h.settings.s.ItemUSD = 0.15, 0.15 // each fake run costs 0.10 on the plan
	e := h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitStage("F-1", StageYourCheck)
	st := e.Status()
	if st.BudgetHit != "" || st.TodayUSD < 0.19 || st.TodayAPIUSD != 0 || st.Billing != BillingPlan {
		t.Fatalf("status = %+v", st)
	}
	it := h.store.item("F-1")
	if it.Cost.PlanUSD < 0.19 || it.Cost.APIUSD != 0 {
		t.Fatalf("cost = %+v", it.Cost)
	}
}

func (h *harness) restPlan(d time.Duration) {
	h.t.Helper()
	b := fmt.Sprintf(`{"restUntil":%d}`, h.clock.Now().Add(d).UnixMilli())
	h.ok(writeFileAtomic(h.paths.BillingFile(), []byte(b)))
}

func TestBudgetStopsOnApiSpend(t *testing.T) {
	h := newHarness(t)
	h.restPlan(5 * time.Hour)
	h.settings.s.DailyUSD, h.settings.s.ItemUSD, h.settings.s.MaxAgents, h.settings.s.SpecAhead = 0.25, 100, 1, 10
	e := h.start()
	_, err := e.SetAPIKey("sk-ant-abcdefgh1234")
	h.ok(err)
	h.addQuick(4)
	// 0.10 per run on the API: the third run would pass 0.25, so the day stops it
	h.waitFor("day budget", func() bool { return e.Status().BudgetHit == "day" })
	h.waitFor("spend", func() bool { return e.Status().TodayAPIUSD >= 0.25 })
	h.steady("no more runs", 150*time.Millisecond, func() bool { return len(h.run.kinds()) == 3 })
	var waiting Item
	for _, id := range []string{"F-1", "F-2", "F-3", "F-4"} {
		if it := h.store.item(id); it.Stage == StageQueued && it.Waiting != "" {
			waiting = it
		}
	}
	if !strings.Contains(waiting.Waiting, "daily API budget") {
		t.Fatalf("waiting text = %q", waiting.Waiting)
	}
	for _, s := range h.run.started("") {
		if s.APIKey != "sk-ant-abcdefgh1234" {
			t.Fatalf("run %s didn't use the key", s.ItemID)
		}
	}
	// raising the cap lets it carry on
	s := e.Settings()
	s.DailyUSD = 100
	if _, err := e.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	h.waitFor("all specs", func() bool {
		for _, id := range []string{"F-1", "F-2", "F-3", "F-4"} {
			if h.stage(id) != StageSpecReview {
				return false
			}
		}
		return true
	})
	if e.Status().BudgetHit != "" {
		t.Fatalf("budget still hit: %+v", e.Status())
	}
}

func TestItemBudgetStopsOneItem(t *testing.T) {
	h := newHarness(t)
	h.restPlan(5 * time.Hour)
	h.settings.s.DailyUSD, h.settings.s.ItemUSD = 100, 0.15
	h.cmds.handler = func(c cmdCall, n int) (int, []string, chan struct{}) {
		if c.Argv[0] == "mytest" {
			return 1, []string{"FAIL TestX"}, nil
		}
		return 0, nil, nil
	}
	e := h.start()
	_, err := e.SetAPIKey("sk-ant-abcdefgh1234")
	h.ok(err)
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1") // spec 0.10 + build 0.10 = 0.20 ≥ 0.15, so the verify run can't start
	h.waitFor("item budget", func() bool { return e.Status().BudgetHit == "item:F-1" })
	it := h.store.item("F-1")
	if it.Stage != StageVerifying || !strings.Contains(it.Waiting, "F-1 reached its API budget") {
		t.Fatalf("item = %s %q", it.Stage, it.Waiting)
	}
	if len(h.run.started(agent.KindVerify)) != 0 {
		t.Fatal("verify started over budget")
	}
}

func TestPlanRestingSwitchesToApiAndBack(t *testing.T) {
	h := newHarness(t)
	resets := h.clock.Now().Add(2 * time.Hour)
	rel := make(chan struct{})
	var n atomic.Int32
	h.run.on(agent.KindBuild, func(s agent.Spec) script {
		sc := defaultScript(s)
		if n.Add(1) == 1 {
			sc.events = []agent.Event{{Type: agent.EvRateLimit, Limit: agent.RateLimit{Status: "rejected", ResetsAt: resets.Unix(), Type: "five_hour"}}}
			sc.block = rel
		}
		return sc
	})
	e := h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	h.approve("F-1")
	h.waitFor("plan resting", func() bool { return e.Status().PlanRestsUntil != 0 })
	st := e.Status()
	if st.Billing != BillingAPI || st.PlanRestsUntil != resets.Unix()*1000 {
		t.Fatalf("status = %+v", st)
	}
	// no key: the item waits and says why
	h.waitFor("waiting text", func() bool { return strings.Contains(h.store.item("F-1").Waiting, "Your plan is resting until") })
	if w := h.store.item("F-1").Waiting; !strings.Contains(w, "Add an API key to keep going.") || h.stage("F-1") != StageBuilding {
		t.Fatalf("waiting = %q stage %s", w, h.stage("F-1"))
	}
	runs, _ := e.Runs(context.Background(), "F-1")
	var interrupted bool
	for _, r := range runs {
		interrupted = interrupted || (r.Kind == agent.KindBuild && r.Status == RunInterrupted)
	}
	if !interrupted {
		t.Fatalf("the cut-off build should be interrupted: %+v", runs)
	}
	if _, err := h.e.SetAPIKey("sk-ant-abcdefgh1234"); err != nil {
		t.Fatal(err)
	}
	// the interrupted build resumes its session on the API key
	h.waitStage("F-1", StageYourCheck)
	builds := h.run.started(agent.KindBuild)
	if len(builds) != 2 || builds[1].APIKey != "sk-ant-abcdefgh1234" || builds[1].Resume != h.store.item("F-1").BuildSession ||
		builds[1].Prompt != "You were interrupted; continue." || builds[0].APIKey != "" {
		t.Fatalf("builds = %+v", builds)
	}
	// persisted, so a restart still knows
	if b := readFileOrEmpty(h.paths.BillingFile()); !strings.Contains(b, fmt.Sprint(resets.Unix()*1000)) {
		t.Fatalf("billing file = %q", b)
	}
	// the reset passes: back on the plan
	h.clock.Advance(2*time.Hour + time.Minute)
	e.Tick()
	h.waitFor("plan again", func() bool { return e.Status().Billing == BillingPlan && e.Status().PlanRestsUntil == 0 })
	h.addQuick(1)
	h.waitStage("F-2", StageSpecReview)
	for _, s := range h.run.started(agent.KindQuickSpec) {
		if s.ItemID == "F-2" && s.APIKey != "" {
			t.Fatal("after the reset runs go back to the plan")
		}
	}
}

func TestRunsBilledToThePlanNeverCarryTheKey(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	_, err := e.SetAPIKey("sk-ant-abcdefgh1234")
	h.ok(err)
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	for _, s := range h.run.started("") {
		if s.APIKey != "" {
			t.Fatal("a plan run got the key")
		}
	}
	set := e.Settings()
	if set.APIKeySource != "stored" || set.APIKeyHint != "1234" {
		t.Fatalf("settings = %+v", set)
	}
	// the key never reaches settings JSON or events
	for _, ev := range h.em.events {
		if strings.Contains(fmt.Sprintf("%+v", ev.Data), "abcdefgh") {
			t.Fatalf("key leaked in event %s", ev.Name)
		}
	}
	if strings.Contains(fmt.Sprintf("%+v", h.settings.s), "abcdefgh") {
		t.Fatal("key leaked into the settings store")
	}
	if k, _ := h.secrets.APIKey(); k != "sk-ant-abcdefgh1234" {
		t.Fatal("key not stored in secrets")
	}
	set, err = e.SetAPIKey("")
	if err != nil || set.APIKeySource != "" || set.APIKeyHint != "" {
		t.Fatalf("after remove = %+v %v", set, err)
	}
	if k, _ := h.secrets.APIKey(); k != "" {
		t.Fatal("key not removed")
	}
	if _, err := e.SetAPIKey("short"); err == nil {
		t.Fatal("short key accepted")
	}
}

func TestEnvApiKeySource(t *testing.T) {
	h := newHarness(t)
	h.restPlan(time.Hour)
	h.settings.s.APIKeySource = "env"
	t.Setenv("ANTHROPIC_API_KEY", "sk-env-key-9999")
	h.start()
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	if s := h.run.started(agent.KindQuickSpec)[0]; s.APIKey != "sk-env-key-9999" {
		t.Fatalf("env key not used: %+v", s)
	}
}

func readFileOrEmpty(path string) string {
	b, _ := os.ReadFile(path)
	return string(b)
}
