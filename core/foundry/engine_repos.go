package foundry

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/par"
)

const scanFanOut = 6

var scanMu sync.Mutex

func samePath(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// DeriveAllow is the default allow list for a project (SPEC §4.2): its own
// test/build/lint commands, read-only git and the stack's read-only commands.
func DeriveAllow(p Project) []string {
	seen := map[string]bool{}
	var out []string
	add := func(s string) {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	for _, cmd := range [][]string{p.TestCmd, p.BuildCmd, p.LintCmd} {
		if len(cmd) > 0 {
			add("Bash(" + strings.Join(cmd, " ") + ":*)")
		}
	}
	for _, g := range []string{"git status", "git diff", "git log", "git show", "git ls-files", "git blame"} {
		add("Bash(" + g + ":*)")
	}
	for _, s := range p.Scan.Stack {
		switch s {
		case "go":
			add("Bash(go list:*)")
			add("Bash(go vet:*)")
		case "node", "npm":
			add("Bash(npm ls:*)")
		case "pnpm":
			add("Bash(pnpm ls:*)")
		case "python", "uv":
			add("Bash(uv run pytest:*)")
		case "rust":
			add("Bash(cargo check:*)")
		}
	}
	if out == nil {
		out = []string{}
	}
	return out
}

func (e *Engine) uniqueProjectID(name string) string {
	base := slugify(name, 40)
	if base == "" {
		base = "project"
	}
	id := base
	for n := 2; e.projs[id] != nil; n++ {
		id = fmt.Sprintf("%s-%d", base, n)
	}
	return id
}

// SetReposFolder chooses the folder and scans it.
func (e *Engine) SetReposFolder(ctx context.Context, path string) error {
	path = filepath.Clean(strings.TrimSpace(path))
	if path == "" || path == "." {
		return core.ValidationError("Choose a folder", map[string]string{"path": "Empty"})
	}
	if fi, err := os.Stat(path); err != nil || !fi.IsDir() {
		return core.ValidationError("That folder doesn't exist", map[string]string{"path": path})
	}
	if err := e.do(func() error {
		s := e.set()
		s.ReposFolder = path
		return e.putSettings(s)
	}); err != nil {
		return err
	}
	e.post(e.refreshDeps)
	return e.Rescan(ctx, "")
}

type scanned struct {
	path string
	scan Scan
	err  error
	gone bool
}

// Rescan scans every repo in the folder ("" ) or one project.
func (e *Engine) Rescan(ctx context.Context, projectID string) error {
	scanMu.Lock()
	defer scanMu.Unlock()
	type snap struct {
		root  string
		paths map[string]string // project ID → path
	}
	sn, err := doVal(e, func() (snap, error) {
		s := snap{root: e.set().ReposFolder, paths: map[string]string{}}
		for id, p := range e.projs {
			s.paths[id] = p.Path
		}
		return s, nil
	})
	if err != nil {
		return err
	}
	var paths []string
	full := projectID == ""
	if full {
		if sn.root == "" {
			return core.ValidationError("Choose your repos folder first", nil)
		}
		paths, err = e.o.Scanner.List(ctx, sn.root)
		if err != nil {
			return fmt.Errorf("listing the repos folder: %w", err)
		}
	} else {
		p, ok := sn.paths[projectID]
		if !ok {
			return notFound("Project " + projectID)
		}
		paths = []string{p}
	}
	results, err := par.Map(ctx, len(paths), scanFanOut, func(ctx context.Context, i int) (scanned, error) {
		r := scanned{path: paths[i]}
		if fi, err := os.Stat(paths[i]); err != nil || !fi.IsDir() {
			r.gone = true
			return r, nil
		}
		r.scan, r.err = e.o.Scanner.Scan(ctx, paths[i])
		return r, nil
	})
	if err != nil {
		return err
	}
	return e.do(func() error {
		changed := []string{}
		found := map[string]bool{}
		for _, r := range results {
			var p *Project
			for _, q := range e.projs {
				if samePath(q.Path, r.path) {
					p = q
				}
			}
			if r.gone {
				if p != nil && !p.Missing {
					e.markMissing(p)
					changed = append(changed, p.ID)
				}
				continue
			}
			if r.err != nil {
				e.logf("foundry: scanning %s: %v", r.path, r.err)
				if p == nil {
					continue
				}
				r.scan = p.Scan
			}
			found[filepath.Clean(r.path)] = true
			if p == nil {
				p = e.newProject(r.path, r.scan)
				e.projs[p.ID] = p
			} else {
				p.Scan, p.Missing = r.scan, false
			}
			p.UpdatedAt = e.nowMs()
			if err := e.o.Store.SaveProject(context.Background(), *p); err != nil {
				return fmt.Errorf("saving the project: %w", err)
			}
			if b, err := json.MarshalIndent(r.scan, "", "  "); err == nil {
				_ = writeFileAtomic(e.o.Paths.ScanFile(p.ID), b)
			}
			changed = append(changed, p.ID)
		}
		if full {
			for _, p := range e.projs {
				was := false
				for f := range found {
					if samePath(f, p.Path) {
						was = true
					}
				}
				if !was && !p.Missing {
					e.markMissing(p)
					changed = append(changed, p.ID)
				}
			}
		}
		if len(changed) > 0 {
			if full {
				changed = []string{"*"}
			}
			e.emitProjects(changed...)
		}
		return nil
	})
}

func (e *Engine) markMissing(p *Project) {
	p.Missing = true
	p.UpdatedAt = e.nowMs()
	_ = e.o.Store.SaveProject(context.Background(), *p)
	for _, st := range e.items {
		if st.it.ProjectID == p.ID && st.it.Stage.runs() && st.it.Stage != StageDeploying {
			e.pauseItem(st, "pause")
			e.save(st)
		}
	}
}

func (e *Engine) newProject(path string, sc Scan) *Project {
	name := filepath.Base(path)
	p := &Project{ID: e.uniqueProjectID(name), Name: name, Path: filepath.Clean(path), Scan: sc, Mode: ModeBypass,
		Parallel: 2, SpecInRepo: true, TestCmd: nz(sc.TestCmd), BuildCmd: nz(sc.BuildCmd), LintCmd: nz(sc.LintCmd),
		DevCmd: nz(sc.DevCmd), DeployCmd: []string{}}
	p.AllowBash = DeriveAllow(*p)
	return p
}

func nz(s []string) []string {
	if s == nil {
		return []string{}
	}
	return append([]string(nil), s...)
}

// Projects lists the projects.
func (e *Engine) Projects(ctx context.Context) ([]Project, error) {
	return e.o.Store.Projects(ctx)
}

var validModes = map[string]bool{ModeBypass: true, ModeAcceptEdits: true, ModeAuto: true}

func cleanArgv(a []string) []string {
	out := []string{}
	for _, s := range a {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// SaveProject stores your edits. Changing anything the approval covers disarms
// the project until it is armed again (SPEC §4.2).
func (e *Engine) SaveProject(ctx context.Context, p Project) (Project, error) {
	if !validModes[p.Mode] {
		return Project{}, core.ValidationError("Choose a permission mode", map[string]string{"mode": "Use bypassPermissions, acceptEdits or auto"})
	}
	if p.Parallel < 0 || p.Parallel > 8 {
		return Project{}, core.ValidationError("Parallel runs must be 1 to 8", map[string]string{"parallel": "Use 1 to 8"})
	}
	return doVal(e, func() (Project, error) {
		cur := e.projs[p.ID]
		if cur == nil {
			return Project{}, notFound("Project " + p.ID)
		}
		n := *cur
		n.Name = strings.TrimSpace(p.Name)
		if n.Name == "" {
			n.Name = cur.Name
		}
		n.Mode = p.Mode
		n.TestCmd, n.BuildCmd, n.LintCmd = cleanArgv(p.TestCmd), cleanArgv(p.BuildCmd), cleanArgv(p.LintCmd)
		n.DevCmd, n.DeployCmd, n.AllowBash = cleanArgv(p.DevCmd), cleanArgv(p.DeployCmd), cleanArgv(p.AllowBash)
		n.Models = StageModels{Models: orEmptyS(p.Models.Models), Efforts: orEmptyS(p.Models.Efforts), Caps: orEmptyF(p.Models.Caps)}
		n.Parallel = p.Parallel
		if n.Parallel == 0 {
			n.Parallel = 2
		}
		n.SpecInRepo, n.Hidden = p.SpecInRepo, p.Hidden
		if n.Armed && ApprovalHash(n) != cur.Approval {
			n.Armed, n.Approval = false, ""
		}
		n.UpdatedAt = e.nowMs()
		if err := e.o.Store.SaveProject(ctx, n); err != nil {
			return Project{}, err
		}
		*cur = n
		e.emitProjects(n.ID)
		e.stopDisarmed(cur)
		return n, nil
	})
}

func orEmptyS(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

func orEmptyF(m map[string]float64) map[string]float64 {
	if m == nil {
		return map[string]float64{}
	}
	return m
}

// stopDisarmed pauses the items running in a project that was disarmed.
func (e *Engine) stopDisarmed(p *Project) {
	if p.Armed {
		return
	}
	for _, st := range e.items {
		if st.it.ProjectID == p.ID && st.cur != nil && st.it.Stage != StageDeploying {
			e.pauseItem(st, "pause")
			e.save(st)
		}
	}
}

// Arm approves the project's exact commands and mode (SPEC §0.2).
func (e *Engine) Arm(ctx context.Context, id, approval string) (Project, error) {
	return doVal(e, func() (Project, error) {
		p := e.projs[id]
		if p == nil {
			return Project{}, notFound("Project " + id)
		}
		switch {
		case p.Missing:
			return Project{}, core.ValidationError("The project's folder is missing", nil)
		case !p.Scan.IsGit:
			return Project{}, core.ValidationError("Initialise git in this folder first", nil)
		case approval == "" || approval != ApprovalHash(*p):
			return Project{}, core.ValidationError("The project changed since you looked at it", map[string]string{"approval": "Review it again"})
		}
		p.Armed, p.Approval, p.UpdatedAt = true, approval, e.nowMs()
		if err := e.o.Store.SaveProject(ctx, *p); err != nil {
			return Project{}, err
		}
		e.emitProjects(p.ID)
		return *p, nil
	})
}

func (e *Engine) Disarm(ctx context.Context, id string) (Project, error) {
	return doVal(e, func() (Project, error) {
		p := e.projs[id]
		if p == nil {
			return Project{}, notFound("Project " + id)
		}
		p.Armed, p.Approval, p.UpdatedAt = false, "", e.nowMs()
		if err := e.o.Store.SaveProject(ctx, *p); err != nil {
			return Project{}, err
		}
		e.stopDisarmed(p)
		e.emitProjects(p.ID)
		return *p, nil
	})
}

// InitGit runs git init in a folder that isn't a repo, then rescans it.
func (e *Engine) InitGit(ctx context.Context, id string) (Project, error) {
	path, err := doVal(e, func() (string, error) {
		p := e.projs[id]
		if p == nil {
			return "", notFound("Project " + id)
		}
		if p.Scan.IsGit {
			return "", core.ValidationError("This folder is already a git repo", nil)
		}
		return p.Path, nil
	})
	if err != nil {
		return Project{}, err
	}
	if err := e.o.Git.Init(ctx, path); err != nil {
		return Project{}, fmt.Errorf("running git init: %w", err)
	}
	if err := e.Rescan(ctx, id); err != nil {
		return Project{}, err
	}
	return doVal(e, func() (Project, error) {
		if p := e.projs[id]; p != nil {
			return *p, nil
		}
		return Project{}, notFound("Project " + id)
	})
}

// refreshDeps checks, off the loop, whether Claude Code and git are there.
func (e *Engine) refreshDeps() {
	if e.depsBusy {
		return
	}
	e.depsBusy = true
	claude, git := e.o.ClaudePath, e.o.GitOK
	go func() {
		c, g := true, true
		if claude != nil {
			c = claude() != ""
		}
		if git != nil {
			g = git()
		}
		e.post(func() {
			e.depsBusy = false
			e.depsKnown, e.claudeOK, e.gitOK, e.depsAt = true, c, g, e.now()
		})
	}()
}
