package outside

import (
	"context"
	"time"
)

// W1 implements this file (Wave 0 stub: the signatures are frozen).

// CancelGrace is how long a protocol tool gets to exit after $cancel
// before its process tree is killed.
const CancelGrace = 10 * time.Second

// Result is what a tool's run returns (SPEC §4); stored with SetResult.
type Result struct {
	Summary string            `json:"summary"`
	Vars    map[string]string `json:"vars"`
	Table   *Table            `json:"table,omitempty"`
}

// Table is a result table (≤ MaxTableColumns columns, ≤ MaxTableRows rows).
type Table struct {
	Columns []Column `json:"columns"`
	// Rows hold strings and numbers by column id; a "file" cell is a path
	// inside the job's output folder.
	Rows []map[string]any `json:"rows"`
}

// Column is one result table column.
type Column struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Type is "" (text), "number" or "file".
	Type string `json:"type,omitempty"`
}

// RunProtocol runs a protocol-kind tool once (one job): starts Expand(m.Run)
// with a stdin pipe, sends the run request (inputs, options, outputDir,
// tempDir, dataDir, vars), maps its events to job (progress, log, title,
// output — refused outside v.OutputDir —, result, error), and on ctx
// cancel sends $cancel, waits CancelGrace, then kills the tree. It
// returns the tool's Result (also stored with job.SetResult), a
// *core.AppError for the tool's error event, or the cancellation.
func RunProtocol(ctx context.Context, m Manifest, v Vars, job Job) (Result, error) {
	return Result{}, errStub
}
