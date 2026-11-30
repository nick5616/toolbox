package outside

import (
	"context"

	"toolbox/core"
)

// W1 implements this file (Wave 0 stub: the signatures are frozen).

// Job is what a runner reports to; *core.JobContext satisfies it.
type Job interface {
	Progress(pct float64, msg string)
	Log(stream core.LogStream, line string)
	SetTitle(title string)
	OutputFrom(path string, inputs ...string) (core.Output, error)
	SetResult(v any) error
}

var _ Job = (*core.JobContext)(nil)

// RunCommand runs a command-kind tool once (one job): Expand(m.Run) with
// v, cwd and env from the manifest, stdout/stderr logged, progress read
// with m.Progress, files new in v.OutputDir matching m.Outputs.Glob
// registered (lineage: every input), exit codes in m.OK mean success. It
// sets a Result with a one-line summary. Cancelling ctx tree-kills it.
func RunCommand(ctx context.Context, m Manifest, v Vars, job Job) error { return errStub }
