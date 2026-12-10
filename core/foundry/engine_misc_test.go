package foundry

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core/foundry/agent"
)

// ---- ledger ----

func TestLedgerMathAndGroups(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	day1 := time.Date(2026, 12, 8, 12, 0, 0, 0, time.Local).UnixMilli()
	day2 := time.Date(2026, 12, 9, 12, 0, 0, 0, time.Local).UnixMilli()
	mk := func(id string, doneAt int64, usd float64, round int, size string) {
		sp := Spec{Size: size}
		it := Item{ID: id, ProjectID: "alpha", Title: "t " + id, Stage: StageDone, DoneAt: doneAt, Round: round, Spec: &sp,
			Cost: Cost{USD: usd, WallMs: int64(usd * 1000)}, Playbook: "pb1"}
		h.ok(h.store.SaveItem(ctx, it))
	}
	mk("F-1", day1, 1, 0, SizeS)
	mk("F-2", day1, 3, 0, SizeS)
	mk("F-3", day2, 10, 1, SizeL)
	run := func(id, item, model string, kind RunKind, at int64, c Cost) {
		h.ok(h.store.SaveRun(ctx, RunRecord{ID: id, ItemID: item, ProjectID: "alpha", Kind: kind, Model: model, Status: RunOK, StartedAt: at, Cost: c, Playbook: "pb1"}))
	}
	run("r1", "F-1", "sonnet", agent.KindBuild, day1, Cost{USD: 1, PlanUSD: 1, InTokens: 100, CacheRead: 300})
	run("r2", "F-2", "opus", agent.KindQuickSpec, day1, Cost{USD: 3, APIUSD: 3})
	run("r3", "F-3", "sonnet", agent.KindBuild, day2, Cost{USD: 10, PlanUSD: 10})
	h.ok(h.store.AddCounter(ctx, "F-3", CountFixLoop, 2, day2))
	h.ok(h.store.AddCounter(ctx, "F-3", CountCollision, 1, day2))
	h.ok(h.store.AddCounter(ctx, "F-1", CountSpecSendBack, 1, day1))
	e := h.start()
	from := day1 - int64(time.Hour/time.Millisecond)

	l, err := e.Ledger(ctx, LedgerQuery{From: from, GroupBy: "day"})
	h.ok(err)
	if len(l.Rows) != 2 || l.Rows[0].Key != "2026-12-08" || l.Rows[1].Key != "2026-12-09" {
		t.Fatalf("rows = %+v", l.Rows)
	}
	d1, d2 := l.Rows[0], l.Rows[1]
	if d1.Items != 2 || d1.FirstPass != 2 || d1.Cost.USD != 4 || d1.Cost.APIUSD != 3 || d1.MedianUSD != 2 || d1.SpecSendBack != 1 {
		t.Fatalf("day 1 = %+v", d1)
	}
	if d1.CacheShare != 0.75 {
		t.Fatalf("cache share = %v", d1.CacheShare)
	}
	if d2.Items != 1 || d2.FirstPass != 0 || d2.FixLoops != 2 || d2.Collisions != 1 || d2.MedianUSD != 10 {
		t.Fatalf("day 2 = %+v", d2)
	}
	if l.Totals.Items != 3 || l.Totals.Cost.USD != 14 || l.Totals.FirstPass != 2 {
		t.Fatalf("totals = %+v", l.Totals)
	}
	for _, g := range []string{"project", "model", "kind", "playbook", "size", "item"} {
		l, err := e.Ledger(ctx, LedgerQuery{From: from, GroupBy: g})
		if err != nil || len(l.Rows) == 0 || l.Totals.Cost.USD != 14 {
			t.Fatalf("group %s: %v %+v", g, err, l.Totals)
		}
	}
	l, _ = e.Ledger(ctx, LedgerQuery{From: from, GroupBy: "model"})
	if l.Rows[0].Key != "sonnet" || l.Rows[0].Cost.USD != 11 || l.Rows[1].Key != "opus" {
		t.Fatalf("by model = %+v", l.Rows)
	}
	l, _ = e.Ledger(ctx, LedgerQuery{From: from, GroupBy: "size"})
	if l.Rows[0].Key != SizeL || l.Rows[1].Key != SizeS || l.Rows[1].Items != 2 {
		t.Fatalf("by size = %+v", l.Rows)
	}
	l, _ = e.Ledger(ctx, LedgerQuery{From: day2 - 1000, To: day2 + 1000, GroupBy: "day"})
	if l.Totals.Items != 1 || l.Totals.Cost.USD != 10 {
		t.Fatalf("range totals = %+v", l.Totals)
	}
	l, _ = e.Ledger(ctx, LedgerQuery{From: from, GroupBy: "day", ProjectID: "nothing"})
	if len(l.Rows) != 0 || l.Totals.Cost.USD != 0 {
		t.Fatalf("other project = %+v", l)
	}
	if _, err := e.Ledger(ctx, LedgerQuery{GroupBy: "weather"}); err == nil {
		t.Fatal("bad groupBy accepted")
	}
}

func TestMedian(t *testing.T) {
	if median([]float64{}) != 0 || median([]float64{5}) != 5 || median([]float64{4, 1, 3}) != 3 || median([]int64{1, 2, 3, 10}) != 2 {
		t.Fatal("median wrong")
	}
}

// ---- playbook ----

func TestPlaybookVersioning(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	files, v0, err := e.Playbook()
	h.ok(err)
	if len(files) == 0 || len(v0) != 12 {
		t.Fatalf("files %d version %q", len(files), v0)
	}
	vs, _ := e.PlaybookVersions()
	if len(vs) != 1 || vs[0].Hash != v0 || vs[0].Note != "default" {
		t.Fatalf("versions = %+v", vs)
	}
	name := files[0].Name
	v1, err := e.SavePlaybookFile(name, files[0].Content+"\nExtra rule.\n")
	h.ok(err)
	if v1 == v0 {
		t.Fatal("an edit must change the version")
	}
	files, v, _ := e.Playbook()
	if v != v1 || !files[0].Overridden || !strings.Contains(files[0].Content, "Extra rule") || files[0].Default == files[0].Content {
		t.Fatalf("after edit: %q overridden %v", v, files[0].Overridden)
	}
	if _, err := os.Stat(filepath.Join(h.paths.PlaybookDir(), name)); err != nil {
		t.Fatalf("override file missing: %v", err)
	}
	// saving the default text again drops the override and returns to the first version
	v2, err := e.SavePlaybookFile(name, files[0].Default)
	h.ok(err)
	if v2 != v0 {
		t.Fatalf("version %s, want back to %s", v2, v0)
	}
	if _, err := os.Stat(filepath.Join(h.paths.PlaybookDir(), name)); err == nil {
		t.Fatal("override should be gone")
	}
	_, _ = e.SavePlaybookFile(name, "mine")
	if v3, err := e.ResetPlaybookFile(name); err != nil || v3 != v0 {
		t.Fatalf("reset = %s %v", v3, err)
	}
	vs, _ = e.PlaybookVersions()
	notes := []string{}
	for _, v := range vs {
		notes = append(notes, v.Note)
	}
	if len(vs) < 4 || vs[1].Note != "edited "+name || vs[len(vs)-1].Note != "reset "+name {
		t.Fatalf("notes = %v", notes)
	}
	for _, bad := range []string{"../x.md", "nope.md", "spec.txt"} {
		if _, err := e.SavePlaybookFile(bad, "x"); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	if _, err := e.SavePlaybookFile(name, "  \n"); err == nil {
		t.Fatal("accepted an empty file")
	}
	// the version is stamped on new items
	h.addQuick(1)
	h.waitStage("F-1", StageSpecReview)
	if h.store.item("F-1").Playbook != v0 {
		t.Fatalf("item playbook = %q", h.store.item("F-1").Playbook)
	}
}

func TestPlaybookHashIsOrderIndependentAndContentSensitive(t *testing.T) {
	a := PlaybookHash(map[string]string{"a.md": "1", "b.md": "2"})
	b := PlaybookHash(map[string]string{"b.md": "2", "a.md": "1"})
	c := PlaybookHash(map[string]string{"a.md": "1", "b.md": "3"})
	if a != b || a == c || len(a) != 12 {
		t.Fatalf("%s %s %s", a, b, c)
	}
}

// ---- lessons ----

func (h *harness) retroWith(texts ...string) {
	h.run.on(agent.KindRetro, func(s agent.Spec) script {
		sc := defaultScript(s)
		var rr RetroResult
		for i, tx := range texts {
			rr.Lessons = append(rr.Lessons, struct {
				Scope    string `json:"scope"`
				Text     string `json:"text"`
				Evidence string `json:"evidence"`
			}{Scope: []string{"project", "global"}[i%2], Text: tx, Evidence: "seen in F-1"})
		}
		sc.res.Output = jraw(rr)
		return sc
	})
}

func (h *harness) sendBackOnce() {
	h.toBuilding("lesson source")
	h.waitStage("F-1", StageYourCheck)
	ctx := context.Background()
	_, err := h.e.MarkCheck(ctx, "F-1", "M1", CheckBroken, "wrong")
	h.ok(err)
	h.ok(h.e.SendBackCheck(ctx, "F-1", ""))
}

func TestRetroProposesLessonsAndAcceptingBustsTheBriefCache(t *testing.T) {
	h := newHarness(t)
	h.retroWith("Run the linter first", "run the linter first", "Prefer small commits", "Third", "Fourth is cut off")
	e := h.start()
	ctx := context.Background()
	h.sendBackOnce()
	h.waitFor("lessons", func() bool { ls, _ := e.Lessons(ctx); return len(ls) > 0 })
	ls, _ := e.Lessons(ctx)
	// ≤ 3 per retro, and a repeat in another scope or case is not a repeat in the same one
	if len(ls) != 3 || ls[0].Status != "proposed" || ls[0].ItemID != "F-1" || ls[0].Scope != "project" || ls[0].ProjectID != "alpha" {
		t.Fatalf("lessons = %+v", ls)
	}
	if e.Status().ProposedLessons != 3 {
		t.Fatalf("status proposed = %d", e.Status().ProposedLessons)
	}
	if err := e.DecideLesson(ctx, "L-nope", "accepted", ""); err == nil {
		t.Fatal("decided a missing lesson")
	}
	if err := e.DecideLesson(ctx, ls[0].ID, "maybe", ""); err == nil {
		t.Fatal("accepted a bad status")
	}
	h.ok(e.DecideLesson(ctx, ls[0].ID, "accepted", "  Lint before you commit  "))
	h.ok(e.DecideLesson(ctx, ls[1].ID, "dismissed", ""))
	ls, _ = e.Lessons(ctx)
	if ls[0].Status != "proposed" || ls[1].Status != "accepted" || ls[1].Text != "Lint before you commit" || ls[2].Status != "dismissed" {
		t.Fatalf("order = %+v", ls)
	}
	h.waitFor("status", func() bool { return e.Status().ProposedLessons == 1 })
	// the next brief carries the accepted lesson, so the cache key changed
	h.addQuick(1)
	h.waitStage("F-2", StageSpecReview)
	h.briefer.mu.Lock()
	last := h.briefer.calls[len(h.briefer.calls)-1]
	h.briefer.mu.Unlock()
	if len(last.Lessons) != 1 || last.Lessons[0].Text != "Lint before you commit" {
		t.Fatalf("brief lessons = %+v", last.Lessons)
	}
	if !strings.Contains(h.run.started(agent.KindQuickSpec)[1].SystemAppend, "Lint before you commit") {
		t.Fatalf("system = %q", h.run.started(agent.KindQuickSpec)[1].SystemAppend)
	}
}

func TestLessonCapIsThirtyPerScope(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	var ls []Lesson
	for i := 0; i < lessonCap+1; i++ {
		ls = append(ls, Lesson{ID: fmt.Sprintf("L-%d", i), Scope: "global", Text: fmt.Sprintf("rule %d", i), Status: "proposed", CreatedAt: int64(i)})
	}
	ls = append(ls, Lesson{ID: "L-p", Scope: "project", ProjectID: "alpha", Text: "p", Status: "proposed", CreatedAt: 99})
	lessonMu.Lock()
	h.ok(e.writeLessonsLocked(ls))
	lessonMu.Unlock()
	for i := 0; i < lessonCap; i++ {
		h.ok(e.DecideLesson(ctx, fmt.Sprintf("L-%d", i), "accepted", ""))
	}
	err := e.DecideLesson(ctx, fmt.Sprintf("L-%d", lessonCap), "accepted", "")
	if err == nil || !strings.Contains(err.Error(), "30 lessons") {
		t.Fatalf("err = %v", err)
	}
	h.ok(e.DecideLesson(ctx, "L-p", "accepted", "")) // another scope has its own room
	h.ok(e.DecideLesson(ctx, "L-0", "dismissed", ""))
	h.ok(e.DecideLesson(ctx, fmt.Sprintf("L-%d", lessonCap), "accepted", ""))
}

// ---- scout ----

func TestScoutProposalsAndAcceptingWritesAnOverride(t *testing.T) {
	h := newHarness(t)
	files, _, _ := h.start().Playbook()
	e := h.e
	name := files[0].Name
	h.run.on(agent.KindScout, func(s agent.Spec) script {
		sc := defaultScript(s)
		var sr ScoutResult
		sr.Proposals = append(sr.Proposals,
			struct {
				Title    string   `json:"title"`
				File     string   `json:"file"`
				Change   string   `json:"change"`
				Why      string   `json:"why"`
				Effect   string   `json:"effect"`
				Sources  []Source `json:"sources"`
				NeedsApp bool     `json:"needsApp"`
			}{Title: "Tighter spec", File: name, Change: "# New " + name + "\nBe brief.\n", Why: "w", Effect: "e", Sources: []Source{{Title: "doc", URL: "https://example.com"}}},
			struct {
				Title    string   `json:"title"`
				File     string   `json:"file"`
				Change   string   `json:"change"`
				Why      string   `json:"why"`
				Effect   string   `json:"effect"`
				Sources  []Source `json:"sources"`
				NeedsApp bool     `json:"needsApp"`
			}{Title: "Needs an update", File: name, Change: "x", NeedsApp: true})
		sc.res.Output = jraw(sr)
		return sc
	})
	ctx := context.Background()
	id, err := e.StartScout(ctx)
	h.ok(err)
	if id == "" {
		t.Fatal("no run id")
	}
	h.waitFor("proposals", func() bool { ps, _ := e.Proposals(ctx); return len(ps) == 2 })
	sc := h.run.started(agent.KindScout)[0]
	if sc.ItemID != "" || sc.Dir != h.repos || !contains(sc.Tools, "WebSearch") || !contains(sc.Tools, "WebFetch") || sc.Model != "opus" {
		t.Fatalf("scout spec = %+v", sc)
	}
	ps, _ := e.Proposals(ctx)
	var tight, needs Proposal
	for _, p := range ps {
		if p.Title == "Tighter spec" {
			tight = p
		} else {
			needs = p
		}
	}
	if tight.Status != "proposed" || tight.RunID != id || len(tight.Sources) != 1 {
		t.Fatalf("proposal = %+v", tight)
	}
	_, v0, _ := e.Playbook()
	h.ok(e.DecideProposal(ctx, tight.ID, "accepted"))
	_, v1, _ := e.Playbook()
	if v1 == v0 {
		t.Fatal("accepting a playbook proposal must change the version")
	}
	b, err := os.ReadFile(filepath.Join(h.paths.PlaybookDir(), name))
	if err != nil || !strings.Contains(string(b), "Be brief.") {
		t.Fatalf("override = %q %v", b, err)
	}
	vs, _ := e.PlaybookVersions()
	if vs[len(vs)-1].Note != "Scout: Tighter spec" {
		t.Fatalf("version note = %q", vs[len(vs)-1].Note)
	}
	h.ok(e.DecideProposal(ctx, needs.ID, "accepted")) // a Toolbox change writes nothing
	if _, v2, _ := e.Playbook(); v2 != v1 {
		t.Fatal("a needs-app proposal must not change the playbook")
	}
	if err := e.DecideProposal(ctx, "nope", "accepted"); err == nil {
		t.Fatal("decided a missing proposal")
	}
}

func TestScoutScheduleAndOneAtATime(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	h.settings.s.Scout = "weekly"
	firstOnly(h, agent.KindScout, rel)
	e := h.start()
	e.Tick()
	h.waitFor("scheduled scout", func() bool { return len(h.run.started(agent.KindScout)) == 1 })
	if _, err := e.StartScout(context.Background()); err == nil {
		t.Fatal("a second scout started")
	}
	close(rel)
	h.waitFor("scout done", func() bool { return e.Status().Running == 0 })
	e.Tick()
	h.clock.Advance(6 * 24 * time.Hour)
	e.Tick()
	time.Sleep(50 * time.Millisecond)
	if n := len(h.run.started(agent.KindScout)); n != 1 {
		t.Fatalf("scouts after 6 days = %d", n)
	}
	h.clock.Advance(2 * 24 * time.Hour)
	h.waitFor("weekly scout", func() bool { e.Tick(); return len(h.run.started(agent.KindScout)) == 2 })
}

// ---- terminal buffer ----

type chunkLog struct {
	mu sync.Mutex
	cs []TermChunk
}

func (c *chunkLog) add(t TermChunk) { c.mu.Lock(); c.cs = append(c.cs, t); c.mu.Unlock() }
func (c *chunkLog) all() []TermChunk {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]TermChunk(nil), c.cs...)
}

func TestTermBufBatchesAndChunks(t *testing.T) {
	var log chunkLog
	path := filepath.Join(t.TempDir(), "t.term")
	tb := newTermBuf("r1", path, log.add)
	for i := 0; i < 10; i++ {
		tb.Write([]byte("hello "))
	}
	time.Sleep(200 * time.Millisecond)
	cs := log.all()
	if len(cs) != 1 || cs[0].Seq != 0 {
		t.Fatalf("small writes should batch into one chunk: %+v", cs)
	}
	if b, _ := base64.StdEncoding.DecodeString(cs[0].Data); string(b) != strings.Repeat("hello ", 10) {
		t.Fatalf("data = %q", b)
	}
	big := bytes.Repeat([]byte("x"), 100<<10)
	tb.Write(big)
	tb.Close()
	cs = log.all()
	var got int64
	for _, c := range cs[1:] {
		if c.Seq != 60+got {
			t.Fatalf("chunk seq %d, want %d", c.Seq, 60+got)
		}
		if len(c.Data) > 64<<10 {
			t.Fatalf("chunk of %d base64 bytes", len(c.Data))
		}
		b, _ := base64.StdEncoding.DecodeString(c.Data)
		got += int64(len(b))
	}
	if got != int64(len(big)) || len(cs) != 4 {
		t.Fatalf("got %d bytes in %d chunks", got, len(cs))
	}
	if tb.isLive() {
		t.Fatal("closed buffer is live")
	}
	if fi, err := os.Stat(path); err != nil || fi.Size() != 60+int64(len(big)) {
		t.Fatalf("file = %v %v", fi, err)
	}
}

func TestTermBufKeepsTwoMiBAndServesOlderFromFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.term")
	tb := newTermBuf("r1", path, nil)
	block := func(b byte) []byte { return bytes.Repeat([]byte{b}, 1<<20) }
	for i := 0; i < 5; i++ {
		tb.Write(block(byte('a' + i)))
	}
	if int64(len(tb.buf)) > termKeep+termSlack || tb.base == 0 || tb.total != 5<<20 {
		t.Fatalf("buf %d base %d total %d", len(tb.buf), tb.base, tb.total)
	}
	off, data := tb.Backlog(4 << 20) // in memory
	if off != 4<<20 || len(data) != 1<<20 || data[0] != 'e' {
		t.Fatalf("memory backlog = %d %d", off, len(data))
	}
	off, data = tb.Backlog(0) // trimmed: from the file
	if off != 0 || len(data) == 0 || data[0] != 'a' {
		t.Fatalf("file backlog = %d %d", off, len(data))
	}
	if _, data = tb.Backlog(1 << 40); len(data) != 0 {
		t.Fatal("past the end should be empty")
	}
	tb.Close()
}

func TestTermBacklogForLiveAndFinishedRuns(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	tb := e.newTerm("run-x")
	tb.Write([]byte("abc"))
	b, err := e.TermBacklog("run-x", 1)
	h.ok(err)
	if d, _ := base64.StdEncoding.DecodeString(b.Data); string(d) != "bc" || !b.Live || b.From != 1 {
		t.Fatalf("live backlog = %+v %q", b, d)
	}
	e.endTerm(tb)
	b, _ = e.TermBacklog("run-x", 0)
	if d, _ := base64.StdEncoding.DecodeString(b.Data); string(d) != "abc" || b.Live {
		t.Fatalf("finished backlog = %+v %q", b, d)
	}
	b, _ = e.TermBacklog("unknown-run", 0)
	if b.Data != "" {
		t.Fatalf("unknown run = %+v", b)
	}
}

// ---- repos and projects ----

func TestSetReposFolderCreatesProjects(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	beta := filepath.Join(h.repos, "Beta Tool")
	gamma := filepath.Join(h.repos, "gamma")
	h.ok(os.MkdirAll(beta, 0o755))
	h.ok(os.MkdirAll(gamma, 0o755))
	h.scanner.dirs = []string{h.repo, beta, gamma}
	h.scanner.scans[beta] = Scan{IsGit: true, Branch: "main", Stack: []string{"go"}, TestCmd: []string{"go", "test", "./..."}, BuildCmd: []string{"go", "build", "./..."}}
	h.scanner.scans[gamma] = Scan{IsGit: false}
	e := h.start()
	h.ok(e.SetReposFolder(ctx, h.repos))
	ps, _ := e.Projects(ctx)
	by := map[string]Project{}
	for _, p := range ps {
		by[p.ID] = p
	}
	if len(ps) != 3 {
		t.Fatalf("projects = %d", len(ps))
	}
	b := by["beta-tool"]
	if b.Name != "Beta Tool" || b.Armed || strings.Join(b.TestCmd, " ") != "go test ./..." || b.Mode != ModeBypass || b.Parallel != 2 || !b.SpecInRepo || b.DeployCmd == nil {
		t.Fatalf("new project = %+v", b)
	}
	if !contains(b.AllowBash, "Bash(go test ./...:*)") {
		t.Fatalf("allow = %v", b.AllowBash)
	}
	if by["gamma"].Scan.IsGit {
		t.Fatal("gamma is not a git repo")
	}
	if !by["alpha"].Armed {
		t.Fatal("a rescan must not disarm a known project")
	}
	// a folder that vanished is marked missing; a new scan doesn't create duplicates
	h.ok(os.RemoveAll(gamma))
	h.scanner.dirs = []string{h.repo, beta}
	h.ok(e.Rescan(ctx, ""))
	ps, _ = e.Projects(ctx)
	if len(ps) != 3 {
		t.Fatalf("projects after rescan = %d", len(ps))
	}
	for _, p := range ps {
		if (p.ID == "gamma") != p.Missing {
			t.Fatalf("%s missing = %v", p.ID, p.Missing)
		}
	}
	if err := e.SetReposFolder(ctx, filepath.Join(h.repos, "nope")); err == nil {
		t.Fatal("accepted a folder that doesn't exist")
	}
	if err := e.SetReposFolder(ctx, ""); err == nil {
		t.Fatal("accepted an empty folder")
	}
}

func TestMissingProjectPausesItsItems(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("repo goes away")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	h.ok(os.RemoveAll(h.repo))
	h.scanner.dirs = nil
	h.ok(e.Rescan(context.Background(), ""))
	h.waitStage("F-1", StagePaused)
}

func TestSaveProjectDisarmsOnChangeAndArmNeedsTheHash(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	p := h.proj
	same, err := e.SaveProject(ctx, p) // no change: still armed
	h.ok(err)
	if !same.Armed {
		t.Fatal("an unchanged save must keep the approval")
	}
	p.Name = "Alpha renamed" // the name isn't part of what's approved
	if got, _ := e.SaveProject(ctx, p); !got.Armed {
		t.Fatal("renaming must keep the approval")
	}
	p.TestCmd = []string{"othertest"}
	got, err := e.SaveProject(ctx, p)
	h.ok(err)
	if got.Armed || got.Approval != "" {
		t.Fatalf("a changed command must disarm: %+v", got)
	}
	if _, err := e.Arm(ctx, "alpha", "stale"); err == nil {
		t.Fatal("armed with the wrong hash")
	}
	if _, err := e.Arm(ctx, "alpha", ""); err == nil {
		t.Fatal("armed with no hash")
	}
	armed, err := e.Arm(ctx, "alpha", ApprovalHash(got))
	h.ok(err)
	if !armed.Armed || armed.Approval != ApprovalHash(got) {
		t.Fatalf("armed = %+v", armed)
	}
	d, _ := e.Disarm(ctx, "alpha")
	if d.Armed {
		t.Fatal("still armed")
	}
	p.Mode = "nonsense"
	if _, err := e.SaveProject(ctx, p); err == nil {
		t.Fatal("accepted a bad mode")
	}
	if _, err := e.SaveProject(ctx, Project{ID: "ghost", Mode: ModeBypass}); err == nil {
		t.Fatal("saved a project that doesn't exist")
	}
}

func TestDisarmingPausesRunningItems(t *testing.T) {
	h := newHarness(t)
	rel := make(chan struct{})
	firstOnly(h, agent.KindBuild, rel)
	e := h.start()
	h.toBuilding("disarm")
	h.waitFor("build", func() bool { return len(h.run.started(agent.KindBuild)) == 1 })
	_, err := e.Disarm(context.Background(), "alpha")
	h.ok(err)
	h.waitStage("F-1", StagePaused)
}

func TestDeriveAllow(t *testing.T) {
	got := DeriveAllow(Project{TestCmd: []string{"npm", "test"}, BuildCmd: []string{"go", "build", "./..."}, Scan: Scan{Stack: []string{"go"}}})
	for _, want := range []string{"Bash(npm test:*)", "Bash(go build ./...:*)", "Bash(git status:*)", "Bash(git diff:*)"} {
		if !contains(got, want) {
			t.Fatalf("allow %v lacks %s", got, want)
		}
	}
	for _, bad := range []string{"Bash(git commit:*)", "Bash(git push:*)"} {
		if contains(got, bad) {
			t.Fatalf("allow must not carry %s", bad)
		}
	}
}

// ---- settings and items ----

func TestSettingsValidationKeepsTheOldOnesOnError(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	good := e.Settings()
	good.MaxAgents = 3
	got, err := e.SaveSettings(good)
	h.ok(err)
	if got.MaxAgents != 3 || h.settings.s.MaxAgents != 3 || got.ReposFolder != h.repos {
		t.Fatalf("saved = %+v", got)
	}
	for name, mut := range map[string]func(*Settings){
		"max agents":   func(s *Settings) { s.MaxAgents = 0 },
		"too many":     func(s *Settings) { s.MaxAgents = 99 },
		"negative day": func(s *Settings) { s.DailyUSD = -1 },
		"critic":       func(s *Settings) { s.Critic = "sometimes" },
		"scout":        func(s *Settings) { s.Scout = "hourly" },
	} {
		bad := e.Settings()
		mut(&bad)
		if _, err := e.SaveSettings(bad); err == nil {
			t.Fatalf("%s accepted", name)
		}
	}
	if e.Settings().MaxAgents != 3 {
		t.Fatal("a rejected save changed the settings")
	}
}

func TestAddItemsTitlesAndValidation(t *testing.T) {
	h := newHarness(t)
	e := h.start()
	ctx := context.Background()
	items, err := e.AddItems(ctx, []NewItem{
		{ProjectID: "alpha", Request: "\n\nFix the login page so it stops crashing\nMore detail here"},
		{ProjectID: "alpha", Request: strings.Repeat("long ", 60)},
	})
	h.ok(err)
	if items[0].ID != "F-1" || items[1].ID != "F-2" || items[0].Title != "Fix the login page so it stops crashing" || len(items[1].Title) > 100 {
		t.Fatalf("items = %q %q", items[0].Title, items[1].Title)
	}
	if items[0].Stage != StageQueued && items[0].Stage != StageSpeccing {
		t.Fatalf("stage = %s", items[0].Stage)
	}
	for _, bad := range []NewItem{{ProjectID: "alpha", Request: "  "}, {ProjectID: "nope", Request: "x"}} {
		if _, err := e.AddItems(ctx, []NewItem{bad}); err == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
}

func TestItemsEventsAreBatched(t *testing.T) {
	h := newHarness(t)
	h.settings.s.SpecAhead, h.settings.s.MaxAgents = 10, 5
	h.start()
	h.addQuick(5)
	h.waitStage("F-5", StageSpecReview)
	time.Sleep(200 * time.Millisecond)
	n := len(h.em.named(EventItems))
	if n == 0 || n > 30 {
		t.Fatalf("item events = %d", n)
	}
}
