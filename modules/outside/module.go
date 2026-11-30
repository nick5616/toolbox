package outsidetool

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/outside"
)

var (
	_ core.Module    = (*Module)(nil)
	_ core.Chainable = (*Module)(nil)
)

// Module is one outside tool as a Toolbox module. It is an immutable
// snapshot: the manager gives the registry a new Module whenever the tool's
// status or manifest changes (Registry.Replace).
type Module struct {
	mgr *Manager
	id  string // the manifest id
	m   outside.Manifest
	// dir, adapterDir and dataDir are the tool folder and the folders under
	// <support>/outside-tools/<id>.
	dir, adapterDir, dataDir string
	desc                     core.Descriptor
}

// newModule snapshots e (which must have a valid manifest).
func newModule(mgr *Manager, e *entry) *Module {
	return &Module{mgr: mgr, id: e.reg.ID, m: *e.m, dir: e.reg.Dir, adapterDir: e.adapterDir, dataDir: e.dataDir, desc: e.descriptor()}
}

// Descriptor implements core.Module.
func (mod *Module) Descriptor() core.Descriptor { return mod.desc }

func (mod *Module) vars() outside.Vars {
	return outside.Vars{ToolDir: mod.dir, AdapterDir: mod.adapterDir, DataDir: mod.dataDir}
}

// approvalProblem is the error for a tool that can't run yet ("" when it can).
func (mod *Module) approvalProblem() error {
	e, ok := mod.mgr.get(mod.id)
	if !ok {
		return core.ValidationError(mod.m.Name+" isn't added any more", nil)
	}
	mod.mgr.mu.Lock()
	st, _, _ := e.status()
	mod.mgr.mu.Unlock()
	switch st {
	case core.OutsideNeedsApproval:
		return core.ValidationError("Approve "+mod.m.Name+"'s command in Settings → Outside tools", nil)
	case core.OutsideDisabled:
		return core.ValidationError(mod.m.Name+" is turned off", nil).WithHint("Turn it on in Settings → Outside tools")
	case outside.StatusInvalid:
		return core.ValidationError(mod.m.Name+"'s manifest isn't valid", nil)
	}
	return nil
}

// checkProblem returns the first failing check as a dependency error.
func (mod *Module) checkProblem(ctx context.Context, maxAge time.Duration) error {
	rs := mod.mgr.ensureChecks(ctx, mod.id, maxAge)
	if r, bad := outside.FirstProblem(rs); bad {
		return core.Errorf(core.CodeDependencyMissing, "%s", r.Message).WithHint(r.Hint)
	}
	return nil
}

// Validate implements core.Module.
func (mod *Module) Validate(inputs []string, options json.RawMessage) error {
	if mod.m.Kind == outside.KindLaunch {
		return core.ErrJobLess
	}
	if err := mod.approvalProblem(); err != nil {
		return err
	}
	if err := mod.checkInputs(inputs); err != nil {
		return err
	}
	if _, err := mod.m.DecodeOptions(options); err != nil {
		return err
	}
	return mod.checkProblem(mod.mgr.baseCtx(), checkFresh)
}

func (mod *Module) checkInputs(inputs []string) error {
	exts := mod.m.Accepts.Extensions
	if len(exts) == 0 {
		if len(inputs) > 0 {
			return core.ValidationError(mod.m.Name+" doesn't take files", nil)
		}
		return nil
	}
	if len(inputs) == 0 {
		return core.ValidationError("Add at least one file for "+mod.m.Name, nil)
	}
	if len(inputs) > mod.m.Accepts.MaxInputs {
		return core.ValidationError(fmt.Sprintf("%s takes at most %d files at once", mod.m.Name, mod.m.Accepts.MaxInputs), nil)
	}
	for _, in := range inputs {
		if ext := strings.ToLower(filepath.Ext(in)); !slices.Contains(exts, ext) {
			return core.ValidationError(fmt.Sprintf("%s can't take %q files", mod.m.Name, ext), nil)
		}
	}
	return nil
}

// Run implements core.Module.
func (mod *Module) Run(ctx context.Context, job *core.JobContext) error {
	if mod.m.Kind == outside.KindLaunch {
		return core.ErrJobLess
	}
	// The command that runs is the one the user approved: re-read the
	// manifest and compare, so an edit since start-up can't slip through.
	e, err := mod.mgr.fresh(mod.id)
	if err != nil {
		return err
	}
	if e.m == nil {
		return core.ValidationError(mod.m.Name+"'s manifest isn't valid: "+e.err, nil)
	}
	switch {
	case !e.reg.Enabled:
		return core.ValidationError(e.m.Name+" is turned off", nil).WithHint("Turn it on in Settings → Outside tools")
	case !e.approved():
		return core.ValidationError("Approve "+e.m.Name+"'s command in Settings → Outside tools", nil)
	}
	if err := mod.checkProblem(ctx, checkFreshRun); err != nil {
		return err
	}
	opts, err := e.m.DecodeOptions(job.Options)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(e.dataDir, 0o755); err != nil {
		return fmt.Errorf("create the tool's data folder: %w", err)
	}
	v := e.vars()
	v.TempDir, v.OutputDir, v.Inputs, v.Options = job.TempDir, job.OutputDir, job.Inputs, opts
	switch e.m.Kind {
	case outside.KindProtocol:
		_, err = runProtocol(ctx, *e.m, v, job)
	case outside.KindCommand:
		err = runCommand(ctx, *e.m, v, job)
	default:
		err = core.ErrJobLess
	}
	return err
}
