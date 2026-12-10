package foundry

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// ---- store ----

type memStore struct {
	mu       sync.Mutex
	seq      int
	items    map[string]Item
	projects map[string]Project
	runs     map[string]RunRecord
	counters []Counter
	history  []histEntry // every SaveItem, in order
}

type histEntry struct {
	ID    string
	Stage Stage
}

func newMemStore() *memStore {
	return &memStore{items: map[string]Item{}, projects: map[string]Project{}, runs: map[string]RunRecord{}}
}

func jclone[T any](v T) T {
	b, _ := json.Marshal(v)
	var out T
	_ = json.Unmarshal(b, &out)
	return out
}

func (m *memStore) NextItemNumber(ctx context.Context) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.seq++
	return m.seq, nil
}
func (m *memStore) SaveItem(ctx context.Context, it Item) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.items[it.ID] = jclone(it)
	m.history = append(m.history, histEntry{it.ID, it.Stage})
	return nil
}
func (m *memStore) Item(ctx context.Context, id string) (Item, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	it, ok := m.items[id]
	return jclone(it), ok, nil
}
func (m *memStore) Items(ctx context.Context, f ItemFilter) ([]Item, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []Item{}
	for _, it := range m.items {
		if f.ProjectID != "" && it.ProjectID != f.ProjectID {
			continue
		}
		if len(f.Stages) > 0 {
			ok := false
			for _, s := range f.Stages {
				ok = ok || s == it.Stage
			}
			if !ok {
				continue
			}
		}
		out = append(out, jclone(it))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Priority < out[j].Priority })
	return out, nil
}
func (m *memStore) DeleteItem(ctx context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.items, id)
	return nil
}
func (m *memStore) SaveProject(ctx context.Context, p Project) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.projects[p.ID] = jclone(p)
	return nil
}
func (m *memStore) Projects(ctx context.Context) ([]Project, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []Project{}
	for _, p := range m.projects {
		out = append(out, jclone(p))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}
func (m *memStore) SaveRun(ctx context.Context, r RunRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.runs[r.ID] = jclone(r)
	return nil
}
func (m *memStore) sortedRuns(pred func(RunRecord) bool) []RunRecord {
	out := []RunRecord{}
	for _, r := range m.runs {
		if pred(r) {
			out = append(out, jclone(r))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].StartedAt != out[j].StartedAt {
			return out[i].StartedAt < out[j].StartedAt
		}
		return out[i].ID < out[j].ID
	})
	return out
}
func (m *memStore) Runs(ctx context.Context, itemID string) ([]RunRecord, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sortedRuns(func(r RunRecord) bool { return r.ItemID == itemID }), nil
}
func (m *memStore) RunsBetween(ctx context.Context, from, to int64) ([]RunRecord, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sortedRuns(func(r RunRecord) bool { return r.StartedAt >= from && (to <= 0 || r.StartedAt < to) }), nil
}
func (m *memStore) OpenRuns(ctx context.Context) ([]RunRecord, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sortedRuns(func(r RunRecord) bool { return r.Status == RunRunning }), nil
}
func (m *memStore) AddCounter(ctx context.Context, itemID, name string, n int64, at int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.counters = append(m.counters, Counter{itemID, name, n, at})
	return nil
}
func (m *memStore) Counters(ctx context.Context, from, to int64) ([]Counter, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []Counter{}
	for _, c := range m.counters {
		if c.At >= from && (to <= 0 || c.At < to) {
			out = append(out, c)
		}
	}
	return out, nil
}
func (m *memStore) counterSum(item, name string) int64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	var n int64
	for _, c := range m.counters {
		if (item == "" || c.ItemID == item) && c.Name == name {
			n += c.N
		}
	}
	return n
}
func (m *memStore) item(id string) Item {
	m.mu.Lock()
	defer m.mu.Unlock()
	return jclone(m.items[id])
}
func (m *memStore) stages(id string) []Stage {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Stage
	for _, h := range m.history {
		if h.ID == id && (len(out) == 0 || out[len(out)-1] != h.Stage) {
			out = append(out, h.Stage)
		}
	}
	return out
}

type memSettings struct {
	mu sync.Mutex
	s  Settings
}

func (m *memSettings) Load() (Settings, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return jclone(m.s), nil
}
func (m *memSettings) Save(s Settings) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.s = jclone(s)
	return nil
}

// ---- agent runner ----

// script is what one fake run does.
type script struct {
	events   []agent.Event
	res      agent.Result
	err      error
	block    chan struct{} // the run waits here until closed (or cancelled)
	startErr error
	term     []byte
}

type fakeRunner struct {
	mu       sync.Mutex
	handlers map[RunKind]func(agent.Spec) script
	specs    []agent.Spec
	live     int
	maxLive  int
	liveBy   map[RunKind]int
	maxBy    map[RunKind]int
	liveProj map[string]int // by dir
	maxProj  map[string]int
	args     []agent.Spec
	onTouch  func(paths []string) // called with a finished build's touched files
}

func newFakeRunner() *fakeRunner {
	return &fakeRunner{handlers: map[RunKind]func(agent.Spec) script{}, liveBy: map[RunKind]int{}, maxBy: map[RunKind]int{},
		liveProj: map[string]int{}, maxProj: map[string]int{}}
}

func (f *fakeRunner) on(k RunKind, h func(agent.Spec) script) {
	f.mu.Lock()
	f.handlers[k] = h
	f.mu.Unlock()
}

func jraw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func defaultScript(s agent.Spec) script {
	res := agent.Result{USD: 0.10, InTokens: 100, OutTokens: 50, CacheRead: 400, CacheWrite: 50, Turns: 3, WallMs: 1000, Model: "claude-test-1"}
	switch s.Kind {
	case agent.KindTriage:
		res.Output = jraw(TriageResult{Size: SizeM})
	case agent.KindSpec, agent.KindQuickSpec:
		res.Output = jraw(SpecResult{Title: "Spec for " + s.ItemID, Summary: "Does the thing.", Markdown: "# Goal\nDo it.",
			Acceptance: []Criterion{{Text: "works", Automated: true}}, ManualTests: []ManualTest{{Title: "Try it", Steps: []string{"open"}, Expected: "ok"}},
			Files: []string{"src/" + strings.ToLower(strings.ReplaceAll(s.ItemID, "-", "")) + ".txt"}, Size: SizeM})
	case agent.KindBuild, agent.KindFix, agent.KindRework, agent.KindEscalate:
		res.Output = jraw(BuildResult{Summary: "Built it.", Touched: []string{"src/" + strings.ToLower(strings.ReplaceAll(s.ItemID, "-", "")) + ".txt"}, Tests: []string{"TestX"}})
	case agent.KindVerify:
		res.Output = jraw(VerifyResult{Tickets: []Ticket{{ID: "T1", Test: "TestX", Cause: "boom", Fix: "fix", Owner: "mine"}}})
	case agent.KindCritic:
		res.Output = jraw(CriticResult{OK: true, Findings: []Finding{}})
	case agent.KindRetro:
		res.Output = jraw(RetroResult{})
	case agent.KindScout:
		res.Output = jraw(ScoutResult{})
	}
	return script{res: res}
}

func (f *fakeRunner) Start(ctx context.Context, s agent.Spec) (agent.Run, error) {
	f.mu.Lock()
	f.specs = append(f.specs, s)
	h := f.handlers[s.Kind]
	f.mu.Unlock()
	var sc script
	if h != nil {
		sc = h(s)
	} else {
		sc = defaultScript(s)
	}
	if sc.startErr != nil {
		return nil, sc.startErr
	}
	f.mu.Lock()
	f.live++
	f.liveBy[s.Kind]++
	f.liveProj[s.Dir]++
	f.maxLive = max(f.maxLive, f.live)
	f.maxBy[s.Kind] = max(f.maxBy[s.Kind], f.liveBy[s.Kind])
	f.maxProj[s.Dir] = max(f.maxProj[s.Dir], f.liveProj[s.Dir])
	f.mu.Unlock()
	r := &fakeRun{f: f, s: s, sc: sc, events: make(chan agent.Event, 256), term: make(chan []byte, 16),
		cancelled: make(chan struct{}), done: make(chan struct{})}
	go r.play()
	return r, nil
}

func (f *fakeRunner) InteractiveArgs(s agent.Spec) ([]string, []string, error) {
	f.mu.Lock()
	f.args = append(f.args, s)
	f.mu.Unlock()
	return []string{"claude", "--resume", s.Resume}, []string{"X=1"}, nil
}

func (f *fakeRunner) started(k RunKind) []agent.Spec {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []agent.Spec
	for _, s := range f.specs {
		if k == "" || s.Kind == k {
			out = append(out, s)
		}
	}
	return out
}

func (f *fakeRunner) kinds() []RunKind {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]RunKind, len(f.specs))
	for i, s := range f.specs {
		out[i] = s.Kind
	}
	return out
}

type fakeRun struct {
	f         *fakeRunner
	s         agent.Spec
	sc        script
	events    chan agent.Event
	term      chan []byte
	cancelled chan struct{}
	once      sync.Once
	done      chan struct{}
	res       agent.Result
	err       error
}

func (r *fakeRun) play() {
	defer close(r.done)
	defer func() {
		r.f.mu.Lock()
		r.f.live--
		r.f.liveBy[r.s.Kind]--
		r.f.liveProj[r.s.Dir]--
		r.f.mu.Unlock()
	}()
	session := r.s.Resume
	if session == "" {
		session = r.s.Session
	}
	if r.sc.res.Session == "" {
		r.sc.res.Session = session
	}
	if r.s.Fork {
		session = "fork-" + session
		r.sc.res.Session = session
	}
	src := "none"
	if r.s.APIKey != "" {
		src = "ANTHROPIC_API_KEY"
	}
	r.events <- agent.Event{Type: agent.EvInit, Session: session, Model: "claude-" + string(r.s.Kind) + "-1", APIKeySource: src}
	if len(r.sc.term) > 0 {
		r.term <- r.sc.term
	}
	for _, ev := range r.sc.events {
		r.events <- ev
	}
	res := r.sc.res
	if r.sc.block != nil {
		select {
		case <-r.sc.block:
		case <-r.cancelled:
			res = agent.Result{Session: session, IsError: true, Subtype: "error_during_execution", Terminal: "aborted_streaming", ExitCode: 1}
			if r.sc.res.LimitHit {
				res.LimitHit, res.ResetsAt = true, r.sc.res.ResetsAt
			}
		}
	}
	select {
	case <-r.cancelled:
		if r.sc.block == nil && !res.IsError {
			res = agent.Result{Session: session, IsError: true, Subtype: "error_during_execution", Terminal: "aborted_streaming", ExitCode: 1}
		}
	default:
	}
	r.res, r.err = res, r.sc.err
	if r.f.onTouch != nil && !res.IsError {
		var br BuildResult
		if json.Unmarshal(res.Output, &br) == nil && len(br.Touched) > 0 {
			r.f.onTouch(br.Touched)
		}
	}
	r.events <- agent.Event{Type: agent.EvResult, Result: &res}
	close(r.events)
	close(r.term)
}

func (r *fakeRun) Events() <-chan agent.Event { return r.events }
func (r *fakeRun) Terminal() <-chan []byte    { return r.term }
func (r *fakeRun) Cancel()                    { r.once.Do(func() { close(r.cancelled) }) }
func (r *fakeRun) Wait() (agent.Result, error) {
	<-r.done
	return r.res, r.err
}

// ---- git ----

type fakeGit struct {
	mu        sync.Mutex
	head      string
	branch    string
	busy      string
	status    []string
	commits   []gitCommit
	commitErr error
	reverts   [][]string
	revertErr error
	restores  [][]string
	inits     []string
	n         int
}

type gitCommit struct {
	Dir     string
	Paths   []string
	Message []string
	SHA     string
}

func newFakeGit() *fakeGit { return &fakeGit{head: "h0", branch: "main"} }

func (g *fakeGit) Head(ctx context.Context, dir string) (string, string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.head, g.branch, nil
}
func (g *fakeGit) Busy(ctx context.Context, dir string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.busy, nil
}
func (g *fakeGit) Status(ctx context.Context, dir string) ([]string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]string(nil), g.status...), nil
}
func (g *fakeGit) Commit(ctx context.Context, dir string, paths []string, message []string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.commitErr != nil {
		return "", g.commitErr
	}
	g.n++
	sha := fmt.Sprintf("sha%03d", g.n)
	g.commits = append(g.commits, gitCommit{dir, append([]string(nil), paths...), append([]string(nil), message...), sha})
	g.head = sha
	// committed files are clean afterwards
	var rest []string
	for _, s := range g.status {
		keep := true
		for _, p := range paths {
			if p == s {
				keep = false
			}
		}
		if keep {
			rest = append(rest, s)
		}
	}
	g.status = rest
	return sha, nil
}
func (g *fakeGit) Revert(ctx context.Context, dir string, shas []string, message string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.revertErr != nil {
		return "", g.revertErr
	}
	g.reverts = append(g.reverts, append([]string(nil), shas...))
	return "revsha", nil
}
func (g *fakeGit) Restore(ctx context.Context, dir string, paths []string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.restores = append(g.restores, append([]string(nil), paths...))
	return nil
}
func (g *fakeGit) Diff(ctx context.Context, dir string, shas []string, paths []string) ([]FileDiff, error) {
	out := []FileDiff{}
	for _, p := range paths {
		out = append(out, FileDiff{Path: p, Status: "modified", Patch: "+x"})
	}
	for _, s := range shas {
		out = append(out, FileDiff{Path: "from-" + s, Status: "modified", Patch: "+y", Committed: true})
	}
	return out, nil
}
func (g *fakeGit) Commits(ctx context.Context, dir string, shas []string) ([]CommitInfo, error) {
	out := []CommitInfo{}
	for _, s := range shas {
		out = append(out, CommitInfo{SHA: s, Subject: "c " + s})
	}
	return out, nil
}
func (g *fakeGit) Init(ctx context.Context, dir string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.inits = append(g.inits, dir)
	return nil
}
func (g *fakeGit) addStatus(paths []string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, p := range paths {
		found := false
		for _, s := range g.status {
			found = found || s == p
		}
		if !found {
			g.status = append(g.status, p)
		}
	}
}

func (g *fakeGit) setStatus(p ...string) {
	g.mu.Lock()
	g.status = append([]string(nil), p...)
	g.mu.Unlock()
}
func (g *fakeGit) commitList() []gitCommit {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]gitCommit(nil), g.commits...)
}

// ---- claims ----

type fakeClaims struct {
	mu      sync.Mutex
	held    map[string]map[string]string // project → path → item
	quiet   map[string]string
	quietLg []string
	denials map[string][]Denial
	rel     []string
}

func newFakeClaims() *fakeClaims {
	return &fakeClaims{held: map[string]map[string]string{}, quiet: map[string]string{}, denials: map[string][]Denial{}}
}

func (c *fakeClaims) Claim(project, item string, paths []string) (map[string]string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.held[project] == nil {
		c.held[project] = map[string]string{}
	}
	busy := map[string]string{}
	for _, p := range paths {
		if h := c.held[project][p]; h != "" && h != item {
			busy[p] = h
			continue
		}
		c.held[project][p] = item
	}
	return busy, nil
}
func (c *fakeClaims) ReleaseItem(project, item string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.rel = append(c.rel, project+"/"+item)
	for p, h := range c.held[project] {
		if h == item {
			delete(c.held[project], p)
		}
	}
	return nil
}
func (c *fakeClaims) Holders(project string) (map[string]string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := map[string]string{}
	for p, h := range c.held[project] {
		out[p] = h
	}
	return out, nil
}
func (c *fakeClaims) SetQuiet(project, owner string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.quiet[project] = owner
	c.quietLg = append(c.quietLg, "set:"+owner)
	return nil
}
func (c *fakeClaims) ClearQuiet(project string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.quiet, project)
	c.quietLg = append(c.quietLg, "clear")
	return nil
}
func (c *fakeClaims) Denials(project string) ([]Denial, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	d := c.denials[project]
	c.denials[project] = nil
	return d, nil
}
func (c *fakeClaims) hold(project, item string, paths ...string) {
	_, _ = c.Claim(project, item, paths)
}
func (c *fakeClaims) deny(project string, d Denial) {
	c.mu.Lock()
	c.denials[project] = append(c.denials[project], d)
	c.mu.Unlock()
}
func (c *fakeClaims) holder(project, path string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.held[project][path]
}
func (c *fakeClaims) quietOwner(project string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.quiet[project]
}

// ---- scanner, briefer, prompts, commands, secrets ----

type fakeScanner struct {
	mu    sync.Mutex
	dirs  []string
	scans map[string]Scan
	err   map[string]error
	calls int
}

func (s *fakeScanner) List(ctx context.Context, root string) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.dirs...), nil
}
func (s *fakeScanner) Scan(ctx context.Context, path string) (Scan, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls++
	if err := s.err[path]; err != nil {
		return Scan{}, err
	}
	sc, ok := s.scans[path]
	if !ok {
		sc = Scan{IsGit: true, Branch: "main", Head: "h0"}
	}
	return sc, nil
}

type fakeBriefer struct {
	mu    sync.Mutex
	calls []BriefInput
}

func (b *fakeBriefer) Brief(ctx context.Context, in BriefInput) (string, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.calls = append(b.calls, in)
	ids := []string{}
	for _, l := range in.Lessons {
		ids = append(ids, l.Text)
	}
	return "BRIEF " + in.Project.ID + " " + strings.Join(ids, "|"), nil
}

type fakePrompts struct {
	mu     sync.Mutex
	inputs []PromptInput
}

func (p *fakePrompts) Build(in PromptInput) (Prompt, error) {
	p.mu.Lock()
	p.inputs = append(p.inputs, in)
	p.mu.Unlock()
	return Prompt{System: "sys-" + string(in.Kind) + " " + in.Brief, User: "user-" + string(in.Kind) + "-" + in.Item.ID}, nil
}
func (p *fakePrompts) of(k RunKind) []PromptInput {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []PromptInput
	for _, in := range p.inputs {
		if in.Kind == k {
			out = append(out, in)
		}
	}
	return out
}

type cmdCall struct {
	Dir  string
	Argv []string
}

type fakeCommands struct {
	mu    sync.Mutex
	calls []cmdCall
	// handler decides each call: exit code, output lines, and an optional block.
	handler func(call cmdCall, n int) (exit int, lines []string, block chan struct{})
	live    map[string]int
	maxLive map[string]int
}

func newFakeCommands() *fakeCommands {
	return &fakeCommands{live: map[string]int{}, maxLive: map[string]int{}}
}

func (c *fakeCommands) Run(ctx context.Context, dir string, argv []string, env []string, onLine func(string)) (int, error) {
	c.mu.Lock()
	call := cmdCall{dir, append([]string(nil), argv...)}
	c.calls = append(c.calls, call)
	n := len(c.calls)
	c.live[dir]++
	c.maxLive[dir] = max(c.maxLive[dir], c.live[dir])
	h := c.handler
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.live[dir]--
		c.mu.Unlock()
	}()
	exit, lines, block := 0, []string(nil), chan struct{}(nil)
	if h != nil {
		exit, lines, block = h(call, n)
	}
	for _, l := range lines {
		onLine(l)
	}
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return -1, ctx.Err()
		}
	}
	return exit, nil
}
func (c *fakeCommands) callsFor(name string) []cmdCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []cmdCall
	for _, cl := range c.calls {
		if len(cl.Argv) > 0 && cl.Argv[0] == name {
			out = append(out, cl)
		}
	}
	return out
}

type memSecrets struct {
	mu  sync.Mutex
	key string
}

func (s *memSecrets) APIKey() (string, error)  { s.mu.Lock(); defer s.mu.Unlock(); return s.key, nil }
func (s *memSecrets) SetAPIKey(k string) error { s.mu.Lock(); s.key = k; s.mu.Unlock(); return nil }
func (s *memSecrets) Clear() error             { s.mu.Lock(); s.key = ""; s.mu.Unlock(); return nil }

// ---- clock, emitter ----

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type recEmitter struct {
	mu     sync.Mutex
	events []recEvent
}
type recEvent struct {
	Name string
	Data any
}

func (r *recEmitter) Emit(name string, data any) {
	r.mu.Lock()
	r.events = append(r.events, recEvent{name, data})
	r.mu.Unlock()
}
func (r *recEmitter) named(name string) []any {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []any
	for _, e := range r.events {
		if e.Name == name {
			out = append(out, e.Data)
		}
	}
	return out
}

var _ core.Emitter = (*recEmitter)(nil)

// ---- harness ----

type harness struct {
	t        *testing.T
	e        *Engine
	store    *memStore
	settings *memSettings
	run      *fakeRunner
	git      *fakeGit
	claims   *fakeClaims
	scanner  *fakeScanner
	briefer  *fakeBriefer
	prompts  *fakePrompts
	cmds     *fakeCommands
	secrets  *memSecrets
	clock    *fakeClock
	em       *recEmitter
	paths    Paths
	repos    string
	repo     string // project "alpha"
	proj     Project
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	root := t.TempDir()
	h := &harness{t: t, store: newMemStore(), run: newFakeRunner(), git: newFakeGit(), claims: newFakeClaims(),
		scanner: &fakeScanner{scans: map[string]Scan{}, err: map[string]error{}}, briefer: &fakeBriefer{}, prompts: &fakePrompts{},
		cmds: newFakeCommands(), secrets: &memSecrets{}, clock: &fakeClock{t: time.Date(2026, 12, 10, 9, 0, 0, 0, time.Local)},
		em: &recEmitter{}, paths: Paths{Root: filepath.Join(root, "foundry")}, repos: filepath.Join(root, "repos")}
	h.repo = filepath.Join(h.repos, "alpha")
	if err := os.MkdirAll(h.repo, 0o755); err != nil {
		t.Fatal(err)
	}
	s := DefaultSettings()
	s.ReposFolder = h.repos
	s.Critic = "large"
	h.settings = &memSettings{s: s}
	h.proj = Project{ID: "alpha", Name: "alpha", Path: h.repo, Mode: ModeBypass, Parallel: 2, SpecInRepo: false,
		TestCmd: []string{"mytest", "./..."}, BuildCmd: []string{}, LintCmd: []string{}, DevCmd: []string{}, DeployCmd: []string{"mydeploy"}, AllowBash: []string{"Bash(mytest:*)"},
		Scan: Scan{IsGit: true, Branch: "main", Head: "h0"}}
	h.proj.Armed, h.proj.Approval = true, ApprovalHash(h.proj)
	_ = h.store.SaveProject(context.Background(), h.proj)
	return h
}

func (h *harness) engine() *Engine {
	if h.e != nil {
		return h.e
	}
	h.run.onTouch = h.git.addStatus
	h.e = New(Options{Store: h.store, Runner: h.run, Scanner: h.scanner, Briefer: h.briefer, Git: h.git, Claims: h.claims,
		Prompts: h.prompts, Commands: h.cmds, Secrets: h.secrets, Emitter: h.em, Settings: h.settings, Paths: h.paths,
		HookCommand: []string{"/abs/toolbox", HookArg}, TmpDir: filepath.Join(h.paths.Root, "tmp"), Now: h.clock.Now,
		ClaudePath: func() string { return "/abs/claude" }, GitOK: func() bool { return true }})
	return h.e
}

// start starts the engine and waits until it is ready to schedule.
func (h *harness) start() *Engine {
	h.t.Helper()
	e := h.engine()
	if err := e.Start(context.Background()); err != nil {
		h.t.Fatal(err)
	}
	h.t.Cleanup(e.Stop)
	h.waitFor("engine ready", func() bool { return e.Status().Ready })
	return e
}

func (h *harness) waitFor(what string, cond func() bool) {
	h.t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	h.t.Fatalf("timed out waiting for %s", what)
}

func (h *harness) stage(id string) Stage { return h.store.item(id).Stage }

func (h *harness) waitStage(id string, s Stage) {
	h.t.Helper()
	h.waitFor(fmt.Sprintf("%s to reach %s (now %s)", id, s, h.stage(id)), func() bool { return h.stage(id) == s })
}

func (h *harness) add(text string) Item {
	h.t.Helper()
	items, err := h.e.AddItems(context.Background(), []NewItem{{ProjectID: "alpha", Request: text}})
	if err != nil {
		h.t.Fatal(err)
	}
	return items[0]
}

// reviewReady adds an item and waits for its spec.
func (h *harness) reviewReady(text string) Item {
	it := h.add(text)
	h.waitStage(it.ID, StageSpecReview)
	return h.store.item(it.ID)
}

func (h *harness) ok(err error) {
	h.t.Helper()
	if err != nil {
		h.t.Fatal(err)
	}
}

// quietTriage makes triage free: items go straight to their spec.
func (h *harness) approve(id string) {
	h.t.Helper()
	h.ok(h.e.ApproveSpec(context.Background(), id, 0))
}
