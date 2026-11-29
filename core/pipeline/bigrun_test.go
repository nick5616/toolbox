package pipeline

import (
	"testing"
	"time"

	"toolbox/core"
)

// A contact sheet splits into ~1,300 pictures in one step; the next steps
// must take them all (the old cap was 1,000 files per step).
func TestOneStepMakesThousandsOfFiles(t *testing.T) {
	e := newEnv(t, 4, &fakeStep{id: "a"}, &fakeStep{id: "b"})
	e.patience = 90 * time.Second // 2,600 files written and registered; slow when the whole suite runs at once
	e.start()
	p := e.save(pl("Sheet",
		step("aaaaaaa1", "a", FromInput, fakeOpts{Make: 1300}),
		step("bbbbbbb2", "b", "aaaaaaa1", fakeOpts{})))
	run := e.startRun(p, e.files("sheet.txt")...)
	done := e.waitStatus(run.ID, core.RunDone)
	eq(t, "split files", len(done.Items[0].Cells[0].Files), 1300)
	eq(t, "next step files", len(done.Items[0].Cells[1].Files), 1300)
	eq(t, "next step is one job", len(done.Items[0].Cells[1].JobIDs), 1)
}

// A one-job-per-file tool that caps a submission (Upscale: 200) gets its
// files in several submissions instead of refusing the step.
func TestSplitStepOverMaxInputsIsCut(t *testing.T) {
	e := newEnv(t, 4, &fakeStep{id: "a"}, &fakeStep{id: "b", split: true, maxInputs: 2})
	e.start()
	p := e.save(pl("Cut",
		step("aaaaaaa1", "a", FromInput, fakeOpts{Make: 5}),
		step("bbbbbbb2", "b", "aaaaaaa1", fakeOpts{})))
	run := e.startRun(p, e.files("sheet.txt")...)
	done := e.waitStatus(run.ID, core.RunDone)
	eq(t, "files", len(done.Items[0].Cells[1].Files), 5)
	eq(t, "one job per file", len(done.Items[0].Cells[1].JobIDs), 5)
}

func TestFitInputsLeavesTogetherToolsAlone(t *testing.T) {
	reg := core.NewRegistry()
	must(t, reg.Register(&fakeStep{id: "split", split: true, maxInputs: 3}))
	must(t, reg.Register(&fakeStep{id: "whole", maxInputs: 3}))
	l := &loop{r: &Runner{cfg: Config{Reg: reg}}}
	in := []core.StepJob{{Inputs: []string{"1", "2", "3", "4", "5", "6", "7"}}, {Inputs: []string{"8"}}}
	got := l.fitInputs("split", in)
	var sizes []int
	for _, j := range got {
		sizes = append(sizes, len(j.Inputs))
	}
	eq(t, "cut", len(sizes), 4)
	eq(t, "sizes", sizes[0]+sizes[1]*10+sizes[2]*100+sizes[3]*1000, 3+30+100+1000)
	eq(t, "whole", len(l.fitInputs("whole", in)), 2)
	eq(t, "unknown", len(l.fitInputs("nope", in)), 2)
}

func TestRunScaleGrowsWithFiles(t *testing.T) {
	small := core.PipelineRun{Items: []core.RunItem{{Cells: []core.RunCell{{Files: make([]core.RunFile, 10)}}}}}
	big := core.PipelineRun{Items: []core.RunItem{{Cells: []core.RunCell{{Inputs: make([]core.RunFile, 1300), Files: make([]core.RunFile, 1300)}, {Inputs: make([]core.RunFile, 1300), JobIDs: make([]string, 1300)}}}}}
	huge := core.PipelineRun{Items: []core.RunItem{{Cells: []core.RunCell{{Files: make([]core.RunFile, 100000)}}}}}
	eq(t, "small", runScale(&small), 1)
	eq(t, "big", runScale(&big), 3)
	eq(t, "capped", runScale(&huge), 8)
}
