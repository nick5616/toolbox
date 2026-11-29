package pipeline

import (
	"os"
	"path/filepath"
	"testing"

	"toolbox/core"
)

// problemPipeline: a (fails while flag exists) → b.
func problemPipeline(e *env, flag string) core.Pipeline {
	return e.save(pl("Problem",
		step("aaaaaaa1", "a", FromInput, fakeOpts{FailFlag: flag, Fail: "Couldn't isolate a logo", Make: 1}),
		step("bbbbbbb2", "b", "aaaaaaa1", fakeOpts{})))
}

func failFlag(t *testing.T) string {
	flag := filepath.Join(t.TempDir(), "fail")
	must(t, os.WriteFile(flag, nil, 0o644))
	return flag
}

func waitProblem(e *env, runID string) core.PipelineRun {
	e.t.Helper()
	return e.waitRun(runID, "a step that needs you", func(r core.PipelineRun) bool {
		c := r.Items[0].Cells[0]
		return c.Status == core.CellWaiting && c.Wait == core.WaitProblem
	})
}

func TestAFailedStepWaitsForYouAndTriesAgain(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true}, &fakeStep{id: "b", split: true})
	e.start()
	run := e.startRun(problemPipeline(e, flag), e.files("x.txt")...)
	w := waitProblem(e, run.ID)
	eq(t, "run waits", w.Status, core.RunWaiting)
	eq(t, "needs you", w.NeedsYou, 1)
	eq(t, "error kept", cellOf(w, 0, 0).Error, "Couldn't isolate a logo")
	eq(t, "next step still pending", cellOf(w, 0, 1).Status, core.CellPending)
	jobID := cellOf(w, 0, 0).JobIDs[0]

	must(t, os.Remove(flag))
	must(t, e.r.RetryStep(run.ID, 0, "aaaaaaa1"))
	done := e.waitStatus(run.ID, core.RunDone)
	eq(t, "same job retried", cellOf(done, 0, 0).JobIDs[0], jobID)
	eq(t, "error cleared", cellOf(done, 0, 0).Error, "")
	eq(t, "next step ran", cellOf(done, 0, 1).Status, core.CellDone)
	if err := e.r.RetryStep(run.ID, 0, "aaaaaaa1"); !core.IsCode(err, core.CodeConflict) {
		t.Fatalf("retry a done step: %v", err)
	}
}

func TestDoItMyselfAdoptsYourJob(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true}, &fakeStep{id: "b", split: true})
	e.start()
	run := e.startRun(problemPipeline(e, flag), e.files("x.txt")...)
	w := waitProblem(e, run.ID)
	in := cellOf(w, 0, 0).Inputs

	must(t, e.r.DoItMyself(run.ID, 0, "aaaaaaa1"))
	m := e.waitRun(run.ID, "manual", func(r core.PipelineRun) bool { return cellOf(r, 0, 0).Wait == core.WaitManual })
	eq(t, "failed jobs let go", len(cellOf(m, 0, 0).JobIDs), 0)
	eq(t, "still needs you", m.NeedsYou, 1)

	// You run the tool yourself (the flag is gone, so it works this time).
	must(t, os.Remove(flag))
	mine := e.submitDirect("a", fakeOpts{}, in[0].Path)
	e.waitRun(run.ID, "adopted", func(r core.PipelineRun) bool {
		c := cellOf(r, 0, 0)
		return len(c.JobIDs) == 1 && c.JobIDs[0] == mine[0].ID
	})
	e.waitJob(mine[0].ID, core.JobDone)
	until(t, "continue", func() bool {
		return e.r.Continue(core.ContinueRequest{RunID: run.ID, Item: 0, StepID: "aaaaaaa1"}) == nil
	})
	done := e.waitStatus(run.ID, core.RunDone)
	eq(t, "your file carried on", len(cellOf(done, 0, 1).Inputs), 1)
}

func TestSkipAndStopAProblem(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true}, &fakeStep{id: "b", split: true})
	e.start()
	p := problemPipeline(e, flag)
	files := e.files("skip.txt", "stop.txt")
	run := e.startRun(p, files...)
	e.waitRun(run.ID, "both need you", func(r core.PipelineRun) bool { return r.NeedsYou == 2 })
	must(t, e.r.SkipStep(run.ID, 0, "aaaaaaa1"))
	must(t, e.r.StopItem(run.ID, 1))
	end := e.waitStatus(run.ID, core.RunPartial)
	eq(t, "skipped file went on as it was", cellOf(end, 0, 1).Inputs[0].Path, files[0])
	eq(t, "stopped", cellOf(end, 1, 0).Status, core.CellCancelled)
}

func TestFailFastStillFails(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true}, &fakeStep{id: "b", split: true})
	e.start()
	p := e.save(pl("Fast", failFast(step("aaaaaaa1", "a", FromInput, fakeOpts{FailFlag: flag})), step("bbbbbbb2", "b", "aaaaaaa1", fakeOpts{})))
	run := e.startRun(p, e.files("x.txt")...)
	f := e.waitStatus(run.ID, core.RunFailed)
	eq(t, "blocked", cellOf(f, 0, 1).Status, core.CellBlocked)
}

func TestAPrepareErrorWaitsForYouAndRunRetryTakesIt(t *testing.T) {
	prep := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true})
	e.start()
	p := e.save(pl("Prep", step("aaaaaaa1", "a", FromInput, fakeOpts{PrepFail: "Add at least one image", PrepFailFlag: prep})))
	run := e.startRun(p, e.files("x.txt")...)
	w := waitProblem(e, run.ID)
	eq(t, "error", cellOf(w, 0, 0).Error, "Add at least one image")
	must(t, os.Remove(prep))
	_, err := e.r.Retry(run.ID)
	must(t, err)
	e.waitStatus(run.ID, core.RunDone)
}

func TestRetryFromTheTrayResumesAProblem(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true}, &fakeStep{id: "b", split: true})
	e.start()
	run := e.startRun(problemPipeline(e, flag), e.files("x.txt")...)
	w := waitProblem(e, run.ID)
	must(t, os.Remove(flag))
	_, err := e.jobs.Retry(t.Context(), cellOf(w, 0, 0).JobIDs[0])
	must(t, err)
	e.waitStatus(run.ID, core.RunDone)
}

func TestAToolWaitingForYouCounts(t *testing.T) {
	flag := failFlag(t)
	e := newEnv(t, 4, &fakeStep{id: "a", split: true})
	e.start()
	p := e.save(pl("You", step("aaaaaaa1", "a", FromInput, fakeOpts{Wait: "Pick 20 in Picks", WaitFlag: flag, ForYou: true})))
	run := e.startRun(p, e.files("x.txt")...)
	w := e.waitRun(run.ID, "waiting for you", func(r core.PipelineRun) bool { return cellOf(r, 0, 0).Wait == core.WaitYou })
	eq(t, "needs you", w.NeedsYou, 1)
	eq(t, "message", cellOf(w, 0, 0).Message, "Pick 20 in Picks")
	must(t, os.Remove(flag)) // you pressed Done: the next try goes on
	e.waitStatus(run.ID, core.RunDone)
}
