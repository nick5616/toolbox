package foundry

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

const (
	testOutBytes = 32000 // ≈ 8 000 tokens (SPEC §5.7)
	taskOutKeep  = 512 << 10
)

// taskOut is what a task's goroutine returns to the loop.
type taskOut struct {
	exit     int
	err      error
	timedOut bool
	data     any
}

// spawnTask runs fn in a goroutine as the item's current task. record makes it
// a RunRecord with a terminal (tests, deploy); done runs in the loop with the
// result unless the task was cancelled.
func (e *Engine) spawnTask(st *itemState, kind RunKind, projectID, itemID string, record bool,
	fn func(ctx context.Context, ar *activeRun) taskOut, done func(ar *activeRun, out taskOut)) *activeRun {
	id := "r" + e.idGen()
	ctx, stop := context.WithCancel(e.ctx)
	ar := &activeRun{id: id, kind: kind, itemID: itemID, proj: projectID, st: st, ctx: ctx, stop: stop,
		done: make(chan struct{}), touched: map[string]struct{}{}, started: record}
	ar.rec = RunRecord{ID: id, ItemID: itemID, ProjectID: projectID, Kind: kind, Status: RunRunning,
		StartedAt: e.nowMs(), Playbook: PlaybookHash(e.playbookFiles())}
	if record {
		ar.term = e.newTerm(id)
		if err := e.o.Store.SaveRun(context.Background(), ar.rec); err != nil {
			e.logf("foundry: save run: %v", err)
		}
		e.o.Emitter.Emit(EventRun, ar.rec)
	}
	e.runs[id] = ar
	if st != nil {
		st.cur = ar
	}
	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		defer close(ar.done)
		out := fn(ctx, ar)
		e.post(func() { e.endTask(ar, record, out, done) })
	}()
	return ar
}

func (e *Engine) endTask(ar *activeRun, record bool, out taskOut, done func(*activeRun, taskOut)) {
	delete(e.runs, ar.id)
	st := ar.st
	if st != nil && st.cur == ar {
		st.cur = nil
	}
	ar.stop()
	reason := ar.cancelReason()
	if record {
		rec := ar.rec
		rec.EndedAt = e.nowMs()
		rec.Activity = ""
		rec.ExitCode = out.exit
		rec.Cost = Cost{WallMs: rec.EndedAt - rec.StartedAt}
		switch {
		case e.stopping && reason == "stop":
			rec.Status = RunInterrupted
		case reason != "":
			rec.Status = RunCancelled
		case out.err != nil || out.exit != 0:
			rec.Status = RunFailed
			if out.err != nil {
				rec.Error = out.err.Error()
			}
		default:
			rec.Status = RunOK
		}
		if err := e.o.Store.SaveRun(context.Background(), rec); err != nil {
			e.logf("foundry: save run: %v", err)
		}
		e.o.Emitter.Emit(EventRun, rec)
		e.addToday(rec.Cost)
		if st != nil {
			st.it.Cost = st.it.Cost.Add(rec.Cost)
		}
		e.endTerm(ar.term)
	}
	if reason != "" {
		if st != nil {
			e.rewind(st, ar.kind)
			e.save(st)
		}
		if ar.cancelHook != nil {
			ar.cancelHook()
		}
		return
	}
	done(ar, out)
	if st != nil {
		e.save(st)
	}
}

// capture keeps the tail of a task's output for the failure triage.
func (ar *activeRun) capture(line string) {
	ar.mu.Lock()
	ar.out = append(ar.out, line...)
	ar.out = append(ar.out, '\n')
	if len(ar.out) > 2*taskOutKeep {
		ar.out = tailBytes(ar.out, taskOutKeep)
	}
	ar.mu.Unlock()
}

func (ar *activeRun) output() string {
	ar.mu.Lock()
	defer ar.mu.Unlock()
	return string(ar.out)
}

func (e *Engine) cmdEnv() []string {
	if e.o.TmpDir == "" {
		return nil
	}
	return []string{"TMP=" + e.o.TmpDir, "TEMP=" + e.o.TmpDir, "TMPDIR=" + e.o.TmpDir}
}

// runCommand runs argv through the CommandRunner, mirroring its output into
// the task's terminal.
func (e *Engine) runCommand(ctx context.Context, ar *activeRun, dir string, argv []string, timeout time.Duration) taskOut {
	if e.o.Commands == nil {
		return taskOut{err: errors.New("no command runner")}
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if ar.term != nil {
		ar.term.Write([]byte("$ " + strings.Join(argv, " ") + "\r\n"))
	}
	exit, err := e.o.Commands.Run(cctx, dir, argv, e.cmdEnv(), func(line string) {
		ar.capture(line)
		if ar.term != nil {
			ar.term.Write([]byte(line + "\r\n"))
		}
	})
	out := taskOut{exit: exit, err: err}
	if cctx.Err() == context.DeadlineExceeded && ctx.Err() == nil {
		out.timedOut = true
		if out.err == nil {
			out.err = fmt.Errorf("timed out after %s", timeout)
		}
		if exit == 0 {
			out.exit = -1
		}
	}
	return out
}

// ---- the verifying stage ----

// beginTests takes the project's verify turn and quiet, then runs the tests
// itself (SPEC §5.7).
func (e *Engine) beginTests(st *itemState, proj *Project) {
	it := st.it
	e.verifyOwner[proj.ID] = it.ID
	if e.o.Claims != nil {
		if err := e.o.Claims.SetQuiet(proj.ID, it.ID); err != nil {
			e.logf("foundry: set quiet: %v", err)
		}
	}
	cmd := st.testCmd
	if len(cmd) == 0 {
		cmd = proj.TestCmd
	}
	if len(cmd) == 0 {
		e.verifyPassed(st)
		return
	}
	st.phase = phaseTests
	dir := proj.Path
	e.spawnTask(st, agent.KindTests, proj.ID, it.ID, true,
		func(ctx context.Context, ar *activeRun) taskOut {
			return e.runCommand(ctx, ar, dir, cmd, e.testTimeout)
		},
		func(ar *activeRun, out taskOut) { e.onTestsEnd(st, ar, out) })
}

func (e *Engine) onTestsEnd(st *itemState, ar *activeRun, out taskOut) {
	it := st.it
	if out.err != nil && !out.timedOut {
		e.stick(st, core.Errorf(core.CodeToolFailed, "The test command couldn't run").
			WithHint("Check the project's test command in its settings, then Retry").WithCause(out.err))
		return
	}
	if out.exit == 0 && !out.timedOut {
		e.verifyPassed(st)
		return
	}
	output := ar.output()
	if out.timedOut {
		output += "\n(the test command timed out)"
	}
	exit := out.exit
	st.testOut, st.testExit = failingExcerpt(output, 40, testOutBytes), exit
	sig := failureSignature(output)
	same := sig == st.lastSig
	st.lastSig = sig
	set := e.set()
	exhausted := it.FixLoops >= set.MaxFixLoops
	identical := it.FixLoops >= 2 && same
	if exhausted || identical {
		if set.Escalate && !it.Escalated {
			e.beginFix(st, syntheticTickets(exit, st.testOut), true)
			return
		}
		why := fmt.Sprintf("The tests still fail after %d fix loops", it.FixLoops)
		if identical && !exhausted {
			why = "The tests fail the same way after two fixes"
		}
		e.stick(st, core.Errorf(core.CodeToolFailed, "%s", why).
			WithHint("Open its terminal and the test output, then Retry, Edit the spec or Take the wheel"))
		return
	}
	st.phase = phaseNeedVerify
}

func (e *Engine) verifyPassed(st *itemState) {
	st.phase = phaseNeedCommit
	st.lastSig, st.flakyRerun = "", false
	st.testOut = ""
}

// onVerifyResult triages the failure tickets (SPEC §5.7).
func (e *Engine) onVerifyResult(st *itemState, ar *activeRun, res agent.Result) {
	var vr VerifyResult
	if err := decodeOutput(res, &vr); err != nil {
		e.schemaFail(st, ar, res, err)
		return
	}
	st.schemaTries[ar.kind] = 0
	it := st.it
	var mine, flaky []Ticket
	otherItem := ""
	for _, t := range vr.Tickets {
		switch {
		case t.Owner == "flaky":
			flaky = append(flaky, t)
		case strings.HasPrefix(t.Owner, "other:"):
			if oid := strings.TrimPrefix(t.Owner, "other:"); oid != it.ID && e.activeItem(oid) != nil {
				if otherItem == "" {
					otherItem = oid
				}
				continue
			}
			mine = append(mine, t)
		default:
			mine = append(mine, t)
		}
	}
	switch {
	case len(mine) > 0:
		e.beginFix(st, mine, false)
	case otherItem != "":
		o := e.activeItem(otherItem)
		st.waitItem, st.waitCommits = otherItem, len(o.it.Commits)
		st.waitClaim = fmt.Sprintf("Waiting for %s's next checkpoint", otherItem)
		e.count(it.ID, CountCollision, 1)
		e.releaseVerify(st)
		st.phase = phaseWaitOther
	case vr.Passed || len(flaky) > 0:
		if !st.flakyRerun {
			st.flakyRerun = true
			st.phase = "" // run the tests once more
			e.releaseVerify(st)
			return
		}
		e.beginFix(st, syntheticTickets(st.testExit, st.testOut), false)
	default:
		e.beginFix(st, syntheticTickets(st.testExit, st.testOut), false)
	}
}

// activeItem returns the state of an item still working in its project.
func (e *Engine) activeItem(id string) *itemState {
	st := e.items[id]
	if st == nil || !st.it.Stage.buildSide() {
		return nil
	}
	return st
}

// activeItems lists the other items working in a project, with the files they
// hold or plan to change.
func (e *Engine) activeItems(projectID, except string) []ActiveItem {
	var holders map[string]string
	if e.o.Claims != nil {
		holders, _ = e.o.Claims.Holders(projectID)
	}
	out := []ActiveItem{}
	for _, st := range e.items {
		it := st.it
		if it.ID == except || it.ProjectID != projectID || !it.Stage.buildSide() {
			continue
		}
		var files []string
		for p, h := range holders {
			if h == it.ID {
				files = append(files, p)
			}
		}
		if len(files) == 0 && it.Spec != nil {
			files = append(files, it.Spec.Files...)
		}
		sort.Strings(files)
		if files == nil {
			files = []string{}
		}
		out = append(out, ActiveItem{ID: it.ID, Title: it.Title, Stage: it.Stage, Files: files})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// ---- checkpoint commit (SPEC §7.2) ----

type commitData struct {
	sha   string
	paths []string
	wait  string
	prob  *core.AppError
}

func (e *Engine) beginCommit(st *itemState, proj *Project) {
	it := st.it
	st.phase = phaseCommit
	dir, pid := proj.Path, proj.ID
	touched := append([]string(nil), it.Touched...)
	branch := it.Branch
	title, id := it.Title, it.ID
	summary := it.Summary
	if it.Spec != nil && strings.TrimSpace(it.Spec.Summary) != "" {
		summary = it.Spec.Summary
	}
	round := it.Round + 1
	e.spawnTask(st, "commit", pid, id, false,
		func(ctx context.Context, ar *activeRun) taskOut {
			return taskOut{data: e.doCommit(ctx, dir, pid, id, title, summary, round, branch, touched)}
		},
		func(ar *activeRun, out taskOut) { e.onCommitDone(st, out.data.(commitData)) })
}

func (e *Engine) doCommit(ctx context.Context, dir, pid, id, title, summary string, round int, branch string, touched []string) commitData {
	g := e.o.Git
	busy, err := g.Busy(ctx, dir)
	if err == nil && busy != "" {
		return commitData{wait: fmt.Sprintf("The repo is in the middle of a %s. The checkpoint waits until it's finished.", busy)}
	}
	_, cur, err := g.Head(ctx, dir)
	if err != nil {
		return commitData{prob: core.Errorf(core.CodeToolFailed, "Foundry couldn't read the repo's branch").WithHint("Retry once git works").WithCause(err)}
	}
	if branch != "" && cur != branch {
		return commitData{prob: core.Errorf(core.CodeConflict, "You switched %s to %s", branch, cur).
			WithHint(fmt.Sprintf("Commit %s there, or switch back to %s, then Retry", id, branch))}
	}
	status, err := g.Status(ctx, dir)
	if err != nil {
		return commitData{prob: core.Errorf(core.CodeToolFailed, "Foundry couldn't read the repo's changes").WithHint("Retry once git works").WithCause(err)}
	}
	changed := map[string]bool{}
	for _, p := range status {
		changed[filepathSlash(p)] = true
	}
	set := map[string]bool{}
	for _, p := range touched {
		if changed[p] {
			set[p] = true
		}
	}
	if e.o.Claims != nil {
		if holders, err := e.o.Claims.Holders(pid); err == nil {
			for p, h := range holders {
				if h == id && changed[p] {
					set[p] = true
				}
			}
		}
	}
	paths := make([]string, 0, len(set))
	for p := range set {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	if len(paths) == 0 {
		return commitData{}
	}
	msg := []string{title + " (" + id + ")", summary, "Foundry-Item: " + id, fmt.Sprintf("Foundry-Round: %d", round)}
	sha, err := g.Commit(ctx, dir, paths, msg)
	if err != nil {
		return commitData{prob: core.Errorf(core.CodeToolFailed, "Git refused the checkpoint commit").
			WithHint(trimTo(err.Error(), 1500)).WithCause(err)}
	}
	return commitData{sha: sha, paths: paths}
}

func (e *Engine) onCommitDone(st *itemState, cd commitData) {
	it := st.it
	switch {
	case cd.prob != nil:
		e.stick(st, cd.prob)
		return
	case cd.wait != "":
		st.phase = phaseNeedCommit
		st.waitPre, st.notBefore = cd.wait, e.now().Add(10*time.Second)
		return
	}
	if cd.sha != "" {
		it.Commits = append(it.Commits, cd.sha)
		it.Touched = unionStrings(it.Touched, cd.paths)
	}
	e.releaseClaims(st)
	e.releaseVerify(st)
	st.phase = ""
	if e.criticWanted(st) {
		st.phase = phaseNeedCritic
		return
	}
	e.toYourCheck(st)
}

func (e *Engine) criticWanted(st *itemState) bool {
	if st.criticDone {
		return false
	}
	switch e.set().Critic {
	case "always":
		return true
	case "large":
		sp := st.it.Spec
		return sp != nil && (sp.Size == SizeL || sp.Size == SizeXL)
	}
	return false
}

// diffText is the item's diff for the critic, trimmed.
func (e *Engine) diffText(ctx context.Context, dir string, shas []string) string {
	if e.o.Git == nil || len(shas) == 0 {
		return ""
	}
	files, err := e.o.Git.Diff(ctx, dir, shas, nil)
	if err != nil {
		return ""
	}
	var b strings.Builder
	for _, f := range files {
		if f.Binary {
			fmt.Fprintf(&b, "diff %s (binary)\n", f.Path)
			continue
		}
		fmt.Fprintf(&b, "diff %s (%s)\n%s\n", f.Path, f.Status, f.Patch)
		if b.Len() > 60000 {
			break
		}
	}
	return trimTo(b.String(), 60000)
}
