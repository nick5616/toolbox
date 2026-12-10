package foundry

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// stallTurns is how many assistant turns without a tool call count as stalled
// (SPEC §5.9).
const stallTurns = 20

var maxTurnsByKind = map[RunKind]int{
	agent.KindSpec: 60, agent.KindQuickSpec: 30, agent.KindBuild: 200, agent.KindFix: 80, agent.KindRework: 80,
	agent.KindEscalate: 80, agent.KindVerify: 30, agent.KindCritic: 30, agent.KindRetro: 20, agent.KindScout: 60,
	agent.KindTriage: 8,
}

// startReq is everything a run's goroutine needs, captured in the loop.
type startReq struct {
	kind      RunKind
	proj      Project
	dir       string // overrides proj.Path (scout)
	item      Item   // a copy
	resume    string
	fork      bool
	prompt    string // overrides the built first message (continuations)
	in        PromptInput
	preflight bool // build side: git checks, dirty files, claims
	anyway    bool
	spec      agent.Spec // static fields, filled in the loop
	branch    string     // set by the preflight
	detached  bool       // a retro: doesn't occupy the item
}

// startAbort ends a start before the process ran.
type startAbort struct {
	wait    string        // wait and try again
	after   time.Duration // how long to wait
	problem *core.AppError
	err     error
}

func cloneItem(it Item) Item {
	b, _ := json.Marshal(it)
	var out Item
	_ = json.Unmarshal(b, &out)
	return out
}

func (e *Engine) newActiveRun(st *itemState, kind RunKind, isAgent bool, projectID, itemID string) *activeRun {
	id := "r" + e.idGen()
	ctx, stop := context.WithCancel(e.ctx)
	ar := &activeRun{id: id, kind: kind, agent: isAgent, itemID: itemID, proj: projectID, st: st, ctx: ctx, stop: stop,
		done: make(chan struct{}), touched: map[string]struct{}{}}
	ar.term = e.newTerm(id)
	ar.rec = RunRecord{ID: id, ItemID: itemID, ProjectID: projectID, Kind: kind, Status: RunRunning,
		Transcript: e.o.Paths.TranscriptFile(id), StartedAt: e.nowMs(), Playbook: PlaybookHash(e.playbookFiles())}
	return ar
}

// modelFor resolves a run kind's setting: the project's override, then the
// global default.
func modelFor(set Settings, p Project, kind RunKind) (model, effort string, capUSD float64) {
	k := string(kind)
	model, effort, capUSD = set.Defaults.Models[k], set.Defaults.Efforts[k], set.Defaults.Caps[k]
	if v := p.Models.Models[k]; v != "" {
		model = v
	}
	if v := p.Models.Efforts[k]; v != "" {
		effort = v
	}
	if v, ok := p.Models.Caps[k]; ok && v > 0 {
		capUSD = v
	}
	return
}

func fallbackModel(model string) string {
	switch strings.ToLower(model) {
	case "opus":
		return "sonnet"
	case "sonnet":
		return "haiku"
	}
	return ""
}

// agentSpecBase fills the parts of agent.Spec that don't need I/O.
func (e *Engine) agentSpecBase(runID string, req *startReq, key string) agent.Spec {
	set := e.set()
	kind := req.kind
	model, effort, capUSD := modelFor(set, req.proj, kind)
	if kind == agent.KindBuild && effort == set.Defaults.Efforts[string(kind)] && req.item.Spec != nil &&
		(req.item.Spec.Size == SizeL || req.item.Spec.Size == SizeXL) && req.proj.Models.Efforts[string(kind)] == "" {
		effort = "high"
	}
	s := agent.Spec{
		Kind: kind, ItemID: req.item.ID, RunID: runID, Dir: req.dir, Model: model, Effort: effort,
		Resume: req.resume, Fork: req.fork, Allow: append([]string(nil), req.proj.AllowBash...),
		Deny:         append([]string(nil), AlwaysDenied...),
		MaxBudgetUSD: capUSD, MaxTurns: maxTurnsByKind[kind], APIKey: key,
		Transcript: e.o.Paths.TranscriptFile(runID),
	}
	if s.Dir == "" {
		s.Dir = req.proj.Path
	}
	if req.resume == "" {
		s.Session = newUUID()
	}
	if buildSideKind(kind) || kind == agent.KindVerify {
		if fb := fallbackModel(model); fb != "" {
			s.Fallback = fb
		}
	}
	switch {
	case kind == agent.KindScout:
		s.Mode, s.Tools = "default", append(append([]string(nil), ReadOnlyTools...), "WebSearch", "WebFetch")
	case kind.ReadOnly() && kind != agent.KindVerify:
		s.Mode, s.Tools = "default", append([]string(nil), ReadOnlyTools...)
	case kind == agent.KindVerify:
		s.Mode = req.proj.Mode
		s.Tools = []string{"Read", "Grep", "Glob", "Bash"}
		s.Deny = append(s.Deny, EditTools...)
	default:
		s.Mode = req.proj.Mode
	}
	if s.Mode == "" {
		s.Mode = ModeBypass
	}
	if req.item.ID != "" && len(e.o.HookCommand) > 0 {
		s.HookCommand = append([]string(nil), e.o.HookCommand...)
		s.HookTimeout = 660
		s.HookEnv = []string{EnvItem + "=" + req.item.ID, EnvProject + "=" + req.proj.ID,
			EnvProjectDir + "=" + s.Dir, EnvClaims + "=" + e.o.Paths.ClaimsDir()}
	}
	if e.o.TmpDir != "" {
		s.Env = []string{"TMP=" + e.o.TmpDir, "TEMP=" + e.o.TmpDir, "TMPDIR=" + e.o.TmpDir}
	}
	return s
}

// startAgentRun registers an agent run and starts its goroutine. st is nil
// for runs without an item (scout). It returns nil when it can't start
// (billing needs a key that isn't there).
func (e *Engine) startAgentRun(st *itemState, req startReq) *activeRun {
	key := ""
	if e.currentBilling() == BillingAPI {
		if key = e.apiKey(); key == "" {
			return nil
		}
	}
	itemID, projID := "", req.proj.ID
	if st != nil {
		itemID = st.it.ID
		req.item = cloneItem(*st.it)
	}
	ar := e.newActiveRun(st, req.kind, true, projID, itemID)
	ar.usedAPI = key != ""
	req.spec = e.agentSpecBase(ar.id, &req, key)
	if req.dir == "" {
		req.dir = req.spec.Dir
	}
	ar.rec.Model, ar.rec.Effort, ar.rec.Mode = req.spec.Model, req.spec.Effort, req.spec.Mode
	ar.rec.Billing = BillingPlan
	if key != "" {
		ar.rec.Billing = BillingAPI
	}
	ar.rec.Session = req.resume
	if req.resume == "" {
		ar.rec.Session = req.spec.Session
	}
	ar.detached = req.detached
	e.runs[ar.id] = ar
	if st != nil && !req.detached {
		st.cur = ar
		st.waitSched, st.waitPre = "", ""
		st.released, st.idleSince = false, time.Time{}
	}
	e.wg.Add(1)
	go e.runMain(ar, &req)
	return ar
}

func (e *Engine) runMain(ar *activeRun, req *startReq) {
	defer e.wg.Done()
	defer close(ar.done)
	res, err, ab := e.runBody(ar, req)
	e.post(func() { e.onRunEnd(ar, res, err, ab) })
}

func (e *Engine) runBody(ar *activeRun, req *startReq) (agent.Result, error, *startAbort) {
	ctx := ar.ctx
	head := ""
	if req.preflight {
		if ab := e.preflight(ctx, ar, req, &head); ab != nil {
			return agent.Result{}, nil, ab
		}
	} else if req.item.ID != "" && e.o.Git != nil {
		head, _, _ = e.o.Git.Head(ctx, req.proj.Path)
	}
	if ctx.Err() != nil {
		return agent.Result{}, ctx.Err(), nil
	}
	pin := req.in
	pin.Kind, pin.Item, pin.Project = req.kind, req.item, req.proj
	pin.Playbook = e.playbookFiles()
	if req.kind != agent.KindScout {
		pin.Brief = e.briefFor(ctx, req.proj, head)
	}
	pin.Resumed = req.resume != ""
	if req.kind == agent.KindCritic {
		pin.Diff = e.diffText(ctx, req.proj.Path, req.item.Commits)
	}
	if pin.Active == nil {
		pin.Active = []ActiveItem{}
	}
	p, err := e.o.Prompts.Build(pin)
	if err != nil {
		return agent.Result{}, fmt.Errorf("building the %s prompt: %w", req.kind, err), nil
	}
	spec := req.spec
	spec.SystemAppend = p.System
	spec.Prompt = p.User
	if req.prompt != "" {
		spec.Prompt = req.prompt
	}
	spec.Schema = p.Schema
	if len(spec.Schema) == 0 {
		spec.Schema = Schema(req.kind)
	}
	// From here the run exists for the person: record it.
	e.post(func() { e.recordStart(ar, req.branch) })
	r, err := e.o.Runner.Start(ctx, spec)
	if err != nil {
		return agent.Result{}, err, nil
	}
	ar.mu.Lock()
	ar.run = r
	cancelled := ar.reason != ""
	ar.mu.Unlock()
	if cancelled {
		r.Cancel()
	}
	termDone := make(chan struct{})
	go func() {
		defer close(termDone)
		for b := range r.Terminal() {
			ar.term.Write(b)
		}
	}()
	for ev := range r.Events() {
		e.handleEvent(ar, req, ev)
	}
	res, werr := r.Wait()
	select {
	case <-termDone:
	case <-time.After(2 * time.Second):
	}
	return res, werr, nil
}

// recordStart persists the new run (so a quit leaves it open for recovery).
func (e *Engine) recordStart(ar *activeRun, branch string) {
	ar.mu.Lock()
	ar.rec.Status = RunRunning
	rec := ar.rec
	ar.started = true
	ar.mu.Unlock()
	if err := e.o.Store.SaveRun(context.Background(), rec); err != nil {
		e.logf("foundry: save run: %v", err)
	}
	e.o.Emitter.Emit(EventRun, rec)
	if st := ar.st; st != nil && branch != "" && st.it.Branch == "" && buildSideKind(ar.kind) {
		st.it.Branch = branch
		e.save(st)
	}
}

// briefFor returns the project's brief, cached by HEAD and lessons.
func (e *Engine) briefFor(ctx context.Context, p Project, head string) string {
	if e.o.Briefer == nil || p.ID == "" {
		return ""
	}
	lessons := e.acceptedLessons(p.ID)
	key := head
	if h := lessonsHash(lessons); h != "" {
		key += "." + h
	}
	var path string
	if head != "" {
		path = e.o.Paths.BriefFile(p.ID, key)
		if b, err := os.ReadFile(path); err == nil {
			return string(b)
		}
	}
	b, err := e.o.Briefer.Brief(ctx, BriefInput{Project: p, Lessons: lessons})
	if err != nil {
		e.logf("foundry: brief for %s: %v", p.ID, err)
		return ""
	}
	if path != "" {
		_ = writeFileAtomic(path, []byte(b))
	}
	return b
}

func pathMatches(spec, path string) bool {
	spec = strings.TrimPrefix(filepathSlash(spec), "./")
	if spec == "" {
		return false
	}
	if spec == path {
		return true
	}
	dir := strings.TrimSuffix(spec, "/")
	return strings.HasPrefix(path, dir+"/")
}

func filepathSlash(p string) string { return strings.ReplaceAll(p, "\\", "/") }

// preflight is the build side's pre-start check (SPEC §7.1, §15): repo busy,
// branch unchanged, your own uncommitted files, then the claims.
func (e *Engine) preflight(ctx context.Context, ar *activeRun, req *startReq, head *string) *startAbort {
	g, dir := e.o.Git, req.proj.Path
	busy, err := g.Busy(ctx, dir)
	if err != nil {
		return &startAbort{wait: "Git isn't answering", after: 15 * time.Second}
	}
	if busy != "" {
		return &startAbort{wait: fmt.Sprintf("The repo is in the middle of a %s. Waiting until it's finished.", busy), after: 15 * time.Second}
	}
	sha, branch, err := g.Head(ctx, dir)
	if err != nil {
		return &startAbort{problem: core.Errorf(core.CodeToolFailed, "Foundry couldn't read the repo's branch").
			WithHint("Check the folder is still a git repo, then Retry").WithCause(err)}
	}
	*head, req.branch = sha, branch
	if req.item.Branch != "" && req.item.Branch != branch {
		return &startAbort{problem: core.Errorf(core.CodeConflict, "You switched %s to %s", req.item.Branch, branch).
			WithHint(fmt.Sprintf("Commit %s there, or switch back to %s, then Retry", req.item.ID, req.item.Branch))}
	}
	if sp := req.item.Spec; sp != nil && len(sp.Files) > 0 {
		status, err := g.Status(ctx, dir)
		if err == nil {
			var dirty []string
			for _, f := range status {
				for _, sf := range sp.Files {
					if pathMatches(sf, f) {
						dirty = append(dirty, f)
						break
					}
				}
			}
			sort.Strings(dirty)
			req.in.Dirty = dirty
			if len(dirty) > 0 && !req.anyway && req.kind == agent.KindBuild {
				return &startAbort{wait: fmt.Sprintf("You have uncommitted changes in %s. Resume to build anyway.", strings.Join(firstN(dirty, 3), ", ")),
					after: 10 * time.Second}
			}
		}
	}
	if e.o.Claims != nil && req.item.ID != "" {
		want := claimTargets(req.item)
		if len(want) > 0 {
			busyFiles, err := e.o.Claims.Claim(req.proj.ID, req.item.ID, want)
			if err != nil {
				e.logf("foundry: claim: %v", err)
			}
			req.in.Busy = busyFiles
		}
	}
	return nil
}

func firstN(s []string, n int) []string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// claimTargets are the files a build-side run claims up front: the spec's
// files and what the item already touched.
func claimTargets(it Item) []string {
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		p = strings.TrimSuffix(filepathSlash(p), "/")
		if p != "" && !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	if it.Spec != nil {
		for _, f := range it.Spec.Files {
			if !strings.HasSuffix(f, "/") {
				add(f)
			}
		}
	}
	for _, f := range it.Touched {
		add(f)
	}
	sort.Strings(out)
	return out
}

// ---- stream events ----

var editToolNames = map[string]bool{"Edit": true, "Write": true, "MultiEdit": true, "NotebookEdit": true}

func relToDir(dir, p string) (string, bool) {
	if p == "" {
		return "", false
	}
	if !filepath.IsAbs(p) {
		clean := filepath.ToSlash(filepath.Clean(p))
		return clean, !strings.HasPrefix(clean, "../") && clean != ".."
	}
	rel, err := filepath.Rel(dir, p)
	if err != nil {
		return "", false
	}
	rel = filepath.ToSlash(rel)
	if rel == ".." || strings.HasPrefix(rel, "../") {
		return "", false
	}
	return rel, true
}

func activityFor(ev agent.Event, rel string) string {
	switch ev.Tool {
	case "Edit", "Write", "MultiEdit", "NotebookEdit":
		if rel != "" {
			return "editing " + rel
		}
		return "editing"
	case "Read":
		if rel != "" {
			return "reading " + rel
		}
		return "reading"
	case "Bash":
		c := strings.Join(strings.Fields(ev.Command), " ")
		if len([]rune(c)) > 60 {
			c = string([]rune(c)[:60]) + "…"
		}
		if c == "" {
			return "running a command"
		}
		return "running " + c
	case "Grep", "Glob":
		return "searching"
	}
	if ev.Tool != "" {
		return "using " + ev.Tool
	}
	return ""
}

func (e *Engine) handleEvent(ar *activeRun, req *startReq, ev agent.Event) {
	changed := false
	ar.mu.Lock()
	switch ev.Type {
	case agent.EvInit:
		if ev.Session != "" {
			ar.rec.Session, ar.initSession = ev.Session, ev.Session
		}
		if ev.Model != "" {
			ar.rec.Model, ar.initModel = ev.Model, ev.Model
		}
		if ev.APIKeySource != "" {
			ar.apiKeySource = ev.APIKeySource
			if ev.APIKeySource == "none" {
				ar.rec.Billing = BillingPlan
			} else {
				ar.rec.Billing = BillingAPI
			}
		}
		changed = true
	case agent.EvText:
		ar.textTurns++
		if ar.textTurns >= stallTurns && !ar.stalled {
			ar.stalled = true
			if ar.reason == "" {
				ar.reason = "stalled"
			}
			r := ar.run
			ar.mu.Unlock()
			if r != nil {
				r.Cancel()
			}
			return
		}
	case agent.EvToolUse:
		ar.textTurns = 0
		rel, ok := relToDir(req.dir, ev.FilePath)
		if editToolNames[ev.Tool] && ok {
			ar.touched[rel] = struct{}{}
		}
		if a := activityFor(ev, rel); a != "" {
			ar.rec.Activity = a
			changed = true
		}
	case agent.EvRateLimit:
		if ev.Limit.Rejected() {
			ar.limited = true
			if ev.Limit.ResetsAt > 0 {
				ar.resetsAt = ev.Limit.ResetsAt * 1000
			}
			if ar.reason == "" {
				ar.reason = "limit"
			}
			r := ar.run
			ar.mu.Unlock()
			if r != nil {
				r.Cancel()
			}
			return
		}
	case agent.EvResult:
		if ev.Result != nil && ev.Result.LimitHit {
			ar.limited = true
			if ev.Result.ResetsAt > 0 {
				ar.resetsAt = ev.Result.ResetsAt * 1000
			}
		}
	}
	var rec RunRecord
	emit := false
	if changed && time.Since(ar.lastEmit) >= 250*time.Millisecond {
		ar.lastEmit = time.Now()
		rec, emit = ar.rec, true
	}
	ar.mu.Unlock()
	if ev.Type == agent.EvInit && ar.st != nil {
		sess := ev.Session
		e.post(func() { e.noteSession(ar, sess) })
	}
	if emit {
		e.o.Emitter.Emit(EventRun, rec)
	}
}

// noteSession records a run's session on its item the moment it is known.
func (e *Engine) noteSession(ar *activeRun, sess string) {
	st := ar.st
	if st == nil || sess == "" {
		return
	}
	switch ar.kind {
	case agent.KindSpec, agent.KindQuickSpec:
		st.it.SpecSession = sess
	case agent.KindBuild, agent.KindFix, agent.KindRework, agent.KindEscalate:
		st.it.BuildSession = sess
	default:
		return
	}
	e.save(st)
}

// ---- run end ----

func (e *Engine) onRunEnd(ar *activeRun, res agent.Result, runErr error, ab *startAbort) {
	delete(e.runs, ar.id)
	st := ar.st
	if st != nil && st.cur == ar {
		st.cur = nil
	}
	if ar.kind == agent.KindScout && e.scoutRun == ar.id {
		e.scoutRun = ""
	}
	ar.stop()
	e.endTerm(ar.term)
	ar.mu.Lock()
	reason, limited, resetsAt, stalled := ar.reason, ar.limited || res.LimitHit, ar.resetsAt, ar.stalled
	started, touched := ar.started, mapKeys(ar.touched)
	rec := ar.rec
	ar.mu.Unlock()
	if res.LimitHit && res.ResetsAt > 0 {
		resetsAt = res.ResetsAt * 1000
	}

	// A start that never got going leaves no record.
	if !started {
		if ab == nil {
			ab = &startAbort{err: runErr}
		}
		if ab.err == nil && ab.wait == "" && ab.problem == nil {
			ab.err = errors.New("the run didn't start")
		}
		e.onAbort(ar, st, ab, reason)
		return
	}

	now := e.nowMs()
	rec.EndedAt = now
	if res.Session != "" {
		rec.Session = res.Session
	}
	if res.Model != "" && (rec.Model == "" || !strings.Contains(rec.Model, "-")) {
		rec.Model = res.Model
	}
	rec.Turns, rec.ExitCode = res.Turns, res.ExitCode
	rec.Activity = ""
	api := rec.Billing == BillingAPI
	if res.USD > 0 || res.InTokens > 0 || res.OutTokens > 0 {
		rec.Cost = Cost{InTokens: res.InTokens, OutTokens: res.OutTokens, CacheRead: res.CacheRead, CacheWrite: res.CacheWrite}.
			addRecord(res.USD, api)
	}
	rec.Cost.WallMs = res.WallMs
	if rec.Cost.WallMs == 0 {
		rec.Cost.WallMs = now - rec.StartedAt
	}
	rec.Cost.Runs = 1
	if len(res.Output) > 0 {
		rec.Result = string(res.Output)
	}
	switch {
	case e.stopping && reason == "stop":
		rec.Status = RunInterrupted
	case limited && reason != "stalled":
		rec.Status = RunInterrupted
	case reason != "":
		rec.Status = RunCancelled
	case runErr != nil || res.IsError:
		rec.Status = RunFailed
	default:
		rec.Status = RunOK
	}
	if runErr != nil {
		rec.Error = runErr.Error()
	} else if res.IsError {
		rec.Error = joinNonEmpty("; ", append([]string{res.Text}, res.Errors...)...)
	}
	_ = ab
	if err := e.o.Store.SaveRun(context.Background(), rec); err != nil {
		e.logf("foundry: save run: %v", err)
	}
	e.o.Emitter.Emit(EventRun, rec)
	e.addToday(rec.Cost)
	if st != nil {
		st.it.Cost = st.it.Cost.Add(rec.Cost)
		if buildSideKind(ar.kind) {
			st.it.Touched = unionStrings(st.it.Touched, touched)
		}
	}
	ar.mu.Lock()
	ar.rec = rec
	ar.mu.Unlock()

	if st == nil {
		e.finishDetached(ar, rec, res, runErr, reason)
		return
	}
	if ar.detached {
		// A retro: it never moves the item, it only proposes lessons.
		e.save(st)
		switch {
		case rec.Status == RunOK && ar.kind == agent.KindRetro:
			var rr RetroResult
			if err := decodeOutput(res, &rr); err != nil {
				e.logf("foundry: retro result: %v", err)
			} else {
				e.addProposedLessons(*st.it, rr)
			}
		case rec.Status == RunInterrupted && !e.stopping:
			e.limitFromRun(ar, res)
		}
		return
	}
	if e.stopping && reason == "stop" {
		e.save(st)
		return
	}
	switch {
	case stalled || reason == "stalled":
		e.rewind(st, ar.kind)
		e.stick(st, core.Errorf(core.CodeToolFailed, "%s stopped making progress", st.it.ID).
			WithHint("Open its terminal to see where it got stuck, then Retry or Take the wheel"))
		return
	case limited:
		e.onLimited(st, ar, rec, resetsAt)
		return
	case reason != "":
		// Cancelled by a command that already moved the item.
		e.rewind(st, ar.kind)
		e.save(st)
		return
	}
	if runErr != nil || res.IsError {
		e.onRunFailed(st, ar, res, runErr)
		return
	}
	st.failures = 0
	e.dispatch(st, ar, res)
	e.save(st)
}

func mapKeys(m map[string]struct{}) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func unionStrings(a []string, b []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(a)+len(b))
	for _, s := range append(append([]string(nil), a...), b...) {
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

// rewind puts an item's sub-phase back to "needs to run" after a run of kind
// ended without a result.
func (e *Engine) rewind(st *itemState, kind RunKind) {
	switch kind {
	case agent.KindVerify:
		if st.phase == phaseVerify {
			st.phase = phaseNeedVerify
		}
	case agent.KindCritic:
		if st.phase == phaseCritic {
			st.phase = phaseNeedCritic
		}
	case agent.KindTests:
		if st.phase == phaseTests {
			st.phase = ""
			e.releaseVerify(st)
		}
	}
}

func (e *Engine) onAbort(ar *activeRun, st *itemState, ab *startAbort, reason string) {
	if st == nil {
		return
	}
	switch {
	case reason != "":
		e.rewind(st, ar.kind)
	case ab.wait != "":
		st.waitPre = ab.wait
		st.notBefore = e.now().Add(ab.after)
	case ab.problem != nil:
		e.stick(st, ab.problem)
		return
	case ab.err != nil:
		e.stick(st, core.Errorf(core.CodeToolFailed, "Foundry couldn't start the run").WithHint("Retry once the problem is fixed").WithCause(ab.err))
		return
	}
	e.save(st)
}

// finishDetached handles runs without an item (scout).
func (e *Engine) finishDetached(ar *activeRun, rec RunRecord, res agent.Result, runErr error, reason string) {
	if rec.Status == RunInterrupted && !e.stopping {
		e.limitFromRun(ar, res)
	}
	if rec.Status != RunOK {
		return
	}
	if ar.kind == agent.KindScout {
		var sr ScoutResult
		if err := decodeOutput(res, &sr); err != nil {
			e.logf("foundry: scout result: %v", err)
			return
		}
		e.addProposals(ar.id, sr)
	}
}

func (e *Engine) limitFromRun(ar *activeRun, res agent.Result) {
	ar.mu.Lock()
	limited, resets, usedAPI := ar.limited || res.LimitHit, ar.resetsAt, ar.usedAPI
	ar.mu.Unlock()
	if limited && !usedAPI {
		e.noteLimit(resets)
	}
}

func (e *Engine) onLimited(st *itemState, ar *activeRun, rec RunRecord, resetsAt int64) {
	if !ar.usedAPI {
		e.noteLimit(resetsAt)
	} else {
		e.backoff(st, "the API is rate limited")
	}
	e.rewind(st, ar.kind)
	st.resumeNote = true
	if ar.kind == agent.KindTriage {
		st.triaged = false
	}
	e.save(st)
}

var transientWords = []string{"overloaded", "rate limit", "rate_limit", "429", "529", "temporarily", "timed out", "timeout", "connection"}
var signInWords = []string{"not logged in", "please run /login", "invalid api key", "authentication", "unauthorized", "401", "credit balance"}

func (e *Engine) backoff(st *itemState, why string) bool {
	delays := []time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute}
	if st.failures >= len(delays) {
		return false
	}
	d := delays[st.failures]
	st.failures++
	st.notBefore = e.now().Add(d)
	st.waitPre = fmt.Sprintf("Waiting until %s: %s", st.notBefore.In(e.now().Location()).Format("15:04"), why)
	e.coolUntil = st.notBefore
	return true
}

func (e *Engine) onRunFailed(st *itemState, ar *activeRun, res agent.Result, runErr error) {
	text := strings.ToLower(joinNonEmpty(" ", append([]string{res.Text, res.Subtype, res.Terminal}, res.Errors...)...))
	if runErr != nil {
		text += " " + strings.ToLower(runErr.Error())
	}
	e.rewind(st, ar.kind)
	// Failed helpers never block the item.
	switch ar.kind {
	case agent.KindTriage:
		st.triaged = true
		e.save(st)
		return
	case agent.KindRetro:
		return
	}
	var problem *core.AppError
	switch {
	case errors.Is(runErr, agent.ErrNotFound):
		problem = core.ErrDependencyMissing("Claude Code", "Install Claude Code, then sign in once in a terminal: claude")
	case res.Subtype == "error_max_budget_usd" || res.Terminal == "budget_exhausted":
		problem = core.Errorf(core.CodeToolFailed, "The %s run hit its budget cap", ar.kind).
			WithHint("Raise the cap for this kind in Settings, then Retry (the session is kept)")
	case res.Subtype == "error_max_turns":
		problem = core.Errorf(core.CodeToolFailed, "The %s run ran out of turns", ar.kind).
			WithHint("Retry to continue from its session, or Take the wheel")
	case errors.Is(runErr, agent.ErrNoResult):
		problem = core.Errorf(core.CodeToolFailed, "Claude Code ended without a result").
			WithHint("Open the run's terminal to see what happened, then Retry")
	case containsAny(text, signInWords):
		problem = core.Errorf(core.CodeToolFailed, "Claude Code isn't signed in").
			WithHint("Run claude once in a terminal to sign in, then Retry")
	case containsAny(text, transientWords):
		if e.backoff(st, "Claude is busy or rate limited") {
			st.resumeNote = true
			e.save(st)
			return
		}
		problem = core.Errorf(core.CodeToolFailed, "Claude Code kept failing with a busy or rate-limit error").
			WithHint("Wait a while, then Retry")
	default:
		msg := strings.TrimSpace(joinNonEmpty("; ", append([]string{res.Text}, res.Errors...)...))
		if msg == "" && runErr != nil {
			msg = runErr.Error()
		}
		problem = core.Errorf(core.CodeToolFailed, "Claude Code stopped with an error").
			WithHint("Open the run's terminal for details, then Retry").WithCause(errors.New(trimTo(msg, 600)))
	}
	e.stick(st, problem)
}

func containsAny(s string, words []string) bool {
	for _, w := range words {
		if strings.Contains(s, w) {
			return true
		}
	}
	return false
}

func trimTo(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// decodeOutput decodes a run's structured result.
func decodeOutput(res agent.Result, v any) error {
	b := []byte(res.Output)
	if len(b) == 0 {
		t := strings.TrimSpace(res.Text)
		if strings.HasPrefix(t, "{") {
			b = []byte(t)
		}
	}
	if len(b) == 0 {
		return errors.New("the run returned no structured result")
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("the result isn't valid JSON for this schema: %w", err)
	}
	return nil
}
