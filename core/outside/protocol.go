package outside

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/proc"
)

// CancelGrace is how long a protocol tool gets to exit after $cancel
// before its process tree is killed.
const CancelGrace = 10 * time.Second

// cancelGrace is CancelGrace; tests shorten it.
var cancelGrace = CancelGrace

// Result is what a tool's run returns (SPEC §4); stored with SetResult.
type Result struct {
	Summary string            `json:"summary"`
	Vars    map[string]string `json:"vars"`
	Table   *Table            `json:"table,omitempty"`
	// Outputs are the files the run registered, with their step roles
	// (set by the runner; whatever a tool writes here is ignored).
	Outputs []ResultOutput `json:"outputs"`
}

// ResultOutput is one registered output file and its role ("" = the main file).
type ResultOutput struct {
	Path string `json:"path"`
	Role string `json:"role"`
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

// event is one TTP line from a tool.
type event struct {
	Event   string          `json:"event"`
	Pct     *float64        `json:"pct"`
	Msg     string          `json:"msg"`
	Level   string          `json:"level"`
	Title   string          `json:"title"`
	Text    string          `json:"text"` // title (SPEC §4)
	Line    string          `json:"line"` // log (SPEC §4)
	Path    string          `json:"path"`
	From    []string        `json:"from"`
	Role    string          `json:"role"`
	Data    json.RawMessage `json:"data"`
	Code    string          `json:"code"`
	Message string          `json:"message"`
	Hint    string          `json:"hint"`
}

type request struct {
	V      int           `json:"v"`
	Method string        `json:"method"`
	Params requestParams `json:"params"`
}

type requestParams struct {
	Inputs    []string          `json:"inputs"`
	Options   map[string]any    `json:"options"`
	OutputDir string            `json:"outputDir"`
	TempDir   string            `json:"tempDir"`
	DataDir   string            `json:"dataDir"`
	Vars      map[string]string `json:"vars"`
}

// protoRun is the state of one protocol run; mu serialises everything the
// reader callbacks do (job calls included).
type protoRun struct {
	m    Manifest
	v    Vars
	job  Job
	tail tailLines

	mu      sync.Mutex
	result  *Result
	errEv   *core.AppError
	outputs []ResultOutput
	// done is closed by the first result or error event.
	done     chan struct{}
	doneOnce sync.Once
}

func (r *protoRun) finished() { r.doneOnce.Do(func() { close(r.done) }) }

func (r *protoRun) log(stream core.LogStream, line string) {
	r.tail.add(line)
	r.job.Log(stream, line)
}

func (r *protoRun) onStderr(line string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	line, _ = cutLine(line)
	r.log(core.StreamStderr, line)
}

func (r *protoRun) fail(e *core.AppError) {
	if r.errEv == nil {
		r.errEv = e
	}
	r.finished()
}

func (r *protoRun) onStdout(line string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	cut, wasCut := cutLine(line)
	if wasCut {
		if strings.HasPrefix(line, "{") {
			r.fail(core.Errorf(core.CodeToolFailed, "%s sent a line that is too long", r.m.Name))
			return
		}
		r.log(core.StreamStdout, cut)
		return
	}
	var ev event
	if !strings.HasPrefix(strings.TrimSpace(line), "{") || json.Unmarshal([]byte(line), &ev) != nil || ev.Event == "" {
		r.log(core.StreamStdout, line)
		return
	}
	switch ev.Event {
	case "progress":
		pct := core.IndeterminateProgress
		if ev.Pct != nil && *ev.Pct >= 0 {
			pct = min(1, *ev.Pct)
		}
		r.job.Progress(pct, shorten(ev.Msg, 200))
	case "log":
		if ev.Line != "" {
			ev.Msg = ev.Line
		}
		switch ev.Level {
		case "warning":
			r.log(core.StreamStderr, "warning: "+ev.Msg)
		case "error":
			r.log(core.StreamStderr, "error: "+ev.Msg)
		default:
			r.log(core.StreamStdout, ev.Msg)
		}
	case "title":
		if t := strings.TrimSpace(ev.Text); t != "" {
			r.job.SetTitle(t)
		} else if t := strings.TrimSpace(ev.Title); t != "" {
			r.job.SetTitle(t)
		} else if t := strings.TrimSpace(ev.Msg); t != "" {
			r.job.SetTitle(t)
		}
	case "output":
		r.output(ev)
	case "result":
		r.setResult(ev.Data)
	case "error":
		code := core.CodeToolFailed
		switch ev.Code {
		case "validation":
			code = core.CodeValidation
		case "missing":
			code = core.CodeDependencyMissing
		}
		msg := strings.TrimSpace(ev.Message)
		if msg == "" {
			msg = r.m.Name + " reported an error"
		}
		r.fail(&core.AppError{Code: code, Message: msg, Hint: ev.Hint})
	default:
		r.log(core.StreamStdout, line)
	}
}

func (r *protoRun) output(ev event) {
	p := ev.Path
	st, err := os.Stat(p)
	if !filepath.IsAbs(p) || err != nil || !st.Mode().IsRegular() || r.v.OutputDir == "" || !core.IsWithin(p, r.v.OutputDir) {
		r.log(core.StreamStderr, "warning: "+r.m.Name+" named an output Toolbox won't take: "+p)
		return
	}
	var from []string
	for _, f := range ev.From {
		for _, in := range r.v.Inputs {
			if f == in {
				from = append(from, f)
				break
			}
		}
	}
	if len(from) == 0 {
		from = r.v.Inputs
	}
	if _, err := r.job.OutputFrom(p, from...); err != nil {
		r.log(core.StreamStderr, "warning: couldn't register "+filepath.Base(p)+": "+err.Error())
		return
	}
	r.outputs = append(r.outputs, ResultOutput{Path: p, Role: ev.Role})
}

func (r *protoRun) setResult(data json.RawMessage) {
	var res Result
	if len(data) > 0 {
		if err := json.Unmarshal(data, &res); err != nil {
			r.fail(core.Errorf(core.CodeToolFailed, "%s sent a result Toolbox can't read", r.m.Name))
			return
		}
	}
	res.Outputs = nil
	if res.Vars == nil {
		res.Vars = map[string]string{}
	}
	if t := res.Table; t != nil {
		if len(t.Columns) > MaxTableColumns {
			r.log(core.StreamStderr, fmt.Sprintf("warning: the result table has more than %d columns; the rest are dropped", MaxTableColumns))
			t.Columns = t.Columns[:MaxTableColumns]
		}
		if len(t.Rows) > MaxTableRows {
			r.log(core.StreamStderr, fmt.Sprintf("warning: the result table has more than %d rows; the rest are dropped", MaxTableRows))
			t.Rows = t.Rows[:MaxTableRows]
		}
		if t.Rows == nil {
			t.Rows = []map[string]any{}
		}
		warned := false
		for _, c := range t.Columns {
			if c.Type != "file" {
				continue
			}
			for _, row := range t.Rows {
				s, ok := row[c.ID].(string)
				if !ok || s == "" {
					continue
				}
				if !filepath.IsAbs(s) || r.v.OutputDir == "" || !core.IsWithin(s, r.v.OutputDir) {
					row[c.ID] = ""
					if !warned {
						warned = true
						r.log(core.StreamStderr, "warning: a file in the result table is outside the output folder and was dropped")
					}
				}
			}
		}
	}
	r.result = &res
	r.finished()
}

// RunProtocol runs a protocol-kind tool once (one job): starts Expand(m.Run)
// with a stdin pipe, sends the run request (inputs, options, outputDir,
// tempDir, dataDir, vars), maps its events to job (progress, log, title,
// output — refused outside v.OutputDir —, result, error), and on ctx
// cancel sends $cancel, waits CancelGrace, then kills the tree. It
// returns the tool's Result (also stored with job.SetResult), a
// *core.AppError for the tool's error event, or the cancellation.
func RunProtocol(ctx context.Context, m Manifest, v Vars, job Job) (Result, error) {
	argv, err := Expand(m.Run, v)
	if err != nil {
		return Result{}, err
	}
	prog, args, cwd, env, err := launchSpec(m, v, argv)
	if err != nil {
		return Result{}, err
	}
	r := &protoRun{m: m, v: v, job: job, done: make(chan struct{})}

	// The process outlives a job cancel until it had its grace.
	pctx, kill := context.WithCancel(context.WithoutCancel(ctx))
	defer kill()
	p, err := proc.Start(pctx, proc.Spec{Path: prog, Args: args, Dir: cwd, Env: env, OnStdout: r.onStdout, OnStderr: r.onStderr})
	if err != nil {
		return Result{}, core.Errorf(core.CodeToolFailed, "%s couldn't start", m.Name).WithCause(err)
	}
	defer p.CloseStdin()

	opts := v.Options
	if opts == nil {
		opts = map[string]any{}
	}
	vars := v.Extra
	if vars == nil {
		vars = map[string]string{}
	}
	inputs := v.Inputs
	if inputs == nil {
		inputs = []string{}
	}
	line, _ := json.Marshal(request{V: 1, Method: "run", Params: requestParams{
		Inputs: inputs, Options: opts, OutputDir: v.OutputDir, TempDir: v.TempDir, DataDir: v.DataDir, Vars: vars}})
	_, _ = p.Stdin().Write(append(line, '\n'))

	// After its result (or error) a tool gets its stdin closed and the grace
	// to exit; one that lingers (worker pools, DLL teardown) is then
	// stopped, and its result stands.
	lingered := false
	select {
	case <-p.Done():
	case <-r.done:
		p.CloseStdin()
		timer := time.NewTimer(cancelGrace)
		select {
		case <-p.Done():
		case <-ctx.Done():
			_ = p.Kill()
			<-p.Done()
		case <-timer.C:
			r.log(core.StreamStderr, fmt.Sprintf("warning: %s didn't exit after it finished; stopped it", m.Name))
			lingered = true
			_ = p.Kill()
			<-p.Done()
		}
		timer.Stop()
	case <-ctx.Done():
		_, _ = p.Stdin().Write([]byte(`{"method":"$cancel"}` + "\n"))
		timer := time.NewTimer(cancelGrace)
		select {
		case <-p.Done():
		case <-timer.C:
			_ = p.Kill()
			<-p.Done()
		}
		timer.Stop()
	}
	res, _ := p.Wait()

	r.mu.Lock()
	defer r.mu.Unlock()
	if ctx.Err() != nil {
		return Result{}, fmt.Errorf("%s was stopped: %w", m.Name, ctx.Err())
	}
	if r.errEv != nil {
		return Result{}, r.errEv
	}
	if r.result == nil {
		return Result{}, core.Errorf(core.CodeToolFailed, "%s stopped without a result", m.Name).WithHint(r.tail.text())
	}
	if res.ExitCode != 0 && !lingered {
		return Result{}, core.Errorf(core.CodeToolFailed, "%s exited with code %d", m.Name, res.ExitCode).WithHint(r.tail.text())
	}
	out := *r.result
	out.Outputs = append([]ResultOutput{}, r.outputs...)
	if err := job.SetResult(out); err != nil {
		return Result{}, err
	}
	return out, nil
}
