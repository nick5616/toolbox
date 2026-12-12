package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/foundry/agent"
	"toolbox/core/foundry/brief"
	"toolbox/core/foundry/claims"
	"toolbox/core/foundry/cmdrun"
	gitfd "toolbox/core/foundry/git"
	"toolbox/core/foundry/prompt"
	"toolbox/core/foundry/scan"
	"toolbox/core/proc"
	"toolbox/core/store"
	foundrymod "toolbox/modules/foundry"
)

// envFakeAgent makes Foundry use the scripted fake agent (sandbox QA only:
// it is ignored unless the run is sandboxed).
const envFakeAgent = "TOOLBOX_FOUNDRY_FAKE_AGENT"

// foundryWiring is what main keeps of Foundry (Phase 26).
type foundryWiring struct {
	svc   *foundrymod.Service
	eng   *foundry.Engine
	terms *foundrymod.TerminalManager
}

// newFoundry builds the engine, registers Foundry's modules and builds its
// service. Nothing slow runs here: the engine starts in the chores.
func newFoundry(reg *core.Registry, db *store.DB, paths core.Paths, em core.Emitter, sandboxed bool) (*foundryWiring, error) {
	fp := foundry.Paths{Root: filepath.Join(paths.SupportDir, "foundry")}
	settings := db.FoundrySettings()
	claude := &claudeLocator{settings: settings}

	var runner agent.Runner = &lazyClaude{loc: claude}
	if sandboxed && os.Getenv(envFakeAgent) == "1" {
		runner = agent.NewFake(os.Getenv("TOOLBOX_FOUNDRY_FAKE_SCRIPTS"))
		claude.fake = true
		slog.Info("foundry: fake agent (sandbox)")
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("foundry hook: %w", err)
	}
	gitc := gitfd.NewClient("")
	eng := foundry.New(foundry.Options{
		Store:       db.FoundryStore(),
		Runner:      runner,
		Scanner:     scan.NewWith(gitc),
		Briefer:     brief.NewWith(gitc),
		Git:         gitc,
		Claims:      claims.New(fp.ClaimsDir()),
		Prompts:     prompt.New(),
		Commands:    cmdrun.New(),
		Secrets:     foundry.FileSecrets{Path: fp.APIKeyFile()},
		Emitter:     em,
		Settings:    settings,
		Paths:       fp,
		HookCommand: []string{exe, foundry.HookArg},
		TmpDir:      paths.TmpDir,
		ClaudePath:  claude.Path,
		GitOK: func() bool {
			_, err := gitfd.Find()
			return err == nil
		},
	})
	if _, err := foundrymod.Register(reg, eng); err != nil {
		return nil, fmt.Errorf("register foundry: %w", err)
	}
	terms := foundrymod.NewTerminals(em, proc.Launch, foundrymod.WithTmpDir(paths.TmpDir))
	svc := foundrymod.WithOpener(foundrymod.NewService(eng, terms, foundryDialogs{}), foundryOpener{})
	return &foundryWiring{svc: svc, eng: eng, terms: terms}, nil
}

// Start starts the engine (from the start-up chores: it reads the DB and
// recovers interrupted runs).
func (w *foundryWiring) Start(ctx context.Context) {
	if err := w.eng.Start(ctx); err != nil {
		slog.Warn("foundry", "err", err)
	}
}

// Stop interrupts runs cleanly (they resume at the next start) and closes
// every terminal.
func (w *foundryWiring) Stop() {
	w.eng.Stop()
	w.terms.CloseAll()
}

// claudeLocator finds the Claude Code CLI: the configured path, else PATH and
// the usual install folders. Read-only; never runs it.
type claudeLocator struct {
	settings foundry.SettingsStore
	fake     bool
	mu       sync.Mutex
}

// Path is the CLI's absolute path, "" when it isn't installed. The fake agent
// needs no CLI.
func (c *claudeLocator) Path() string {
	if c.fake {
		return "fake-agent"
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	configured := ""
	if s, err := c.settings.Load(); err == nil {
		configured = s.ClaudePath
	}
	p, err := agent.Find(configured, exec.LookPath)
	if err != nil {
		return ""
	}
	return p
}

// lazyClaude resolves the CLI at each run, so installing Claude Code or
// changing its path in Settings needs no restart.
type lazyClaude struct{ loc *claudeLocator }

func (l *lazyClaude) runner() (agent.Runner, error) {
	p := l.loc.Path()
	if p == "" {
		return nil, agent.ErrNotFound
	}
	return agent.NewClaudeCode(p), nil
}

func (l *lazyClaude) Start(ctx context.Context, s agent.Spec) (agent.Run, error) {
	r, err := l.runner()
	if err != nil {
		return nil, err
	}
	return r.Start(ctx, s)
}

func (l *lazyClaude) InteractiveArgs(s agent.Spec) ([]string, []string, error) {
	r, err := l.runner()
	if err != nil {
		return nil, nil, err
	}
	return r.InteractiveArgs(s)
}

// foundryDialogs are Foundry's native dialogs (modules never import Wails).
type foundryDialogs struct{}

func (foundryDialogs) PickFolder(title string) (string, error) {
	p, err := application.Get().Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		CanChooseDirectories: true, CanChooseFiles: false, CanCreateDirectories: false,
		Title: title, ButtonText: "Choose",
	}).PromptForSingleSelection()
	if err != nil {
		return "", fmt.Errorf("folder dialog: %w", err)
	}
	return p, nil
}

func (foundryDialogs) SaveFile(title, name string) (string, error) {
	p, err := application.Get().Dialog.SaveFileWithOptions(&application.SaveFileDialogOptions{
		CanCreateDirectories: true, Title: title, Filename: name, ButtonText: "Save",
	}).PromptForSingleSelection()
	if err != nil {
		return "", fmt.Errorf("save dialog: %w", err)
	}
	return p, nil
}

// foundryOpener opens repo files the user clicked (Changes tab).
type foundryOpener struct{}

func (foundryOpener) OpenPath(path string) error {
	return application.Get().Browser.OpenFile(path)
}

func (foundryOpener) RevealPath(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path)).WithCause(err)
	}
	return application.Get().Env.OpenFileManager(path, !info.IsDir())
}
