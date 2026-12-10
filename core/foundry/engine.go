package foundry

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

var _ Factory = (*Engine)(nil)

// Engine is Foundry's headless factory (SPEC §5.4, §12.1). One event-loop
// goroutine owns every item's state; runs and commands run in goroutines that
// send their results back to the loop, so the loop never blocks on a run, git
// or a model. Factory methods hand a closure to the loop and wait for it.
type Engine struct {
	o     Options
	now   func() time.Time
	logf  func(format string, args ...any)
	idGen func() string // run IDs and ids of lessons/proposals

	inbox    chan func()
	loopDone chan struct{}
	ctx      context.Context
	cancel   context.CancelFunc
	started  atomic.Bool
	stopping bool // loop-owned
	wg       sync.WaitGroup
	stopOnce sync.Once

	mu       sync.RWMutex // guards settings, snap
	settings Settings
	snap     Status
	haveSnap bool

	// Loop-owned state.
	items       map[string]*itemState
	projs       map[string]*Project
	runs        map[string]*activeRun
	verifyOwner map[string]string // project → item holding the verify turn
	deploys     map[string]*deployGroup
	retros      []retroReq
	scoutRun    string
	billing     billingState
	today       dayTotals
	depsKnown   bool
	claudeOK    bool
	gitOK       bool
	depsAt      time.Time
	depsBusy    bool
	budgetHit   string
	maxPriority float64
	lastStatus  Status
	haveLast    bool
	coolUntil   time.Time
	stopIdle    chan struct{}
	proposed    atomic.Int32 // lessons waiting for a decision

	// Batched events.
	dirtyItems map[string]struct{}
	removed    map[string]struct{}
	itemsTimer *time.Timer
	termMu     sync.Mutex
	terms      map[string]*termBuf
	termOrder  []string

	// Test hooks.
	testTimeout   time.Duration
	deployTimeout time.Duration
}

var errNotRunning = core.Errorf(core.CodeInternal, "Foundry isn't running")

// New builds an Engine. Call Start to run it.
func New(o Options) *Engine {
	e := &Engine{
		o:           o,
		now:         o.Now,
		logf:        log.Printf,
		inbox:       make(chan func(), 1024),
		loopDone:    make(chan struct{}),
		items:       map[string]*itemState{},
		projs:       map[string]*Project{},
		runs:        map[string]*activeRun{},
		verifyOwner: map[string]string{},
		deploys:     map[string]*deployGroup{},
		dirtyItems:  map[string]struct{}{},
		removed:     map[string]struct{}{},
		terms:       map[string]*termBuf{},
		testTimeout: 15 * time.Minute, deployTimeout: 30 * time.Minute,
		settings: DefaultSettings(),
	}
	if e.now == nil {
		e.now = time.Now
	}
	if o.Emitter == nil {
		e.o.Emitter = core.NopEmitter{}
	}
	e.idGen = func() string { return randHex(6) }
	return e
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func newUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func (e *Engine) nowMs() int64 { return e.now().UnixMilli() }

// Start loads state, recovers interrupted runs and starts the loop. It
// returns once the engine is ready; ctx cancels it like Stop.
func (e *Engine) Start(ctx context.Context) error {
	if e.started.Load() {
		return nil
	}
	if e.o.Store == nil {
		return errors.New("foundry: no store")
	}
	e.ctx, e.cancel = context.WithCancel(context.Background())
	if e.o.Settings != nil {
		if s, err := e.o.Settings.Load(); err == nil {
			e.settings = s
		} else {
			e.logf("foundry: load settings: %v", err)
		}
	}
	fillSettingDefaults(&e.settings)
	if err := e.load(ctx); err != nil {
		return fmt.Errorf("loading foundry state: %w", err)
	}
	e.started.Store(true)
	go e.loop()
	if ctx != nil && ctx.Done() != nil {
		go func() {
			select {
			case <-ctx.Done():
				e.Stop()
			case <-e.loopDone:
			}
		}()
	}
	e.post(func() {
		e.refreshDeps()
		e.recoverRuns()
	})
	return nil
}

// Stop cancels runs cleanly (their status becomes interrupted and they resume
// at the next Start) and stops the loop.
func (e *Engine) Stop() {
	e.stopOnce.Do(func() {
		if !e.started.Load() {
			return
		}
		idle := make(chan struct{})
		e.post(func() {
			e.stopping = true
			for _, ar := range e.runs {
				ar.cancel("stop")
			}
			e.stopIdle = idle
			e.checkStopIdle()
		})
		select {
		case <-idle:
		case <-time.After(20 * time.Second):
			e.logf("foundry: stop: runs didn't end in time")
		}
		e.cancel()
		<-e.loopDone
		e.wg.Wait()
		e.flushItemsNow()
		e.started.Store(false)
	})
}

func (e *Engine) checkStopIdle() {
	if e.stopping && len(e.runs) == 0 && e.stopIdle != nil {
		close(e.stopIdle)
		e.stopIdle = nil
	}
}

// post queues f for the loop. It never blocks once the loop has ended.
func (e *Engine) post(f func()) {
	select {
	case e.inbox <- f:
	case <-e.loopDone:
	}
}

func (e *Engine) do(f func() error) error {
	_, err := doVal(e, func() (struct{}, error) { return struct{}{}, f() })
	return err
}

func doVal[T any](e *Engine, f func() (T, error)) (T, error) {
	var zero T
	if !e.started.Load() {
		return zero, errNotRunning
	}
	type reply struct {
		v   T
		err error
	}
	ch := make(chan reply, 1)
	e.post(func() {
		defer func() {
			if r := recover(); r != nil {
				e.logf("foundry: panic in command: %v", r)
				ch <- reply{err: core.Errorf(core.CodeInternal, "Foundry hit an internal error")}
			}
		}()
		v, err := f()
		ch <- reply{v, err}
	})
	select {
	case r := <-ch:
		return r.v, r.err
	case <-e.loopDone:
		return zero, errNotRunning
	}
}

func (e *Engine) loop() {
	defer close(e.loopDone)
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case f := <-e.inbox:
			e.safe(f)
			// Drain whatever else is queued before scheduling once.
		drain:
			for i := 0; i < 256; i++ {
				select {
				case f := <-e.inbox:
					e.safe(f)
				default:
					break drain
				}
			}
			e.afterEvent()
		case <-tick.C:
			e.safe(e.onTick)
			e.afterEvent()
		case <-e.ctx.Done():
			return
		}
	}
}

func (e *Engine) safe(f func()) {
	defer func() {
		if r := recover(); r != nil {
			e.logf("foundry: panic in loop: %v", r)
		}
	}()
	f()
}

func (e *Engine) afterEvent() {
	if !e.stopping {
		e.schedule()
	}
	e.publishStatus()
	e.checkStopIdle()
}

// Tick runs one scheduling pass with the clock's current time (tests move the
// clock and call this instead of waiting a second).
func (e *Engine) Tick() { e.post(e.onTick); _ = e.do(func() error { return nil }) }

// Settings returns the current settings.
func (e *Engine) Settings() Settings {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return cloneSettings(e.settings)
}

func cloneSettings(s Settings) Settings {
	s.Defaults = cloneModels(s.Defaults)
	return s
}

func cloneModels(m StageModels) StageModels {
	out := StageModels{Models: map[string]string{}, Efforts: map[string]string{}, Caps: map[string]float64{}}
	for k, v := range m.Models {
		out.Models[k] = v
	}
	for k, v := range m.Efforts {
		out.Efforts[k] = v
	}
	for k, v := range m.Caps {
		out.Caps[k] = v
	}
	return out
}

func fillSettingDefaults(s *Settings) {
	def := DefaultSettings()
	if s.MaxAgents <= 0 {
		s.MaxAgents = def.MaxAgents
	}
	if s.SpecAhead <= 0 {
		s.SpecAhead = def.SpecAhead
	}
	if s.Critic == "" {
		s.Critic = def.Critic
	}
	if s.Scout == "" {
		s.Scout = def.Scout
	}
	if s.MaxFixLoops <= 0 {
		s.MaxFixLoops = def.MaxFixLoops
	}
	if s.Defaults.Models == nil {
		s.Defaults.Models = map[string]string{}
	}
	if s.Defaults.Efforts == nil {
		s.Defaults.Efforts = map[string]string{}
	}
	if s.Defaults.Caps == nil {
		s.Defaults.Caps = map[string]float64{}
	}
	for k, v := range def.Defaults.Models {
		if _, ok := s.Defaults.Models[k]; !ok {
			s.Defaults.Models[k] = v
		}
	}
	for k, v := range def.Defaults.Efforts {
		if _, ok := s.Defaults.Efforts[k]; !ok {
			s.Defaults.Efforts[k] = v
		}
	}
	for k, v := range def.Defaults.Caps {
		if _, ok := s.Defaults.Caps[k]; !ok {
			s.Defaults.Caps[k] = v
		}
	}
}

// set returns the settings from inside the loop (no copy).
func (e *Engine) set() Settings {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.settings
}

func (e *Engine) putSettings(s Settings) error {
	fillSettingDefaults(&s)
	if e.o.Settings != nil {
		if err := e.o.Settings.Save(s); err != nil {
			return fmt.Errorf("saving foundry settings: %w", err)
		}
	}
	e.mu.Lock()
	e.settings = s
	e.mu.Unlock()
	return nil
}

// SaveSettings validates and stores settings. The repos folder and the API
// key hint are owned by SetReposFolder and SetAPIKey and are kept.
func (e *Engine) SaveSettings(s Settings) (Settings, error) {
	fields := map[string]string{}
	if s.MaxAgents < 1 || s.MaxAgents > 16 {
		fields["maxAgents"] = "Use 1 to 16"
	}
	if s.SpecAhead < 0 || s.SpecAhead > 10 {
		fields["specAhead"] = "Use 0 to 10"
	}
	if s.MaxFixLoops < 0 || s.MaxFixLoops > 10 {
		fields["maxFixLoops"] = "Use 0 to 10"
	}
	if s.DailyUSD < 0 || s.ItemUSD < 0 {
		fields["dailyUsd"] = "Budgets can't be negative"
	}
	switch s.Critic {
	case "off", "large", "always":
	default:
		fields["critic"] = "Use off, large or always"
	}
	switch s.Scout {
	case "off", "weekly", "monthly":
	default:
		fields["scout"] = "Use off, weekly or monthly"
	}
	switch s.APIKeySource {
	case "", "env", "stored":
	default:
		fields["apiKeySource"] = "Use env or stored"
	}
	for k, v := range s.Defaults.Caps {
		if v < 0 {
			fields["caps."+k] = "Can't be negative"
		}
	}
	if len(fields) > 0 {
		return Settings{}, core.ValidationError("Some settings aren't valid", fields)
	}
	return doVal(e, func() (Settings, error) {
		cur := e.set()
		s.ReposFolder = cur.ReposFolder
		switch s.APIKeySource {
		case "stored":
			if cur.APIKeySource != "stored" {
				return Settings{}, core.ValidationError("No API key is stored", map[string]string{"apiKeySource": "Paste a key first"})
			}
			s.APIKeyHint = cur.APIKeyHint
		default:
			s.APIKeyHint = ""
		}
		if err := e.putSettings(s); err != nil {
			return Settings{}, err
		}
		e.refreshDeps()
		return cloneSettings(e.set()), nil
	})
}

// PauseFactory pauses or resumes the whole factory (no new runs start).
func (e *Engine) PauseFactory(paused bool) error {
	return e.do(func() error {
		s := e.set()
		s.Paused = paused
		return e.putSettings(s)
	})
}

// Status returns the factory at a glance.
func (e *Engine) Status() Status {
	e.mu.RLock()
	defer e.mu.RUnlock()
	if e.haveSnap {
		return e.snap
	}
	return Status{MaxAgents: e.settings.MaxAgents, Paused: e.settings.Paused, Billing: BillingPlan, Problem: "Foundry is starting"}
}

func (e *Engine) computeStatus() Status {
	s := e.set()
	st := Status{MaxAgents: s.MaxAgents, Paused: s.Paused, Billing: e.currentBilling(), TodayUSD: e.today.USD, TodayAPIUSD: e.today.API, BudgetHit: e.budgetHit}
	for _, r := range e.runs {
		if r.agent {
			st.Running++
		}
	}
	for _, it := range e.items {
		switch {
		case it.it.Stage == StageQueued:
			st.Queued++
		case it.it.Stage.NeedsYou():
			st.NeedsYou++
		}
	}
	if e.billing.RestUntil > e.nowMs() {
		st.PlanRestsUntil = e.billing.RestUntil
	}
	switch {
	case e.depsKnown && !e.claudeOK:
		st.Problem = "Install Claude Code, then sign in once in a terminal: claude"
	case e.depsKnown && !e.gitOK:
		st.Problem = "Git isn't installed"
	case s.ReposFolder == "":
		st.Problem = "Choose your repos folder"
	}
	st.Ready = e.depsKnown && st.Problem == ""
	st.ProposedLessons = int(e.proposed.Load())
	return st
}

func (e *Engine) publishStatus() {
	st := e.computeStatus()
	e.mu.Lock()
	e.snap, e.haveSnap = st, true
	e.mu.Unlock()
	if e.haveLast && st == e.lastStatus {
		return
	}
	e.lastStatus, e.haveLast = st, true
	e.o.Emitter.Emit(EventStatus, st)
}

// ---- item events ----

func (e *Engine) markDirty(id string) {
	e.dirtyItems[id] = struct{}{}
	if e.itemsTimer == nil {
		e.itemsTimer = time.AfterFunc(100*time.Millisecond, func() { e.post(e.flushItemsNow) })
	}
}

func (e *Engine) flushItemsNow() {
	if e.itemsTimer != nil {
		e.itemsTimer.Stop()
		e.itemsTimer = nil
	}
	if len(e.dirtyItems) == 0 && len(e.removed) == 0 {
		return
	}
	ch := ItemsChanged{IDs: make([]string, 0, len(e.dirtyItems)), Removed: make([]string, 0, len(e.removed))}
	for id := range e.dirtyItems {
		ch.IDs = append(ch.IDs, id)
	}
	for id := range e.removed {
		ch.Removed = append(ch.Removed, id)
	}
	sort.Strings(ch.IDs)
	sort.Strings(ch.Removed)
	e.dirtyItems = map[string]struct{}{}
	e.removed = map[string]struct{}{}
	e.o.Emitter.Emit(EventItems, ch)
}

func (e *Engine) emitProjects(ids ...string) {
	e.o.Emitter.Emit(EventProjects, ProjectsChanged{IDs: ids})
}

// save persists an item and queues its change event.
func (e *Engine) save(st *itemState) {
	st.it.UpdatedAt = e.nowMs()
	st.refreshWaiting()
	if err := e.o.Store.SaveItem(context.Background(), *st.it); err != nil {
		e.logf("foundry: save item %s: %v", st.it.ID, err)
	}
	e.markDirty(st.it.ID)
}

func (e *Engine) count(itemID, name string, n int64) {
	if n == 0 {
		return
	}
	if err := e.o.Store.AddCounter(context.Background(), itemID, name, n, e.nowMs()); err != nil {
		e.logf("foundry: counter %s: %v", name, err)
	}
}

// ---- startup ----

func (e *Engine) load(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	ps, err := e.o.Store.Projects(ctx)
	if err != nil {
		return err
	}
	for i := range ps {
		p := ps[i]
		e.projs[p.ID] = &p
	}
	items, err := e.o.Store.Items(ctx, ItemFilter{Stages: AllStages, DoneSince: 1})
	if err != nil {
		return err
	}
	for i := range items {
		it := items[i]
		e.items[it.ID] = newItemState(&it)
		switch it.Stage {
		case StageSpeccing, StageBuilding, StageFixing, StageReworking:
			// nothing is live at start, so a session left behind was cut off
			e.items[it.ID].resumeNote = true
		}
		if it.Priority > e.maxPriority {
			e.maxPriority = it.Priority
		}
	}
	e.loadBilling()
	e.recomputeToday()
	e.ensurePlaybookVersion()
	_, _ = e.readLessons()
	return nil
}

// recoverRuns marks runs left open by a quit or crash as interrupted. The
// scheduler re-runs their items from their sessions (SPEC §15).
func (e *Engine) recoverRuns() {
	open, err := e.o.Store.OpenRuns(context.Background())
	if err != nil {
		e.logf("foundry: open runs: %v", err)
		return
	}
	for _, r := range open {
		if _, live := e.runs[r.ID]; live {
			continue
		}
		r.Status, r.EndedAt = RunInterrupted, e.nowMs()
		_ = e.o.Store.SaveRun(context.Background(), r)
		e.o.Emitter.Emit(EventRun, r)
		st := e.items[r.ItemID]
		if st == nil {
			continue
		}
		switch r.Kind {
		case agent.KindDeploy:
			if st.it.Stage == StageDeploying {
				e.stick(st, core.Errorf(core.CodeInterrupted, "The deploy was interrupted").
					WithHint("Check whether it finished, then Retry or Mark done"))
			}
		case agent.KindTests:
			st.phase = ""
		default:
			if st.it.Stage == StageQueued || st.it.Stage == StageSpeccing || st.it.Stage == StageBuilding ||
				st.it.Stage == StageFixing || st.it.Stage == StageReworking {
				st.resumeNote = true
			}
		}
	}
}

func (e *Engine) onTick() {
	e.tickDay()
	e.tickBilling()
	e.pollClaims()
	e.tickWaits()
	e.tickIdleClaims()
	e.tickScout()
}
