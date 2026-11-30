package outside

import (
	"context"
	"time"
)

// W1 implements this file (Wave 0 stub: the signatures are frozen).

// CheckTimeout bounds a runs/version check.
const CheckTimeout = 10 * time.Second

// RunChecks evaluates the manifest's checks in order with the tool's vars
// (exists: os.Stat; runs: exit 0 within CheckTimeout; version: output
// matches Match), one result per check. Subprocesses go through core/proc.
func RunChecks(ctx context.Context, m Manifest, v Vars) []CheckResult { return nil }

// FirstProblem returns the first failing check.
func FirstProblem(rs []CheckResult) (CheckResult, bool) {
	for _, r := range rs {
		if !r.OK {
			return r, true
		}
	}
	return CheckResult{}, false
}
