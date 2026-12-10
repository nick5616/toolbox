package foundry

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// Sub-phases of the verifying stage (SPEC §5.7, §7.2, §5.8). "" means the
// tests haven't started.
const (
	phaseTests      = "tests"
	phaseNeedVerify = "need-verify"
	phaseVerify     = "verify"
	phaseNeedCommit = "need-commit"
	phaseCommit     = "commit"
	phaseNeedCritic = "need-critic"
	phaseCritic     = "critic"
	phaseWaitOther  = "wait-other"
)

// setStage moves an item between stages and keeps the bookkeeping that goes
// with it (gate waits, Done time, claims).
func (e *Engine) setStage(st *itemState, to Stage) {
	it := st.it
	from := it.Stage
	if from == to {
		return
	}
	now := e.nowMs()
	if from.IsGate() && st.gateSince > 0 {
		e.count(it.ID, CountYouWaitMs, now-st.gateSince)
	}
	it.Stage = to
	st.phase = ""
	st.waitClaim, st.waitPre, st.waitSched, st.waitFile, st.waitHolder, st.waitItem = "", "", "", "", "", ""
	st.denials = map[string]int{}
	if to.IsGate() {
		st.gateSince = now
	}
	if to != StagePaused && to != StageStuck {
		it.PausedFrom = ""
		it.Problem = nil
	}
	if to == StageDone {
		it.DoneAt = now
		e.releaseClaims(st)
	}
	st.idleSince, st.released = time.Time{}, false
}

func (e *Engine) releaseClaims(st *itemState) {
	if e.o.Claims != nil {
		if p := e.projs[st.it.ProjectID]; p != nil {
			_ = e.o.Claims.ReleaseItem(p.ID, st.it.ID)
		}
	}
}

// stick makes an item stuck: it needs the person (SPEC §3.1).
func (e *Engine) stick(st *itemState, p *core.AppError) {
	it := st.it
	if st.cur != nil {
		st.cur.cancel("stuck")
	}
	e.releaseVerify(st)
	from := it.Stage
	if from != StageStuck && from != StagePaused {
		it.PausedFrom = from
	}
	e.setStage(st, StageStuck)
	it.Problem = p
	e.save(st)
	e.queueRetro(st, "stuck: "+p.Message, nil, nil, nil)
}

// cancelCur asks an item's run or task to stop.
func (e *Engine) cancelCur(st *itemState, reason string) {
	if st.cur != nil {
		st.cur.cancel(reason)
	}
	for _, g := range e.deploys {
		for _, id := range g.ids {
			if id == st.it.ID && g.ar != nil {
				g.ar.cancel(reason)
			}
		}
	}
}

// dispatch hands a successful agent run's result to its stage handler.
func (e *Engine) dispatch(st *itemState, ar *activeRun, res agent.Result) {
	switch ar.kind {
	case agent.KindSpec, agent.KindQuickSpec:
		e.onSpecResult(st, ar, res)
	case agent.KindBuild, agent.KindFix, agent.KindRework, agent.KindEscalate:
		e.onBuildResult(st, ar, res)
	case agent.KindVerify:
		e.onVerifyResult(st, ar, res)
	case agent.KindCritic:
		e.onCriticResult(st, ar, res)
	case agent.KindTriage:
		e.onTriageResult(st, ar, res)
	}
}

// schemaFail handles a result that doesn't match its schema: one retry in the
// same session, then stuck (SPEC §15).
func (e *Engine) schemaFail(st *itemState, ar *activeRun, res agent.Result, err error) {
	if st.schemaTries[ar.kind] < 1 {
		st.schemaTries[ar.kind]++
		st.nextPrompt = "Your result didn't match the schema: " + err.Error() + ". Send the result again so that it matches."
		st.retryResume = res.Session
		if st.retryResume == "" {
			st.retryResume = ar.rec.Session
		}
		e.rewind(st, ar.kind)
		return
	}
	st.schemaTries[ar.kind] = 0
	switch ar.kind {
	case agent.KindTriage:
		st.triaged = true
		return
	case agent.KindCritic:
		e.rewind(st, ar.kind)
		e.toYourCheck(st)
		return
	}
	e.stick(st, core.Errorf(core.CodeToolFailed, "The %s result didn't match its schema", ar.kind).
		WithHint("Open the run's terminal to see the answer, then Retry").WithCause(err))
}

// ---- triage ----

func (e *Engine) onTriageResult(st *itemState, ar *activeRun, res agent.Result) {
	var tr TriageResult
	if err := decodeOutput(res, &tr); err != nil {
		e.schemaFail(st, ar, res, err)
		return
	}
	st.triaged = true
	if tr.Size == SizeXS && !st.it.Quick {
		st.it.Quick = true
	}
	if t := stripItemID(strings.TrimSpace(tr.Title), st.it.ID); t != "" && len([]rune(firstLineTitle(st.it.Request))) >= maxTitle && len([]rune(st.it.Title)) <= maxTitle {
		st.it.Title = trimTo(t, maxTitle)
	}
}

// ---- spec ----

func validateSpec(sr *SpecResult) error {
	if strings.TrimSpace(sr.Title) == "" {
		return fmt.Errorf("title is empty")
	}
	if strings.TrimSpace(sr.Markdown) == "" {
		return fmt.Errorf("markdown is empty")
	}
	switch sr.Size {
	case SizeXS, SizeS, SizeM, SizeL, SizeXL:
	case "":
		sr.Size = SizeM
	default:
		return fmt.Errorf("size %q isn't one of xs, s, m, l, xl", sr.Size)
	}
	for i := range sr.Acceptance {
		if sr.Acceptance[i].ID == "" {
			sr.Acceptance[i].ID = fmt.Sprintf("A%d", i+1)
		}
	}
	for i := range sr.ManualTests {
		m := &sr.ManualTests[i]
		if m.ID == "" {
			m.ID = fmt.Sprintf("M%d", i+1)
		}
		m.Result = CheckUntested
		if m.Steps == nil {
			m.Steps = []string{}
		}
		m.Shots = []string{}
	}
	if sr.Acceptance == nil {
		sr.Acceptance = []Criterion{}
	}
	if sr.ManualTests == nil {
		sr.ManualTests = []ManualTest{}
	}
	if sr.Questions == nil {
		sr.Questions = []string{}
	}
	files := make([]string, 0, len(sr.Files))
	for _, f := range sr.Files {
		if f = strings.TrimPrefix(filepathSlash(strings.TrimSpace(f)), "./"); f != "" {
			files = append(files, f)
		}
	}
	sr.Files = files
	return nil
}

func (e *Engine) onSpecResult(st *itemState, ar *activeRun, res agent.Result) {
	var sr SpecResult
	err := decodeOutput(res, &sr)
	if err == nil {
		err = validateSpec(&sr)
	}
	if err != nil {
		e.schemaFail(st, ar, res, err)
		return
	}
	st.schemaTries[ar.kind] = 0
	it := st.it
	by := "opus"
	if ar.kind == agent.KindQuickSpec {
		by = "sonnet"
	}
	sp := Spec{Version: it.SpecVersion + 1, By: by, Title: stripItemID(sr.Title, it.ID), Summary: sr.Summary, Markdown: sr.Markdown,
		Acceptance: sr.Acceptance, ManualTests: sr.ManualTests, Files: sr.Files, Size: sr.Size, Questions: sr.Questions,
		Notes: []ReviewNote{}, CreatedAt: e.nowMs()}
	if err := e.writeSpec(it.ID, sp); err != nil {
		e.stick(st, core.Errorf(core.CodeInternal, "Foundry couldn't save the spec").WithCause(err))
		return
	}
	e.adoptSpec(st, sp)
	st.notes = nil
	e.setStage(st, StageSpecReview)
}

// adoptSpec makes sp the item's latest spec and resets its check cards.
func (e *Engine) adoptSpec(st *itemState, sp Spec) {
	it := st.it
	it.Spec, it.SpecVersion = &sp, sp.Version
	if sp.Title != "" {
		it.Title = trimTo(sp.Title, maxTitle)
	}
	it.Checks = make([]ManualTest, len(sp.ManualTests))
	for i, m := range sp.ManualTests {
		m.Result, m.Note, m.Round = CheckUntested, "", 0
		if m.Steps == nil {
			m.Steps = []string{}
		}
		m.Shots = []string{}
		it.Checks[i] = m
	}
}

func (e *Engine) writeSpec(id string, sp Spec) error {
	b, err := json.MarshalIndent(sp, "", "  ")
	if err != nil {
		return err
	}
	path := e.o.Paths.SpecFile(id, sp.Version)
	if err := writeFileAtomic(path, b); err != nil {
		return err
	}
	return writeFileAtomic(strings.TrimSuffix(path, ".json")+".md", []byte(sp.Markdown))
}

func (e *Engine) readSpec(id string, v int) (Spec, bool) {
	b, err := os.ReadFile(e.o.Paths.SpecFile(id, v))
	if err != nil {
		return Spec{}, false
	}
	var sp Spec
	if json.Unmarshal(b, &sp) != nil {
		return Spec{}, false
	}
	return sp, true
}

// ---- build ----

func (e *Engine) onBuildResult(st *itemState, ar *activeRun, res agent.Result) {
	var br BuildResult
	if err := decodeOutput(res, &br); err != nil {
		e.schemaFail(st, ar, res, err)
		return
	}
	st.schemaTries[ar.kind] = 0
	it := st.it
	if strings.TrimSpace(br.Blocked) != "" {
		e.stick(st, core.Errorf(core.CodeToolFailed, "%s couldn't finish the work", it.ID).WithHint(trimTo(br.Blocked, 600)))
		return
	}
	norm := make([]string, 0, len(br.Touched))
	for _, t := range br.Touched {
		if t = strings.TrimPrefix(filepathSlash(strings.TrimSpace(t)), "./"); t != "" {
			norm = append(norm, t)
		}
	}
	it.Touched = unionStrings(it.Touched, norm)
	it.Summary = br.Summary
	if len(br.TestCmd) > 0 {
		st.testCmd = br.TestCmd
	}
	mergeCards(it, br.ManualTests, ar.kind == agent.KindRework)
	st.tickets = nil
	st.general = ""
	e.setStage(st, StageVerifying)
}

// mergeCards applies a build's updated manual tests: ids are kept, new ones
// appended. After a rework every card the person marked broken, and every card
// the rework returned, is untested again (SPEC §9.4).
func mergeCards(it *Item, updated []ManualTest, rework bool) {
	idx := map[string]int{}
	for i, c := range it.Checks {
		idx[c.ID] = i
	}
	if rework {
		for i := range it.Checks {
			if it.Checks[i].Result == CheckBroken {
				it.Checks[i].Result = CheckUntested
			}
		}
	}
	for _, u := range updated {
		if u.ID == "" {
			u.ID = fmt.Sprintf("M%d", len(it.Checks)+1)
		}
		if u.Steps == nil {
			u.Steps = []string{}
		}
		if i, ok := idx[u.ID]; ok {
			c := it.Checks[i]
			c.Title, c.Steps, c.Expected = u.Title, u.Steps, u.Expected
			c.Result = CheckUntested
			it.Checks[i] = c
			continue
		}
		u.Result, u.Shots = CheckUntested, []string{}
		idx[u.ID] = len(it.Checks)
		it.Checks = append(it.Checks, u)
	}
}

// ---- fix loops ----

// beginFix sends an item to fixing with tickets (SPEC §3.1, §5.9).
func (e *Engine) beginFix(st *itemState, tickets []Ticket, escalate bool) {
	it := st.it
	e.releaseVerify(st)
	it.FixLoops++
	e.count(it.ID, CountFixLoop, 1)
	st.fixKind = agent.KindFix
	if escalate {
		st.fixKind = agent.KindEscalate
		it.Escalated = true
	}
	st.tickets = tickets
	e.setStage(st, StageFixing)
}

func syntheticTickets(exit int, out string) []Ticket {
	return []Ticket{{ID: "T1", Test: "(test command)", Cause: fmt.Sprintf("The test command failed (exit %d)", exit),
		Fix: "Make the tests pass. The failing output:\n" + trimTo(out, 3000), Owner: "mine"}}
}

var durationRe = regexp.MustCompile(`\(?\b\d+(\.\d+)?\s?(ms|s|µs)\b\)?`)

// failureSignature identifies a failing output regardless of timings.
func failureSignature(out string) string {
	ex := failingExcerpt(out, 40, 16000)
	ex = durationRe.ReplaceAllString(ex, "")
	return PlaybookHash(map[string]string{"o": strings.Join(strings.Fields(ex), " ")})
}

func (e *Engine) onCriticResult(st *itemState, ar *activeRun, res agent.Result) {
	var cr CriticResult
	if err := decodeOutput(res, &cr); err != nil {
		e.schemaFail(st, ar, res, err)
		return
	}
	st.schemaTries[ar.kind] = 0
	it := st.it
	it.Critic = cr.Findings
	if it.Critic == nil {
		it.Critic = []Finding{}
	}
	var tickets []Ticket
	for _, f := range cr.Findings {
		if f.Must {
			tickets = append(tickets, Ticket{ID: fmt.Sprintf("C%d", len(tickets)+1), Test: "critic", File: f.File, Cause: f.Text,
				Fix: f.Text, Owner: "mine"})
		}
	}
	if len(tickets) > 0 {
		st.criticDone = true
		e.beginFix(st, tickets, false)
		return
	}
	e.toYourCheck(st)
}

// toYourCheck opens the gate.
func (e *Engine) toYourCheck(st *itemState) {
	e.releaseVerify(st)
	e.setStage(st, StageYourCheck)
}

// ---- verify bookkeeping ----

func (e *Engine) releaseVerify(st *itemState) {
	p := st.it.ProjectID
	if e.verifyOwner[p] != st.it.ID {
		return
	}
	delete(e.verifyOwner, p)
	if e.o.Claims != nil {
		_ = e.o.Claims.ClearQuiet(p)
	}
}

// retros are fired by the stage handlers through queueRetro; this runs one.
func (e *Engine) retroInput(req retroReq) (PromptInput, *itemState) {
	st := e.items[req.itemID]
	if st == nil {
		return PromptInput{}, nil
	}
	in := PromptInput{Kind: agent.KindRetro, Tickets: req.tickets, Notes: req.notes, Broken: req.broken, General: req.trigger}
	in.Lessons = e.acceptedLessons(st.it.ProjectID)
	return in, st
}

var _ = context.Background

// stripItemID drops a leading "F-12: " (or "F-12 - ") the model copied from
// the prompt: the ID is shown next to every title already.
func stripItemID(title, id string) string {
	t := strings.TrimSpace(title)
	if id == "" || !strings.HasPrefix(strings.ToUpper(t), strings.ToUpper(id)) {
		return t
	}
	if len(t) > len(id) && t[len(id)] >= '0' && t[len(id)] <= '9' {
		return t // F-12 isn't F-1
	}
	rest := strings.TrimLeft(t[len(id):], " :-–—")
	if rest == "" {
		return t
	}
	return rest
}
