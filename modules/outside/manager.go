package outsidetool

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/outside"
	"toolbox/core/proc"
	outsidefiles "toolbox/outside"
)

// The runners and helpers are reached through variables so tests can
// replace them with fakes.
var (
	runChecks    = outside.RunChecks
	commandsOf   = outside.Commands
	approvalHash = outside.ApprovalHash
	expandArgv   = outside.Expand
	expandWord   = outside.ExpandWord
	runProtocol  = outside.RunProtocol
	runCommand   = outside.RunCommand
	launchProc   = proc.Launch
)

const (
	// checkFresh is how long a check result counts for Validate and PrepareStep.
	checkFresh = 60 * time.Second
	// checkFreshRun is the same before a job runs (Validate just ran them).
	checkFreshRun = 10 * time.Second
	// maxManifestBytes caps a manifest read from a folder.
	maxManifestBytes = 256 * 1024
	approveHint      = "Settings → Outside tools"
)

// Deps are what the manager needs from the app.
type Deps struct {
	Registry *core.Registry
	Jobs     *core.Jobs
	// Root is <support>/outside-tools (tools.json, <id>/adapter, <id>/data).
	Root string
	// OpenFolder shows a folder in the OS file manager.
	OpenFolder func(path string) error
	// NoteLaunch records a program Toolbox launched (Focus Lock); may be nil.
	NoteLaunch func(path string)
}

// entry is one registration with its parsed manifest and cached state.
type entry struct {
	reg        outside.Registration
	m          *outside.Manifest // nil when the manifest can't be read or isn't valid
	err        string
	hash       string // ApprovalHash of the current commands
	adapterDir string
	dataDir    string
	checks     []outside.CheckResult
	checkedAt  time.Time
	registered bool
	applied    *Module // the module last given to the registry
}

// Manager owns the registered outside tools.
type Manager struct {
	d     Deps
	store *outside.Store
	now   func() time.Time

	mu    sync.Mutex
	ctx   context.Context
	tools map[string]*entry
	order []string
	wg    sync.WaitGroup
}

// New returns a manager; nothing is read until Load.
func New(d Deps) *Manager {
	return &Manager{d: d, store: outside.NewStore(d.Root), now: time.Now, ctx: context.Background(), tools: map[string]*entry{}}
}

// wait blocks until the async checks started so far are done (tests).
func (m *Manager) wait() { m.wg.Wait() }

func (m *Manager) baseCtx() context.Context {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ctx
}

// Load reads tools.json and registers every valid, enabled tool's module.
// It reads files only (no subprocesses): main.go calls it in the deferred
// start-up chores. ctx also bounds the checks the manager starts later.
func (m *Manager) Load(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	regs, err := m.store.Load()
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ctx = ctx
	for _, e := range m.tools { // a second Load starts afresh
		if e.registered {
			_ = m.d.Registry.Unregister(outside.ModuleID(e.reg.ID))
		}
	}
	m.tools = map[string]*entry{}
	m.order = nil
	catalog := catalogByName()
	for _, reg := range regs {
		if reg.ID == "" || m.tools[reg.ID] != nil {
			continue
		}
		if name, ok := strings.CutPrefix(reg.Source, "catalog:"); ok {
			if ce, ok := catalog[name]; ok {
				if err := m.writeAdapter(ce, reg.ID); err != nil {
					slogWarn("outside tool adapter", reg.ID, err)
				}
			}
		}
		e := m.buildEntry(reg)
		m.tools[reg.ID] = e
		m.order = append(m.order, reg.ID)
		m.syncLocked(e)
	}
	return nil
}

func catalogByName() map[string]outsidefiles.Entry {
	out := map[string]outsidefiles.Entry{}
	for _, e := range outsidefiles.Catalog() {
		out[e.Name] = e
	}
	return out
}

// writeAdapter writes a catalogue tool's adapter files into
// <root>/<id>/adapter when they differ from what is there (.hash).
func (m *Manager) writeAdapter(ce outsidefiles.Entry, id string) error {
	dir := filepath.Join(m.store.ToolDir(id), "adapter")
	hashFile := filepath.Join(dir, ".hash")
	if b, err := os.ReadFile(hashFile); err == nil && string(b) == ce.Hash {
		complete := true
		for name := range ce.Adapter {
			if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
				complete = false
				break
			}
		}
		if complete {
			return nil
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("write adapter: %w", err)
	}
	for name, content := range ce.Adapter {
		if name != filepath.Base(name) || name == "" || strings.HasPrefix(name, ".") {
			continue
		}
		if err := os.WriteFile(filepath.Join(dir, name), content, 0o644); err != nil {
			return fmt.Errorf("write adapter: %w", err)
		}
	}
	if err := os.WriteFile(hashFile, []byte(ce.Hash), 0o644); err != nil {
		return fmt.Errorf("write adapter: %w", err)
	}
	return nil
}

func readLimited(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxManifestBytes+1))
	if err != nil {
		return nil, err
	}
	if len(b) > maxManifestBytes {
		return nil, fmt.Errorf("the manifest is larger than %d KiB", maxManifestBytes/1024)
	}
	return b, nil
}

// readManifest returns the manifest text of a registration's source.
func (m *Manager) readManifest(reg outside.Registration) ([]byte, error) {
	switch {
	case reg.Source == "folder":
		b, err := readLimited(filepath.Join(reg.Dir, outside.ManifestName))
		if err != nil {
			return nil, fmt.Errorf("%s can't be read in %s: %w", outside.ManifestName, reg.Dir, err)
		}
		return b, nil
	case strings.HasPrefix(reg.Source, "catalog:"):
		name := strings.TrimPrefix(reg.Source, "catalog:")
		for _, e := range outsidefiles.Catalog() {
			if e.Name == name {
				return e.Manifest, nil
			}
		}
		return nil, fmt.Errorf("Toolbox doesn't know the tool %q any more", name)
	case strings.HasPrefix(reg.Source, "file"):
		b, err := readLimited(filepath.Join(m.store.ToolDir(reg.ID), outside.ManifestName))
		if err != nil {
			return nil, fmt.Errorf("the saved manifest can't be read: %w", err)
		}
		return b, nil
	}
	return nil, fmt.Errorf("unknown source %q", reg.Source)
}

// parseProblem is a manifest error as a sentence.
func parseProblem(err error) string {
	if ae := core.AsAppError(err); ae != nil && ae.Code == core.CodeValidation {
		return ae.Message
	}
	return err.Error()
}

// buildEntry reads and checks one registration's manifest (files only).
func (m *Manager) buildEntry(reg outside.Registration) *entry {
	e := &entry{reg: reg, adapterDir: filepath.Join(m.store.ToolDir(reg.ID), "adapter"), dataDir: filepath.Join(m.store.ToolDir(reg.ID), "data")}
	b, err := m.readManifest(reg)
	if err != nil {
		e.err = err.Error()
		return e
	}
	mf, err := outside.Parse(b)
	if err != nil {
		e.err = parseProblem(err)
		return e
	}
	if mf.ID != reg.ID {
		e.err = fmt.Sprintf("The manifest's id is %q, not %q", mf.ID, reg.ID)
		return e
	}
	e.m = &mf
	e.hash = approvalHash(mf, reg.Dir, e.adapterDir, e.dataDir)
	return e
}

func (e *entry) approved() bool { return e.m != nil && e.hash == e.reg.Approved }

// status is the tool's core.Outside* status (or StatusInvalid) with its message.
func (e *entry) status() (status, message, hint string) {
	switch {
	case e.m == nil:
		return outside.StatusInvalid, e.err, ""
	case !e.reg.Enabled:
		return core.OutsideDisabled, e.m.Name + " is turned off", "Turn it on in Settings → Outside tools"
	case !e.approved():
		return core.OutsideNeedsApproval, e.m.Name + "'s command needs your approval", approveHint
	case e.checkedAt.IsZero():
		return core.OutsideUnchecked, "", ""
	}
	if r, bad := outside.FirstProblem(e.checks); bad {
		return core.OutsideNotSetUp, r.Message, r.Hint
	}
	return core.OutsideReady, "", ""
}

func (e *entry) vars() outside.Vars {
	return outside.Vars{ToolDir: e.reg.Dir, AdapterDir: e.adapterDir, DataDir: e.dataDir}
}

func (e *entry) info() outside.ToolInfo {
	st, msg, hint := e.status()
	ti := outside.ToolInfo{
		ID: e.reg.ID, ModuleID: outside.ModuleID(e.reg.ID), Name: e.reg.ID, Icon: "box", Dir: e.reg.Dir, Source: e.reg.Source,
		Enabled: e.reg.Enabled, Added: e.reg.Added, Status: st, Message: msg, Hint: hint,
		Command: []string{}, Launch: []string{},
	}
	if e.m != nil {
		ti.Name, ti.Icon, ti.Kind = e.m.Name, e.m.Icon, e.m.Kind
		run, launch, cwd := commandsOf(*e.m, e.reg.Dir, e.adapterDir, e.dataDir)
		ti.Command, ti.Launch, ti.Cwd = nonNil(run), nonNil(launch), cwd
	}
	return ti
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// descriptor builds the module descriptor with the status fields set.
func (e *entry) descriptor() core.Descriptor {
	d := e.m.Descriptor(e.reg.Dir)
	st, msg, hint := e.status()
	d.Outside.Status, d.Outside.Message, d.Outside.Hint = st, msg, hint
	return d
}

// syncLocked brings the registry in line with e (register, replace when
// something changed, or unregister). m.mu is held.
func (m *Manager) syncLocked(e *entry) {
	id := outside.ModuleID(e.reg.ID)
	if e.m == nil || !e.reg.Enabled {
		if e.registered {
			_ = m.d.Registry.Unregister(id)
			e.registered, e.applied = false, nil
		}
		return
	}
	mod := newModule(m, e)
	if e.registered && e.applied != nil && reflect.DeepEqual(e.applied.desc, mod.desc) && reflect.DeepEqual(e.applied.m, mod.m) &&
		e.applied.dir == mod.dir {
		return
	}
	if err := m.d.Registry.Replace(mod); err != nil {
		slogWarn("outside tool register", e.reg.ID, err)
		return
	}
	e.registered, e.applied = true, mod
}

// refreshLocked re-reads the tool's manifest from its source (an edited
// manifest changes the hash and so the consent state) and syncs the registry.
func (m *Manager) refreshLocked(id string) *entry {
	old := m.tools[id]
	if old == nil {
		return nil
	}
	ne := m.buildEntry(old.reg)
	ne.registered, ne.applied = old.registered, old.applied
	if ne.m != nil && ne.hash == old.hash {
		ne.checks, ne.checkedAt = old.checks, old.checkedAt
	}
	m.tools[id] = ne
	m.syncLocked(ne)
	return ne
}

// fresh refreshes and returns the tool's entry (for Run and Launch).
func (m *Manager) fresh(id string) (*entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.refreshLocked(id)
	if e == nil {
		return nil, core.ValidationError("That tool isn't added any more", nil)
	}
	return e, nil
}

func (m *Manager) get(id string) (*entry, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.tools[id]
	return e, ok
}

func (m *Manager) saveLocked() error {
	regs := make([]outside.Registration, 0, len(m.order))
	for _, id := range m.order {
		regs = append(regs, m.tools[id].reg)
	}
	return m.store.Save(regs)
}

// goCheck runs the tool's checks in the background (m.mu must not be held).
func (m *Manager) goCheck(id string) {
	ctx := m.baseCtx()
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.checkTool(ctx, id)
	}()
}

// checkTool runs the tool's checks and updates its status. Nothing runs
// while the command isn't approved or the tool is off.
func (m *Manager) checkTool(ctx context.Context, id string) {
	m.mu.Lock()
	e := m.tools[id]
	if e == nil || !e.approved() || !e.reg.Enabled {
		m.mu.Unlock()
		return
	}
	mf, v, hash := *e.m, e.vars(), e.hash
	m.mu.Unlock()

	rs := runChecks(ctx, mf, v)
	if ctx.Err() != nil {
		return
	}
	if rs == nil {
		rs = []outside.CheckResult{}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur := m.tools[id]; cur != nil && cur.hash == hash && cur.reg.Enabled && cur.m != nil {
		cur.checks, cur.checkedAt = rs, m.now()
		m.syncLocked(cur)
	}
}

// cached returns the tool's check results when they are younger than maxAge.
func (m *Manager) cached(id string, maxAge time.Duration) ([]outside.CheckResult, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.tools[id]
	if e == nil || e.checkedAt.IsZero() || m.now().Sub(e.checkedAt) >= maxAge {
		return nil, false
	}
	return e.checks, true
}

// ensureChecks returns check results no older than maxAge, running the
// checks when needed.
func (m *Manager) ensureChecks(ctx context.Context, id string, maxAge time.Duration) []outside.CheckResult {
	if rs, ok := m.cached(id, maxAge); ok {
		return rs
	}
	m.checkTool(ctx, id)
	rs, _ := m.cached(id, time.Hour*24*365)
	return rs
}

func slogWarn(what, id string, err error) { slog.Warn(what, "tool", id, "err", err) }

// ---- Settings operations ----

// AddRequest is what Settings → Add a tool sends after the consent card.
type AddRequest struct {
	// Dir is the tool folder.
	Dir string `json:"dir"`
	// Source is the candidate's source ("folder", "catalog:<name>" or "file").
	Source string `json:"source"`
	// Manifest is the manifest text for Source "file" (written in Settings).
	Manifest string `json:"manifest"`
	// Hash is the candidate's approval hash: the commands the user saw.
	Hash string `json:"hash"`
}

// List returns every registered tool (invalid ones too, with their error).
func (m *Manager) List() []outside.ToolInfo {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]outside.ToolInfo, 0, len(m.order))
	for _, id := range m.order {
		out = append(out, m.tools[id].info())
	}
	return out
}

func cleanDir(dir string) (string, string) {
	if strings.TrimSpace(dir) == "" {
		return "", "Choose the tool's folder"
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", "That folder can't be used"
	}
	st, err := os.Stat(abs)
	if err != nil || !st.IsDir() {
		return abs, "That isn't a folder that exists"
	}
	return abs, ""
}

// Inspect looks at a folder: its own toolbox-tool.json, else the
// catalogue entry whose detect files are there.
func (m *Manager) Inspect(dir string) (outside.Candidate, error) {
	abs, problem := cleanDir(dir)
	if problem != "" {
		return outside.Candidate{Dir: abs, Command: []string{}, Launch: []string{}, Checks: []outside.CheckResult{}, Problem: problem}, nil
	}
	return m.inspectFolder(m.baseCtx(), abs, "", true), nil
}

func (m *Manager) inspectFolder(ctx context.Context, abs, ignoreID string, withChecks bool) outside.Candidate {
	b, err := readLimited(filepath.Join(abs, outside.ManifestName))
	switch {
	case err == nil:
		return m.candidate(ctx, abs, "folder", b, ignoreID, withChecks)
	case errors.Is(err, os.ErrNotExist):
		for _, ce := range outsidefiles.Catalog() {
			if detected(ce, abs) {
				return m.candidate(ctx, abs, "catalog:"+ce.Name, ce.Manifest, ignoreID, withChecks)
			}
		}
		return withProblem(m.candidate(ctx, abs, "", nil, ignoreID, withChecks), "There's no "+outside.ManifestName+" in this folder, and it isn't a tool Toolbox knows")
	}
	return withProblem(m.candidate(ctx, abs, "", nil, ignoreID, withChecks), outside.ManifestName+" can't be read: "+err.Error())
}

func withProblem(c outside.Candidate, p string) outside.Candidate {
	c.Problem = p
	return c
}

// detected reports whether every Detect file of the catalogue tool exists in dir.
func detected(ce outsidefiles.Entry, dir string) bool {
	mf, err := outside.Parse(ce.Manifest)
	if err != nil || len(mf.Detect) == 0 {
		return false
	}
	for _, f := range mf.Detect {
		if st, err := os.Stat(filepath.Join(dir, filepath.FromSlash(f))); err != nil || st.IsDir() {
			return false
		}
	}
	return true
}

// InspectManifest checks a manifest written in Settings for a folder.
func (m *Manager) InspectManifest(dir, manifest string) (outside.Candidate, error) {
	abs, problem := cleanDir(dir)
	if problem != "" {
		return outside.Candidate{Dir: abs, Source: "file", Command: []string{}, Launch: []string{}, Checks: []outside.CheckResult{}, Problem: problem}, nil
	}
	return m.candidate(m.baseCtx(), abs, "file", []byte(manifest), "", true), nil
}

// candidate builds the consent card for a manifest in a folder.
func (m *Manager) candidate(ctx context.Context, abs, source string, manifest []byte, ignoreID string, withChecks bool) outside.Candidate {
	c := outside.Candidate{Dir: abs, Source: source, Command: []string{}, Launch: []string{}, Checks: []outside.CheckResult{}}
	if manifest == nil {
		return c
	}
	if len(manifest) > maxManifestBytes {
		c.Problem = fmt.Sprintf("The manifest is larger than %d KiB", maxManifestBytes/1024)
		return c
	}
	mf, err := outside.Parse(manifest)
	if err != nil {
		c.Problem = parseProblem(err)
		return c
	}
	c.ID, c.Name, c.Kind = mf.ID, mf.Name, mf.Kind
	adapterDir := filepath.Join(m.store.ToolDir(mf.ID), "adapter")
	dataDir := filepath.Join(m.store.ToolDir(mf.ID), "data")
	run, launch, cwd := commandsOf(mf, abs, adapterDir, dataDir)
	c.Command, c.Launch, c.Cwd = nonNil(run), nonNil(launch), cwd
	c.Hash = approvalHash(mf, abs, adapterDir, dataDir)

	m.mu.Lock()
	_, dup := m.tools[mf.ID]
	count := len(m.tools)
	m.mu.Unlock()
	switch {
	case dup && mf.ID != ignoreID:
		c.Problem = fmt.Sprintf("A tool called %s is already added", mf.ID)
	case !dup && count >= outside.MaxTools:
		c.Problem = fmt.Sprintf("Toolbox holds at most %d outside tools", outside.MaxTools)
	}
	if withChecks && c.Problem == "" {
		if rs := runChecks(ctx, mf, outside.Vars{ToolDir: abs, AdapterDir: adapterDir, DataDir: dataDir}); rs != nil {
			c.Checks = rs
		}
	}
	return c
}

// Add registers a tool the user approved (the hash must still match).
func (m *Manager) Add(req AddRequest) (outside.ToolInfo, error) {
	var c outside.Candidate
	abs, problem := cleanDir(req.Dir)
	if problem != "" {
		return outside.ToolInfo{}, core.ValidationError(problem, nil)
	}
	var manifest []byte
	switch {
	case req.Source == "file":
		manifest = []byte(req.Manifest)
		c = m.candidate(m.baseCtx(), abs, "file", manifest, "", false)
	case req.Source == "folder" || strings.HasPrefix(req.Source, "catalog:"):
		c = m.inspectFolder(m.baseCtx(), abs, "", false)
		if c.Source != req.Source && c.Problem == "" {
			return outside.ToolInfo{}, core.ValidationError("The command changed since you looked; look at it again", nil)
		}
	default:
		return outside.ToolInfo{}, core.ValidationError("Unknown kind of tool", nil)
	}
	if c.Problem != "" {
		return outside.ToolInfo{}, core.ValidationError(c.Problem, nil)
	}
	if c.Hash != req.Hash {
		return outside.ToolInfo{}, core.ValidationError("The command changed since you looked; look at it again", nil)
	}

	m.mu.Lock()
	if _, dup := m.tools[c.ID]; dup {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError(fmt.Sprintf("A tool called %s is already added", c.ID), nil)
	}
	if len(m.tools) >= outside.MaxTools {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError(fmt.Sprintf("Toolbox holds at most %d outside tools", outside.MaxTools), nil)
	}
	reg := outside.Registration{ID: c.ID, Dir: abs, Source: c.Source, Enabled: true, Added: m.now().UnixMilli(), Approved: c.Hash}
	if err := m.materialiseLocked(reg, manifest); err != nil {
		m.mu.Unlock()
		return outside.ToolInfo{}, err
	}
	e := m.buildEntry(reg)
	m.tools[reg.ID] = e
	m.order = append(m.order, reg.ID)
	if err := m.saveLocked(); err != nil {
		delete(m.tools, reg.ID)
		m.order = m.order[:len(m.order)-1]
		m.mu.Unlock()
		return outside.ToolInfo{}, err
	}
	m.syncLocked(e)
	info := e.info()
	m.mu.Unlock()
	m.goCheck(reg.ID)
	return info, nil
}

// materialiseLocked writes what a registration needs on disk: a stored
// manifest copy ("file") or the catalogue adapter.
func (m *Manager) materialiseLocked(reg outside.Registration, manifest []byte) error {
	switch {
	case strings.HasPrefix(reg.Source, "file"):
		dir := m.store.ToolDir(reg.ID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("save the manifest: %w", err)
		}
		if err := os.WriteFile(filepath.Join(dir, outside.ManifestName), manifest, 0o644); err != nil {
			return fmt.Errorf("save the manifest: %w", err)
		}
	case strings.HasPrefix(reg.Source, "catalog:"):
		if ce, ok := catalogByName()[strings.TrimPrefix(reg.Source, "catalog:")]; ok {
			return m.writeAdapter(ce, reg.ID)
		}
	}
	return nil
}

// Remove unregisters a tool; deleteData also deletes <root>/<id> (never the tool folder).
func (m *Manager) Remove(id string, deleteData bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.tools[id]
	if e == nil {
		return core.ValidationError("That tool isn't added any more", nil)
	}
	var target string
	if deleteData {
		t, err := m.safeToolDir(e)
		if err != nil {
			return err
		}
		target = t
	}
	if e.registered {
		_ = m.d.Registry.Unregister(outside.ModuleID(id))
	}
	delete(m.tools, id)
	m.order = removeString(m.order, id)
	if err := m.saveLocked(); err != nil {
		m.tools[id] = e
		m.order = append(m.order, id)
		m.syncLocked(e)
		return err
	}
	if target != "" {
		if err := os.RemoveAll(target); err != nil {
			return fmt.Errorf("delete the tool's data: %w", err)
		}
	}
	return nil
}

// safeToolDir returns <root>/<id> after checking it lies inside the root
// and doesn't contain the tool's own folder.
func (m *Manager) safeToolDir(e *entry) (string, error) {
	id := e.reg.ID
	if id == "" || id != filepath.Base(id) || id == "." || id == ".." {
		return "", fmt.Errorf("delete the tool's data: unsafe id %q", id)
	}
	root, err := filepath.Abs(m.store.Root)
	if err != nil {
		return "", fmt.Errorf("delete the tool's data: %w", err)
	}
	target := filepath.Join(root, id)
	if rel, err := filepath.Rel(root, target); err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("delete the tool's data: %s is outside the tools folder", target)
	}
	if dir, err := filepath.Abs(e.reg.Dir); err == nil {
		if rel, err := filepath.Rel(target, dir); err == nil && !strings.HasPrefix(rel, "..") {
			return "", core.ValidationError("The tool's own folder is inside its data; Toolbox won't delete it", nil)
		}
	}
	if st, err := os.Lstat(target); err == nil && st.Mode()&os.ModeSymlink != 0 {
		return "", core.ValidationError("The tool's data folder is a link; Toolbox won't delete it", nil)
	}
	return target, nil
}

func removeString(s []string, v string) []string {
	out := make([]string, 0, len(s))
	for _, x := range s {
		if x != v {
			out = append(out, x)
		}
	}
	return out
}

// SetEnabled turns a tool on or off (off unregisters its module).
func (m *Manager) SetEnabled(id string, on bool) (outside.ToolInfo, error) {
	m.mu.Lock()
	e := m.tools[id]
	if e == nil {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError("That tool isn't added any more", nil)
	}
	prev := e.reg.Enabled
	e.reg.Enabled = on
	if err := m.saveLocked(); err != nil {
		e.reg.Enabled = prev
		m.mu.Unlock()
		return outside.ToolInfo{}, err
	}
	if on {
		e = m.refreshLocked(id)
	} else {
		m.syncLocked(e)
	}
	info := e.info()
	m.mu.Unlock()
	if on {
		m.goCheck(id)
	}
	return info, nil
}

// Relocate points a tool at another folder; it then needs approval again.
func (m *Manager) Relocate(id, dir string) (outside.Candidate, error) {
	m.mu.Lock()
	e := m.tools[id]
	m.mu.Unlock()
	if e == nil {
		return outside.Candidate{}, core.ValidationError("That tool isn't added any more", nil)
	}
	abs, problem := cleanDir(dir)
	if problem != "" {
		return outside.Candidate{Dir: abs, Command: []string{}, Launch: []string{}, Checks: []outside.CheckResult{}, Problem: problem}, nil
	}
	var c outside.Candidate
	switch {
	case e.reg.Source == "folder":
		b, err := readLimited(filepath.Join(abs, outside.ManifestName))
		if err != nil {
			return outside.Candidate{Dir: abs, Source: "folder", Command: []string{}, Launch: []string{}, Checks: []outside.CheckResult{},
				Problem: "There's no " + outside.ManifestName + " in this folder"}, nil
		}
		c = m.candidate(m.baseCtx(), abs, "folder", b, id, true)
	default:
		b, err := m.readManifest(e.reg)
		if err != nil {
			return outside.Candidate{}, core.ValidationError(err.Error(), nil)
		}
		c = m.candidate(m.baseCtx(), abs, e.reg.Source, b, id, true)
	}
	if c.Problem != "" {
		return c, nil
	}
	if c.ID != id {
		c.Problem = fmt.Sprintf("That folder holds a different tool (%s)", c.ID)
		return c, nil
	}
	m.mu.Lock()
	cur := m.tools[id]
	if cur == nil {
		m.mu.Unlock()
		return outside.Candidate{}, core.ValidationError("That tool isn't added any more", nil)
	}
	prev := cur.reg.Dir
	cur.reg.Dir = abs
	if err := m.saveLocked(); err != nil {
		cur.reg.Dir = prev
		m.mu.Unlock()
		return outside.Candidate{}, err
	}
	cur.checks, cur.checkedAt = nil, time.Time{}
	m.refreshLocked(id)
	m.mu.Unlock()
	return c, nil
}

// Approve approves a tool's current commands (hash from List/Relocate).
func (m *Manager) Approve(id, hash string) (outside.ToolInfo, error) {
	m.mu.Lock()
	e := m.tools[id]
	if e == nil {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError("That tool isn't added any more", nil)
	}
	cur := m.buildEntry(e.reg) // what is on disk now, not what was loaded
	if cur.m == nil {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError(cur.err, nil)
	}
	if cur.hash != hash {
		m.mu.Unlock()
		return outside.ToolInfo{}, core.ValidationError("The command changed since you looked; look at it again", nil)
	}
	prev := e.reg
	e.reg.Approved, e.reg.Enabled = hash, true
	if err := m.saveLocked(); err != nil {
		e.reg = prev
		m.mu.Unlock()
		return outside.ToolInfo{}, err
	}
	e = m.refreshLocked(id)
	info := e.info()
	m.mu.Unlock()
	m.goCheck(id)
	return info, nil
}

// Check runs the tool's checks now and updates its status.
func (m *Manager) Check(id string) (outside.ToolInfo, error) {
	m.mu.Lock()
	e := m.refreshLocked(id)
	m.mu.Unlock()
	if e == nil {
		return outside.ToolInfo{}, core.ValidationError("That tool isn't added any more", nil)
	}
	m.checkTool(m.baseCtx(), id)
	m.mu.Lock()
	defer m.mu.Unlock()
	if e = m.tools[id]; e == nil {
		return outside.ToolInfo{}, core.ValidationError("That tool isn't added any more", nil)
	}
	return e.info(), nil
}

// Manifest returns the tool's manifest, pretty-printed.
func (m *Manager) Manifest(id string) (string, error) {
	e, ok := m.get(id)
	if !ok {
		return "", core.ValidationError("That tool isn't added any more", nil)
	}
	b, err := m.readManifest(e.reg)
	if err != nil {
		return "", core.ValidationError(err.Error(), nil)
	}
	var out bytes.Buffer
	if err := json.Indent(&out, b, "", "  "); err != nil {
		return string(b), nil
	}
	return out.String(), nil
}

// OpenFolder shows the tool folder.
func (m *Manager) OpenFolder(id string) error {
	e, ok := m.get(id)
	if !ok {
		return core.ValidationError("That tool isn't added any more", nil)
	}
	if m.d.OpenFolder == nil {
		return fmt.Errorf("open folder: not available")
	}
	return m.d.OpenFolder(e.reg.Dir)
}

// Launch opens the tool's own program (its launch command) with inputs,
// through core/proc.Launch. The command must be the one the user approved.
func (m *Manager) Launch(ctx context.Context, id string, inputs []string) error {
	e, err := m.fresh(id)
	if err != nil {
		return err
	}
	if e.m == nil {
		return core.ValidationError(e.err, nil)
	}
	switch {
	case !e.reg.Enabled:
		return core.ValidationError(e.m.Name+" is turned off", nil).WithHint("Turn it on in Settings → Outside tools")
	case !e.approved():
		return core.ValidationError("Approve "+e.m.Name+"'s command in Settings → Outside tools", nil)
	case len(e.m.Launch) == 0:
		return core.ValidationError(e.m.Name+" has no program to open", nil)
	case len(inputs) > outside.MaxInputsCap:
		return core.ValidationError("Too many files", nil)
	}
	if err := os.MkdirAll(e.dataDir, 0o755); err != nil {
		return fmt.Errorf("create the tool's data folder: %w", err)
	}
	v := e.vars()
	v.Inputs = inputs
	argv, err := expandArgv(e.m.Launch, v)
	if err != nil {
		return core.ValidationError("The launch command can't be used: "+err.Error(), nil)
	}
	if len(argv) == 0 || !filepath.IsAbs(argv[0]) {
		return core.ValidationError("The launch command must start with the full path of a program", nil)
	}
	cwd := ""
	if e.m.Cwd != "" {
		if cwd, err = expandWord(e.m.Cwd, v); err != nil {
			return core.ValidationError("The working folder can't be used: "+err.Error(), nil)
		}
	}
	if _, err := launchProc(ctx, proc.LaunchSpec{Path: argv[0], Args: argv[1:], Dir: cwd}); err != nil {
		var early *proc.ExitedEarlyError
		if errors.As(err, &early) {
			return core.Errorf(core.CodeInternal, "%s closed at once", e.m.Name)
		}
		return fmt.Errorf("open %s: %w", e.m.Name, err)
	}
	if m.d.NoteLaunch != nil {
		m.d.NoteLaunch(argv[0])
	}
	return nil
}
