package foundry

import (
	"sort"

	"toolbox/core/foundry/agent"
)

func (e *Engine) agentCount() int {
	n := 0
	for _, r := range e.runs {
		if r.agent {
			n++
		}
	}
	return n
}

func (e *Engine) buildCount(project string) int {
	n := 0
	for _, r := range e.runs {
		if r.agent && r.proj == project && buildSideKind(r.kind) {
			n++
		}
	}
	return n
}

func (e *Engine) sortedItems() []*itemState {
	out := make([]*itemState, 0, len(e.items))
	for _, st := range e.items {
		if !st.it.Stage.Terminal() {
			out = append(out, st)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i].it, out[j].it
		if a.Priority != b.Priority {
			return a.Priority < b.Priority
		}
		if a.CreatedAt != b.CreatedAt {
			return a.CreatedAt < b.CreatedAt
		}
		return a.ID < b.ID
	})
	return out
}

// schedule is one scheduling pass (SPEC §5.4): it starts what can start, in
// priority order, within the slot, per-project, billing and budget limits.
func (e *Engine) schedule() {
	if e.stopping || !e.started.Load() {
		return
	}
	set := e.set()
	e.budgetHit = ""
	items := e.sortedItems()
	for _, st := range items {
		old := st.it.Waiting
		e.scheduleItem(st, set)
		st.refreshWaiting()
		if st.it.Waiting != old {
			e.save(st)
		}
	}
	e.scheduleDeploys()
	for _, st := range items {
		if st.it.Stage != StageDeploying {
			continue
		}
		old := st.it.Waiting
		st.refreshWaiting()
		if st.it.Waiting != old {
			e.save(st)
		}
	}
	e.scheduleRetros(set)
}

// gate says whether any new run may start now.
func (e *Engine) gate(set Settings) bool {
	if set.Paused || !e.depsKnown || !e.claudeOK || !e.gitOK {
		return false
	}
	if e.now().Before(e.coolUntil) {
		return false
	}
	return true
}

// canStart checks the limits for a new agent run of kind for st (nil = no
// item). On a money or billing block it records why on the item.
func (e *Engine) canStart(st *itemState, proj *Project, set Settings, kind RunKind) bool {
	if !e.gate(set) {
		return false
	}
	if st != nil {
		if e.now().Before(st.notBefore) {
			return false
		}
		if hit, text := e.budgetBlock(st); hit != "" {
			st.waitSched = text
			if hit == "day" || e.budgetHit == "" {
				e.budgetHit = hit
			}
			return false
		}
		if e.currentBilling() == BillingAPI && e.apiKey() == "" {
			st.waitSched = e.restingText()
			return false
		}
	}
	// Verify runs are short and hold the project's quiet: they may use one slot
	// beyond the limit so they never wait behind edits they are holding.
	if kind != agent.KindVerify && e.agentCount() >= set.MaxAgents {
		return false
	}
	if proj != nil && buildSideKind(kind) {
		if e.settling(proj.ID) {
			return false
		}
		par := proj.Parallel
		if par <= 0 {
			par = 2
		}
		if e.buildCount(proj.ID) >= par {
			return false
		}
	}
	return true
}

func (e *Engine) scheduleItem(st *itemState, set Settings) {
	it := st.it
	st.waitSched = ""
	if st.waitPre != "" && !e.now().Before(st.notBefore) {
		st.waitPre = ""
	}
	if st.cur != nil || st.abandoning {
		return
	}
	proj := e.projs[it.ProjectID]
	if proj == nil || proj.Missing || !proj.Armed {
		return
	}
	if st.waitClaim != "" {
		return
	}
	switch it.Stage {
	case StageQueued:
		e.scheduleQueued(st, proj, set)
	case StageSpeccing:
		e.startSpec(st, proj, set)
	case StageBuilding:
		e.startBuildSide(st, proj, set, agent.KindBuild)
	case StageFixing:
		k := st.fixKind
		if k == "" {
			k = agent.KindFix
		}
		e.startBuildSide(st, proj, set, k)
	case StageReworking:
		e.startBuildSide(st, proj, set, agent.KindRework)
	case StageVerifying:
		e.scheduleVerifying(st, proj, set)
	}
}

func (e *Engine) hasTriageRun(id string) bool {
	runs, err := e.o.Store.Runs(contextBG(), id)
	if err != nil {
		return true
	}
	for _, r := range runs {
		if r.Kind == agent.KindTriage {
			return true
		}
	}
	return false
}

func (e *Engine) scheduleQueued(st *itemState, proj *Project, set Settings) {
	it := st.it
	if !st.triageChecked {
		st.triageChecked = true
		st.triaged = it.Quick || it.Spec != nil || e.hasTriageRun(it.ID)
	}
	if !st.triaged {
		if !e.canStart(st, proj, set, agent.KindTriage) {
			return
		}
		e.startItemRun(st, proj, agent.KindTriage, "", false, PromptInput{}, false)
		return
	}
	// Spec-ahead: only so many unreviewed specs per project.
	unreviewed := 0
	for _, o := range e.items {
		if o.it.ProjectID == proj.ID && (o.it.Stage == StageSpecReview || o.it.Stage == StageSpeccing) {
			unreviewed++
		}
	}
	if unreviewed >= set.SpecAhead {
		return
	}
	e.startSpec(st, proj, set)
}

func (e *Engine) startSpec(st *itemState, proj *Project, set Settings) {
	it := st.it
	kind := agent.KindSpec
	if it.Quick {
		kind = agent.KindQuickSpec
	}
	if !e.canStart(st, proj, set, kind) {
		return
	}
	in := PromptInput{Notes: st.notes}
	if len(in.Notes) == 0 && it.Spec != nil {
		in.Notes = it.Spec.Notes
	}
	resume := it.SpecSession
	if it.Stage == StageQueued {
		resume = ""
	}
	if len(in.Notes) == 0 && resume != "" && st.nextPrompt == "" {
		st.resumeNote = true
	}
	if e.startItemRun(st, proj, kind, resume, false, in, false) != nil && it.Stage == StageQueued {
		it.Playbook = PlaybookHash(e.playbookFiles())
		e.setStage(st, StageSpeccing)
		e.save(st)
	}
}

func (e *Engine) startBuildSide(st *itemState, proj *Project, set Settings, kind RunKind) {
	it := st.it
	if !e.canStart(st, proj, set, kind) {
		return
	}
	in := PromptInput{Tickets: st.tickets, General: st.general}
	if kind == agent.KindRework {
		for _, c := range it.Checks {
			if c.Result == CheckBroken {
				in.Broken = append(in.Broken, c)
			}
		}
	}
	in.Active = e.activeItems(proj.ID, it.ID)
	resume := it.BuildSession
	e.startItemRun(st, proj, kind, resume, kind == agent.KindEscalate && resume != "", in, true)
}

func (e *Engine) scheduleVerifying(st *itemState, proj *Project, set Settings) {
	it := st.it
	switch st.phase {
	case "":
		if set.Paused || !e.depsKnown {
			return
		}
		if owner := e.verifyOwner[proj.ID]; owner != "" && owner != it.ID {
			return
		}
		if e.settling(proj.ID) {
			return
		}
		e.beginTests(st, proj)
	case phaseNeedVerify:
		if !e.canStart(st, proj, set, agent.KindVerify) {
			return
		}
		in := PromptInput{TestOut: st.testOut, TestCmd: e.testCmdFor(st, proj), ExitCode: st.testExit,
			Active: e.activeItems(proj.ID, it.ID)}
		if e.startItemRun(st, proj, agent.KindVerify, "", false, in, false) != nil {
			st.phase = phaseVerify
		}
	case phaseNeedCommit:
		if e.now().Before(st.notBefore) {
			return
		}
		e.beginCommit(st, proj)
	case phaseNeedCritic:
		if !e.canStart(st, proj, set, agent.KindCritic) {
			return
		}
		if e.startItemRun(st, proj, agent.KindCritic, "", false, PromptInput{}, false) != nil {
			st.phase = phaseCritic
		}
	}
}

func (e *Engine) testCmdFor(st *itemState, proj *Project) []string {
	if len(st.testCmd) > 0 {
		return st.testCmd
	}
	return proj.TestCmd
}

// startItemRun starts an agent run for an item, picking the first message: a
// pending override, "interrupted; continue" or the built one.
func (e *Engine) startItemRun(st *itemState, proj *Project, kind RunKind, resume string, fork bool, in PromptInput, preflight bool) *activeRun {
	prompt := ""
	if st.retryResume != "" && !kindOneShot(kind) {
		resume, fork = st.retryResume, false
	}
	switch {
	case st.nextPrompt != "":
		prompt = st.nextPrompt
	case st.resumeNote && resume != "":
		prompt = "You were interrupted; continue."
	}
	ar := e.startAgentRun(st, startReq{kind: kind, proj: *proj, resume: resume, fork: fork, prompt: prompt, in: in,
		preflight: preflight, anyway: st.anyway})
	if ar == nil {
		if e.currentBilling() == BillingAPI {
			st.waitSched = e.restingText()
		}
		return nil
	}
	st.nextPrompt, st.retryResume, st.resumeNote = "", "", false
	return ar
}

// kindOneShot is true for kinds that don't keep a session across retries.
func kindOneShot(k RunKind) bool {
	return k == agent.KindVerify || k == agent.KindCritic || k == agent.KindTriage
}

// scheduleRetros starts queued retro runs when there is room.
func (e *Engine) scheduleRetros(set Settings) {
	for len(e.retros) > 0 {
		req := e.retros[0]
		in, st := e.retroInput(req)
		if st == nil {
			e.retros = e.retros[1:]
			continue
		}
		proj := e.projs[st.it.ProjectID]
		if proj == nil || proj.Missing || !proj.Armed || !e.gate(set) || e.agentCount() >= set.MaxAgents {
			return
		}
		if e.currentBilling() == BillingAPI && (e.apiKey() == "" || e.today.API >= set.DailyUSD && set.DailyUSD > 0) {
			return
		}
		e.retros = e.retros[1:]
		prompt := ""
		ar := e.startAgentRun(st, startReq{kind: agent.KindRetro, proj: *proj, prompt: prompt, in: in, detached: true})
		if ar == nil {
			return
		}
	}
	if len(e.retros) > 50 {
		e.retros = e.retros[len(e.retros)-50:]
	}
}
