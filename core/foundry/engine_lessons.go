package foundry

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// lessonCap is how many accepted lessons one scope may hold (SPEC §10.2).
const lessonCap = 30

var lessonMu, propMu sync.Mutex

func (e *Engine) readLessons() ([]Lesson, error) {
	lessonMu.Lock()
	defer lessonMu.Unlock()
	return e.readLessonsLocked()
}

func (e *Engine) readLessonsLocked() ([]Lesson, error) {
	b, err := os.ReadFile(e.o.Paths.LessonsFile())
	if errors.Is(err, os.ErrNotExist) {
		return []Lesson{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading lessons: %w", err)
	}
	var ls []Lesson
	if err := json.Unmarshal(b, &ls); err != nil {
		return nil, fmt.Errorf("reading lessons: %w", err)
	}
	if ls == nil {
		ls = []Lesson{}
	}
	e.countProposed(ls)
	return ls, nil
}

func (e *Engine) countProposed(ls []Lesson) {
	n := int32(0)
	for _, l := range ls {
		if l.Status == "proposed" {
			n++
		}
	}
	e.proposed.Store(n)
}

func (e *Engine) writeLessonsLocked(ls []Lesson) error {
	b, _ := json.MarshalIndent(ls, "", "  ")
	if err := writeFileAtomic(e.o.Paths.LessonsFile(), b); err != nil {
		return fmt.Errorf("saving lessons: %w", err)
	}
	e.countProposed(ls)
	return nil
}

func lessonOrder(s string) int {
	switch s {
	case "proposed":
		return 0
	case "accepted":
		return 1
	}
	return 2
}

// Lessons lists every lesson: proposals first, then accepted, then dismissed.
func (e *Engine) Lessons(ctx context.Context) ([]Lesson, error) {
	ls, err := e.readLessons()
	if err != nil {
		return nil, err
	}
	sort.SliceStable(ls, func(i, j int) bool {
		if a, b := lessonOrder(ls[i].Status), lessonOrder(ls[j].Status); a != b {
			return a < b
		}
		return ls[i].CreatedAt < ls[j].CreatedAt
	})
	return ls, nil
}

func lessonScopeKey(l Lesson) string {
	if l.Scope == "project" {
		return "project:" + l.ProjectID
	}
	return "global"
}

// DecideLesson accepts, dismisses or edits a lesson. A non-empty text replaces
// the lesson's text.
func (e *Engine) DecideLesson(ctx context.Context, id, status, text string) error {
	switch status {
	case "accepted", "dismissed", "proposed":
	default:
		return core.ValidationError("Use accepted or dismissed", map[string]string{"status": status})
	}
	lessonMu.Lock()
	defer lessonMu.Unlock()
	ls, err := e.readLessonsLocked()
	if err != nil {
		return err
	}
	idx := -1
	for i := range ls {
		if ls[i].ID == id {
			idx = i
		}
	}
	if idx < 0 {
		return core.Errorf(core.CodeNotFound, "That lesson doesn't exist")
	}
	l := ls[idx]
	if strings.TrimSpace(text) != "" {
		l.Text = strings.TrimSpace(text)
	}
	if status == "accepted" && l.Status != "accepted" {
		n := 0
		for i, o := range ls {
			if i != idx && o.Status == "accepted" && lessonScopeKey(o) == lessonScopeKey(l) {
				n++
			}
		}
		if n >= lessonCap {
			return core.ValidationError(fmt.Sprintf("You already have %d lessons here", lessonCap),
				map[string]string{"status": "Dismiss an older lesson first"})
		}
	}
	l.Status = status
	ls[idx] = l
	if err := e.writeLessonsLocked(ls); err != nil {
		return err
	}
	e.post(func() { e.publishStatus() })
	return nil
}

// acceptedLessons are the lessons a brief for project carries.
func (e *Engine) acceptedLessons(projectID string) []Lesson {
	ls, _ := e.readLessons()
	out := []Lesson{}
	for _, l := range ls {
		if l.Status != "accepted" {
			continue
		}
		if l.Scope == "global" || l.ProjectID == projectID {
			out = append(out, l)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	return out
}

func lessonsHash(ls []Lesson) string {
	if len(ls) == 0 {
		return ""
	}
	parts := make([]string, len(ls))
	for i, l := range ls {
		parts[i] = l.ID + ":" + l.Text
	}
	return PlaybookHash(map[string]string{"l": strings.Join(parts, "\n")})[:8]
}

// addProposedLessons stores a retro's lessons (≤ 3, no duplicates).
func (e *Engine) addProposedLessons(it Item, rr RetroResult) {
	lessonMu.Lock()
	defer lessonMu.Unlock()
	ls, err := e.readLessonsLocked()
	if err != nil {
		e.logf("foundry: %v", err)
		return
	}
	seen := map[string]bool{}
	for _, l := range ls {
		seen[lessonScopeKey(l)+"|"+strings.ToLower(strings.TrimSpace(l.Text))] = true
	}
	added := 0
	for _, n := range rr.Lessons {
		text := strings.TrimSpace(n.Text)
		if text == "" || added >= 3 {
			continue
		}
		l := Lesson{ID: "L-" + e.idGen(), Scope: "global", Text: text, Evidence: strings.TrimSpace(n.Evidence),
			ItemID: it.ID, Status: "proposed", CreatedAt: e.nowMs()}
		if n.Scope == "project" {
			l.Scope, l.ProjectID = "project", it.ProjectID
		}
		key := lessonScopeKey(l) + "|" + strings.ToLower(text)
		if seen[key] {
			continue
		}
		seen[key] = true
		ls = append(ls, l)
		added++
	}
	if added > 0 {
		if err := e.writeLessonsLocked(ls); err != nil {
			e.logf("foundry: %v", err)
		}
	}
}

// ---- retro runs ----

// queueRetro asks for a retro of an item (after done, a send-back or stuck).
func (e *Engine) queueRetro(st *itemState, trigger string, tickets []Ticket, notes []ReviewNote, broken []ManualTest) {
	e.retros = append(e.retros, retroReq{itemID: st.it.ID, trigger: trigger, tickets: tickets, notes: notes, broken: broken})
}

// ---- scout and proposals ----

type proposalsFile struct {
	Proposals   []Proposal `json:"proposals"`
	LastScoutAt int64      `json:"lastScoutAt"`
}

func (e *Engine) readProposalsLocked() proposalsFile {
	var pf proposalsFile
	if b, err := os.ReadFile(e.o.Paths.ProposalsFile()); err == nil {
		_ = json.Unmarshal(b, &pf)
	}
	if pf.Proposals == nil {
		pf.Proposals = []Proposal{}
	}
	return pf
}

func (e *Engine) writeProposalsLocked(pf proposalsFile) error {
	b, _ := json.MarshalIndent(pf, "", "  ")
	if err := writeFileAtomic(e.o.Paths.ProposalsFile(), b); err != nil {
		return fmt.Errorf("saving proposals: %w", err)
	}
	return nil
}

// Proposals lists the scout's proposals, newest first.
func (e *Engine) Proposals(ctx context.Context) ([]Proposal, error) {
	propMu.Lock()
	defer propMu.Unlock()
	pf := e.readProposalsLocked()
	sort.SliceStable(pf.Proposals, func(i, j int) bool { return pf.Proposals[i].CreatedAt > pf.Proposals[j].CreatedAt })
	return pf.Proposals, nil
}

// DecideProposal accepts or dismisses a proposal. Accepting one that carries a
// playbook file writes it as a new playbook version.
func (e *Engine) DecideProposal(ctx context.Context, id, status string) error {
	if status != "accepted" && status != "dismissed" {
		return core.ValidationError("Use accepted or dismissed", map[string]string{"status": status})
	}
	propMu.Lock()
	defer propMu.Unlock()
	pf := e.readProposalsLocked()
	idx := -1
	for i := range pf.Proposals {
		if pf.Proposals[i].ID == id {
			idx = i
		}
	}
	if idx < 0 {
		return core.Errorf(core.CodeNotFound, "That proposal doesn't exist")
	}
	p := pf.Proposals[idx]
	if status == "accepted" && p.Status != "accepted" && p.File != "" && !p.NeedsApp {
		if _, err := e.savePlaybook(p.File, p.Change, "Scout: "+p.Title); err != nil {
			return err
		}
	}
	p.Status = status
	pf.Proposals[idx] = p
	return e.writeProposalsLocked(pf)
}

// StartScout starts a scout run now and returns its run ID.
func (e *Engine) StartScout(ctx context.Context) (string, error) {
	return doVal(e, func() (string, error) { return e.startScout() })
}

func (e *Engine) startScout() (string, error) {
	if e.scoutRun != "" {
		return "", core.ValidationError("A scout is already running", nil)
	}
	if e.depsKnown && !e.claudeOK {
		return "", core.ErrDependencyMissing("Claude Code", "Install Claude Code, then sign in once in a terminal: claude")
	}
	if hit, text := e.budgetBlock(nil); hit != "" {
		return "", core.ValidationError(text, nil)
	}
	if e.currentBilling() == BillingAPI && e.apiKey() == "" {
		return "", core.ValidationError(e.restingText(), nil)
	}
	dir := e.set().ReposFolder
	if dir == "" {
		dir = e.o.Paths.Root
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("preparing the scout's folder: %w", err)
	}
	propMu.Lock()
	pf := e.readProposalsLocked()
	pf.LastScoutAt = e.nowMs()
	_ = e.writeProposalsLocked(pf)
	propMu.Unlock()
	ar := e.startAgentRun(nil, startReq{kind: agent.KindScout, proj: Project{Path: dir}, dir: dir,
		in: PromptInput{Ledger: e.ledgerSummary()}})
	if ar == nil {
		return "", core.ValidationError("Foundry can't start the scout right now", nil)
	}
	e.scoutRun = ar.id
	return ar.id, nil
}

func (e *Engine) tickScout() {
	s := e.set()
	if e.scoutRun != "" || s.Paused || !e.depsKnown || !e.claudeOK {
		return
	}
	var every time.Duration
	switch s.Scout {
	case "weekly":
		every = 7 * 24 * time.Hour
	case "monthly":
		every = 30 * 24 * time.Hour
	default:
		return
	}
	propMu.Lock()
	last := e.readProposalsLocked().LastScoutAt
	propMu.Unlock()
	if last != 0 && e.now().Sub(time.UnixMilli(last)) < every {
		return
	}
	if _, err := e.startScout(); err != nil {
		e.logf("foundry: scheduled scout: %v", err)
	}
}

// addProposals stores a scout's proposals.
func (e *Engine) addProposals(runID string, sr ScoutResult) {
	propMu.Lock()
	defer propMu.Unlock()
	pf := e.readProposalsLocked()
	for _, p := range sr.Proposals {
		if strings.TrimSpace(p.Title) == "" {
			continue
		}
		src := p.Sources
		if src == nil {
			src = []Source{}
		}
		pf.Proposals = append(pf.Proposals, Proposal{ID: "P-" + e.idGen(), Title: p.Title, File: p.File, Change: p.Change,
			Why: p.Why, Effect: p.Effect, Sources: src, Status: "proposed", NeedsApp: p.NeedsApp, RunID: runID, CreatedAt: e.nowMs()})
	}
	if err := e.writeProposalsLocked(pf); err != nil {
		e.logf("foundry: %v", err)
	}
}
