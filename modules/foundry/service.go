package foundry

import (
	"context"
	"encoding/base64"
	"errors"

	"toolbox/core"
	"toolbox/core/foundry"
)

// Terminals runs interactive terminals (pty.go, F4): Take the wheel and
// project shells. Output goes out as foundry:pty events.
type Terminals interface {
	Open(argv, env []string, dir string, cols, rows int) (string, error) // pty ID
	Write(id string, data []byte) error
	Resize(id string, cols, rows int) error
	Close(id string) error
	// OpenSystem opens argv in the OS terminal app (Windows Terminal / Terminal.app) via proc.Launch.
	OpenSystem(argv, env []string, dir string) error
	// Shell is the user's shell argv (PowerShell / $SHELL).
	Shell() []string
}

// Dialogs are the native dialogs the service needs (wired in main).
type Dialogs interface {
	PickFolder(title string) (string, error) // "" = cancelled
	SaveFile(title, name string) (string, error)
}

// Service is FoundryService: a thin pass-through over the engine (SPEC §12.2).
type Service struct {
	f    foundry.Factory
	term Terminals
	dlg  Dialogs
	open Opener
}

// NewService builds the service.
func NewService(f foundry.Factory, term Terminals, dlg Dialogs) *Service {
	return &Service{f: f, term: term, dlg: dlg}
}

var errNotReady = core.ValidationError("Foundry isn't ready yet", nil)

func bg() context.Context { return context.Background() }

func (s *Service) ok() error {
	if s.f == nil {
		return errNotReady
	}
	return nil
}

// Status is the factory at a glance (also pushed as foundry:status).
func (s *Service) Status() foundry.Status {
	if s.f == nil {
		return foundry.Status{Problem: "Foundry isn't ready yet"}
	}
	return s.f.Status()
}

// Settings returns the settings.
func (s *Service) Settings() foundry.Settings {
	if s.f == nil {
		return foundry.DefaultSettings()
	}
	return s.f.Settings()
}

// SaveSettings stores the settings.
func (s *Service) SaveSettings(v foundry.Settings) (foundry.Settings, error) {
	if err := s.ok(); err != nil {
		return v, err
	}
	return s.f.SaveSettings(v)
}

// SetAPIKey stores the overflow API key ("" removes it). The key is never returned.
func (s *Service) SetAPIKey(key string) (foundry.Settings, error) {
	if err := s.ok(); err != nil {
		return foundry.Settings{}, err
	}
	return s.f.SetAPIKey(key)
}

// ChooseReposFolder asks for the repos folder and scans it. "" = cancelled.
func (s *Service) ChooseReposFolder() (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	if s.dlg == nil {
		return "", errNotReady
	}
	p, err := s.dlg.PickFolder("Choose your repos folder")
	if err != nil || p == "" {
		return "", err
	}
	return p, s.f.SetReposFolder(bg(), p)
}

// SetReposFolder sets the repos folder without a dialog (tests, QA).
func (s *Service) SetReposFolder(path string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.SetReposFolder(bg(), path)
}

// Rescan rescans one project ("" = all).
func (s *Service) Rescan(projectID string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Rescan(bg(), projectID)
}

// Projects lists projects.
func (s *Service) Projects() ([]foundry.Project, error) {
	if err := s.ok(); err != nil {
		return []foundry.Project{}, err
	}
	return s.f.Projects(bg())
}

// SaveProject saves project settings (armed fields changed → disarmed).
func (s *Service) SaveProject(p foundry.Project) (foundry.Project, error) {
	if err := s.ok(); err != nil {
		return p, err
	}
	return s.f.SaveProject(bg(), p)
}

// ApprovalHash is the hash the arm sheet confirms.
func (s *Service) ApprovalHash(p foundry.Project) string { return foundry.ApprovalHash(p) }

// ArmProject arms a project after the person saw exactly what approval covers.
func (s *Service) ArmProject(id, approval string) (foundry.Project, error) {
	if err := s.ok(); err != nil {
		return foundry.Project{}, err
	}
	return s.f.Arm(bg(), id, approval)
}

// DisarmProject disarms a project.
func (s *Service) DisarmProject(id string) (foundry.Project, error) {
	if err := s.ok(); err != nil {
		return foundry.Project{}, err
	}
	return s.f.Disarm(bg(), id)
}

// InitGit runs git init in a project that isn't a repo.
func (s *Service) InitGit(id string) (foundry.Project, error) {
	if err := s.ok(); err != nil {
		return foundry.Project{}, err
	}
	return s.f.InitGit(bg(), id)
}

// Items lists items.
func (s *Service) Items(f foundry.ItemFilter) ([]foundry.Item, error) {
	if err := s.ok(); err != nil {
		return []foundry.Item{}, err
	}
	return s.f.Items(bg(), f)
}

// Item returns one item.
func (s *Service) Item(id string) (foundry.Item, error) {
	if err := s.ok(); err != nil {
		return foundry.Item{}, err
	}
	return s.f.Item(bg(), id)
}

// AddItems queues requests.
func (s *Service) AddItems(in []foundry.NewItem) ([]foundry.Item, error) {
	if err := s.ok(); err != nil {
		return []foundry.Item{}, err
	}
	return s.f.AddItems(bg(), in)
}

// SetPriority moves an item in the queue.
func (s *Service) SetPriority(id string, priority float64) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.SetPriority(bg(), id, priority)
}

// SetQuick toggles Quick (before speccing).
func (s *Service) SetQuick(id string, quick bool) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.SetQuick(bg(), id, quick)
}

// ApproveSpec approves a spec version.
func (s *Service) ApproveSpec(id string, version int) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.ApproveSpec(bg(), id, version)
}

// SendBackSpec sends a spec back with notes.
func (s *Service) SendBackSpec(id string, notes []foundry.ReviewNote) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.SendBackSpec(bg(), id, notes)
}

// SaveSpecEdit stores your edit of the spec as a new version.
func (s *Service) SaveSpecEdit(id, markdown string, acceptance []foundry.Criterion, tests []foundry.ManualTest) (foundry.Item, error) {
	if err := s.ok(); err != nil {
		return foundry.Item{}, err
	}
	return s.f.SaveSpecEdit(bg(), id, markdown, acceptance, tests)
}

// SpecVersions lists every spec version of an item, oldest first.
func (s *Service) SpecVersions(id string) ([]foundry.Spec, error) {
	if err := s.ok(); err != nil {
		return []foundry.Spec{}, err
	}
	return s.f.SpecVersions(bg(), id)
}

// ExportSpec saves a spec version's markdown where the person chooses. "" = cancelled.
func (s *Service) ExportSpec(id string, version int) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	vs, err := s.f.SpecVersions(bg(), id)
	if err != nil {
		return "", err
	}
	for _, v := range vs {
		if v.Version == version {
			if s.dlg == nil {
				return "", errNotReady
			}
			dest, err := s.dlg.SaveFile("Save the spec", id+" "+safeName(v.Title)+".md")
			if err != nil || dest == "" {
				return "", err
			}
			return dest, writeText(dest, v.Markdown)
		}
	}
	return "", core.ValidationError("That spec version doesn't exist", nil)
}

// MarkCheck records a manual test result.
func (s *Service) MarkCheck(id, checkID, result, note string) (foundry.Item, error) {
	if err := s.ok(); err != nil {
		return foundry.Item{}, err
	}
	return s.f.MarkCheck(bg(), id, checkID, result, note)
}

// AttachShot attaches a pasted PNG (base64) to a check.
func (s *Service) AttachShot(id, checkID, pngBase64 string) (foundry.Item, error) {
	if err := s.ok(); err != nil {
		return foundry.Item{}, err
	}
	b, err := base64.StdEncoding.DecodeString(pngBase64)
	if err != nil {
		return foundry.Item{}, core.ValidationError("That picture couldn't be read", nil)
	}
	return s.f.AttachShot(bg(), id, checkID, b)
}

// ApproveCheck approves your check (every card marked).
func (s *Service) ApproveCheck(id string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.ApproveCheck(bg(), id)
}

// SendBackCheck sends the build back with the broken cards and a note.
func (s *Service) SendBackCheck(id, note string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.SendBackCheck(bg(), id, note)
}

// Deploy deploys ready items (anyway = don't wait for the project to settle).
func (s *Service) Deploy(ids []string, anyway bool) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Deploy(bg(), ids, anyway)
}

// MarkDone ends a ready item without deploying.
func (s *Service) MarkDone(id string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.MarkDone(bg(), id)
}

// Pause pauses an item.
func (s *Service) Pause(id string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Pause(bg(), id)
}

// Resume resumes a paused or stuck item.
func (s *Service) Resume(id string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Resume(bg(), id)
}

// PauseFactory pauses or resumes the whole factory.
func (s *Service) PauseFactory(paused bool) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.PauseFactory(paused)
}

// Abandon abandons an item.
func (s *Service) Abandon(id string, o foundry.AbandonOptions) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Abandon(bg(), id, o)
}

// Retry retries a stuck item's stage.
func (s *Service) Retry(id string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.Retry(bg(), id)
}

// Changes returns an item's commits and diffs.
func (s *Service) Changes(id string) (foundry.Change, error) {
	if err := s.ok(); err != nil {
		return foundry.Change{}, err
	}
	return s.f.Changes(bg(), id)
}

// Runs lists an item's runs, oldest first.
func (s *Service) Runs(itemID string) ([]foundry.RunRecord, error) {
	if err := s.ok(); err != nil {
		return []foundry.RunRecord{}, err
	}
	return s.f.Runs(bg(), itemID)
}

// Transcript pages a run's transcript.
func (s *Service) Transcript(runID string, offset, limit int) (foundry.TranscriptPage, error) {
	if err := s.ok(); err != nil {
		return foundry.TranscriptPage{}, err
	}
	return s.f.Transcript(runID, offset, limit)
}

// TermBacklog returns a run's rendered terminal from an offset.
func (s *Service) TermBacklog(runID string, from int64) (foundry.TermBacklog, error) {
	if err := s.ok(); err != nil {
		return foundry.TermBacklog{}, err
	}
	return s.f.TermBacklog(runID, from)
}

// CancelRun cancels one run (the item goes stuck; Retry resumes it).
func (s *Service) CancelRun(runID string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.CancelRun(runID)
}

// TakeWheel pauses the item and opens its session interactively in a PTY.
func (s *Service) TakeWheel(itemID string, cols, rows int) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	if s.term == nil {
		return "", errNotReady
	}
	argv, env, dir, err := s.f.WheelCommand(bg(), itemID)
	if err != nil {
		return "", err
	}
	return s.term.Open(argv, env, dir, cols, rows)
}

// HandBack resumes the item after Take the wheel.
func (s *Service) HandBack(itemID string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.HandBack(bg(), itemID)
}

// OpenInSystemTerminal opens the item's session in the OS terminal app.
func (s *Service) OpenInSystemTerminal(itemID string) error {
	if err := s.ok(); err != nil {
		return err
	}
	if s.term == nil {
		return errNotReady
	}
	argv, env, dir, err := s.f.WheelCommand(bg(), itemID)
	if err != nil {
		return err
	}
	return s.term.OpenSystem(argv, env, dir)
}

// OpenShell opens the user's shell in a project folder, in a PTY.
func (s *Service) OpenShell(projectID string, cols, rows int) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	if s.term == nil {
		return "", errNotReady
	}
	ps, err := s.f.Projects(bg())
	if err != nil {
		return "", err
	}
	for _, p := range ps {
		if p.ID == projectID {
			return s.term.Open(s.term.Shell(), nil, p.Path, cols, rows)
		}
	}
	return "", core.ValidationError("That project doesn't exist", nil)
}

// PtyWrite sends keys (base64) to a PTY.
func (s *Service) PtyWrite(ptyID, dataBase64 string) error {
	if s.term == nil {
		return errNotReady
	}
	b, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return errors.New("bad terminal input")
	}
	return s.term.Write(ptyID, b)
}

// PtyResize resizes a PTY.
func (s *Service) PtyResize(ptyID string, cols, rows int) error {
	if s.term == nil {
		return errNotReady
	}
	return s.term.Resize(ptyID, cols, rows)
}

// PtyClose closes a PTY.
func (s *Service) PtyClose(ptyID string) error {
	if s.term == nil {
		return errNotReady
	}
	return s.term.Close(ptyID)
}

// Ledger answers a ledger query.
func (s *Service) Ledger(q foundry.LedgerQuery) (foundry.Ledger, error) {
	if err := s.ok(); err != nil {
		return foundry.Ledger{Rows: []foundry.LedgerRow{}}, err
	}
	return s.f.Ledger(bg(), q)
}

// ExportLedgerCSV saves a ledger answer as CSV where the person chooses. "" = cancelled.
func (s *Service) ExportLedgerCSV(q foundry.LedgerQuery) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	l, err := s.f.Ledger(bg(), q)
	if err != nil {
		return "", err
	}
	if s.dlg == nil {
		return "", errNotReady
	}
	dest, err := s.dlg.SaveFile("Save the ledger", "Foundry ledger.csv")
	if err != nil || dest == "" {
		return "", err
	}
	return dest, writeText(dest, ledgerCSV(l))
}

// PlaybookState is the playbook files and version.
type PlaybookState struct {
	Files    []foundry.PlaybookFile    `json:"files"`
	Version  string                    `json:"version"`
	Versions []foundry.PlaybookVersion `json:"versions"`
}

// Playbook returns the effective playbook.
func (s *Service) Playbook() (PlaybookState, error) {
	if err := s.ok(); err != nil {
		return PlaybookState{Files: []foundry.PlaybookFile{}, Versions: []foundry.PlaybookVersion{}}, err
	}
	files, v, err := s.f.Playbook()
	if err != nil {
		return PlaybookState{}, err
	}
	vs, err := s.f.PlaybookVersions()
	if err != nil {
		return PlaybookState{}, err
	}
	return PlaybookState{Files: files, Version: v, Versions: vs}, nil
}

// SavePlaybookFile overrides one playbook file; returns the new version.
func (s *Service) SavePlaybookFile(name, content string) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	return s.f.SavePlaybookFile(name, content)
}

// ResetPlaybookFile drops an override; returns the new version.
func (s *Service) ResetPlaybookFile(name string) (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	return s.f.ResetPlaybookFile(name)
}

// Lessons lists lessons (proposed first).
func (s *Service) Lessons() ([]foundry.Lesson, error) {
	if err := s.ok(); err != nil {
		return []foundry.Lesson{}, err
	}
	return s.f.Lessons(bg())
}

// DecideLesson accepts (optionally with edited text) or dismisses a lesson.
func (s *Service) DecideLesson(id, status, text string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.DecideLesson(bg(), id, status, text)
}

// StartScout starts a Scout run; returns its run ID.
func (s *Service) StartScout() (string, error) {
	if err := s.ok(); err != nil {
		return "", err
	}
	return s.f.StartScout(bg())
}

// Proposals lists Scout proposals.
func (s *Service) Proposals() ([]foundry.Proposal, error) {
	if err := s.ok(); err != nil {
		return []foundry.Proposal{}, err
	}
	return s.f.Proposals(bg())
}

// DecideProposal accepts or dismisses a proposal.
func (s *Service) DecideProposal(id, status string) error {
	if err := s.ok(); err != nil {
		return err
	}
	return s.f.DecideProposal(bg(), id, status)
}

// QueueDefaults are the step defaults (keeps the option types in the bindings).
func (s *Service) QueueDefaults() JobOptions { return DefaultOptions() }

// DeployDefaults are the deploy step's defaults.
func (s *Service) DeployDefaults() DeployOptions { return DeployOptions{} }
