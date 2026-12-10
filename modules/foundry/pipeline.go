package foundry

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
)

// The pipeline steps (SPEC §11).
//
// "Queue features" waits like Picks "ask": the work happens in PrepareStep,
// which the runner retries (every 5 s) while it returns ErrWaiting /
// ErrWaitingForYou.
//
//  1. The first call queues the items through the Factory. Every request
//     carries a marker comment naming the cell (queue.go), so a retry or a
//     restart finds the same items instead of queueing again.
//  2. With waitUntil "queued" it returns the job at once. With "ready" or
//     "done" it returns ErrWaitingForYou while an item sits at a gate (or is
//     stuck or paused), ErrWaiting while agents work, and the job once every
//     live item reached the stage. Abandoned items drop out.
//  3. The job (runQueue) only reports: it records the item IDs and titles as
//     its result, which StepOutputs turns into {items} and {titles}.
//
// Nothing here approves anything: gates are only ever passed by the person.

var (
	_ core.Chainable = (*Module)(nil)
	_ core.Chainable = (*deployModule)(nil)
)

// RoleRequests marks the request files a Queue step passes through.
const RoleRequests = "requests"

// RoleDeployLog marks the deploy step's log.
const RoleDeployLog = "log"

// QueueResult is a "Queue features" job's result.
type QueueResult struct {
	Items  []string `json:"items"`
	Titles []string `json:"titles"`
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

func decodeQueue(raw json.RawMessage) (JobOptions, error) {
	o, err := core.DecodeOptionsJSON[JobOptions](raw)
	if err != nil {
		return o, err
	}
	if o.Split == "" {
		o.Split = SplitFile
	}
	if o.WaitUntil == "" {
		o.WaitUntil = WaitQueued
	}
	if o.Items == nil {
		o.Items = []string{}
	}
	return o, nil
}

func checkQueue(o JobOptions) error {
	if o.Split != SplitFile && o.Split != SplitList {
		return core.ValidationError("Choose one item per file or one per list item", map[string]string{"split": "Choose file or list"})
	}
	switch o.WaitUntil {
	case WaitQueued, WaitReady, WaitDone:
	default:
		return core.ValidationError("Choose how long to wait", map[string]string{"waitUntil": "Choose queued, ready or done"})
	}
	if strings.TrimSpace(o.Project) == "" {
		return core.ValidationError("Choose a project", map[string]string{"project": "Choose a project"})
	}
	return nil
}

// project looks a project up; "" name when the factory isn't there (tests).
func (m *Module) project(ctx context.Context, id string) (foundry.Project, bool, error) {
	if m.f == nil {
		return foundry.Project{}, false, nil
	}
	ps, err := m.f.Projects(ctx)
	if err != nil {
		return foundry.Project{}, false, err
	}
	for _, p := range ps {
		if p.ID == id {
			return p, true, nil
		}
	}
	return foundry.Project{}, false, core.ValidationError("That project isn't in Foundry", map[string]string{"project": "Choose a project"})
}

var waitLabel = map[WaitUntil]string{WaitQueued: "queued", WaitReady: "ready", WaitDone: "done"}

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	info := core.StepInfo{
		Accepts:  core.Accepts{Extensions: []string{".md", ".txt"}},
		Produces: []core.StepProduct{{Role: RoleRequests, Label: "Request", Kind: core.KindDocument, Many: true}},
		Vars: []core.StepVar{
			{Name: "items", Label: "Item IDs (comma-separated)", Type: core.ValueText},
			{Name: "titles", Label: "Item titles (one per line)", Type: core.ValueText},
		},
		Secrets: []core.StepSecret{}, Templates: []string{"/text"}, Warnings: []string{}, Summary: "Queue features",
	}
	o, err := decodeQueue(options)
	if err != nil {
		return info, err
	}
	info.NoFiles = strings.TrimSpace(o.Text) != ""
	if err := checkQueue(o); err != nil {
		return info, err
	}
	p, found, err := m.project(context.Background(), o.Project)
	if err != nil {
		return info, err
	}
	name := o.Project
	if found {
		name = p.Name
		if !p.Armed {
			info.Warnings = append(info.Warnings, name+" isn't armed in Foundry yet")
		}
	}
	info.Summary = fmt.Sprintf("Queue in %s (wait until %s)", name, waitLabel[o.WaitUntil])
	return info, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeQueue(req.Options)
	if err != nil {
		return nil, err
	}
	if err := checkQueue(o); err != nil {
		return nil, err
	}
	if m.f == nil {
		return nil, errNotReady
	}
	if _, _, err := m.project(ctx, o.Project); err != nil {
		return nil, err
	}
	paths := make([]string, 0, len(req.Item.Files))
	for _, f := range req.Item.Files {
		paths = append(paths, f.Path)
	}
	key := cellKey(req.RunID, req.StepID, req.Item.Index)
	if req.RunID == "" {
		key = ""
	}

	items, err := m.linked(ctx, o.Project, key)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		texts, err := requestTexts(o, paths, req.Item.Vars)
		if err != nil {
			return nil, err
		}
		items, err = m.queue(ctx, o, texts, key)
		if err != nil {
			return nil, err
		}
	}
	if o.WaitUntil != WaitQueued {
		items = m.refresh(ctx, items)
		if err := waitError(items, o.WaitUntil); err != nil {
			return nil, err
		}
	}
	ids := make([]string, len(items))
	for i, it := range items {
		ids[i] = it.ID
	}
	opts := o
	opts.Items = ids
	return []core.StepJob{{Inputs: paths, Options: opts}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, p := range job.Inputs {
		res.Files = append(res.Files, core.RunFile{Path: p, Name: filepath.Base(p), Kind: core.KindDocument,
			Role: RoleRequests, RoleLabel: "Request"})
	}
	var r QueueResult
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "The queue step returned an unreadable result")
		}
	}
	res.Vars["items"] = strings.Join(r.Items, ", ")
	res.Vars["titles"], _ = core.CapVar(strings.Join(r.Titles, "\n"))
	return res, nil
}

// requestTexts reads the step's request files (or its text when there are none)
// and splits them into requests.
func requestTexts(o JobOptions, paths []string, vars map[string]string) ([]string, error) {
	var out []string
	if len(paths) == 0 {
		text, _ := core.ExpandVars(o.Text, vars)
		out = splitRequests(text, o.Split)
	}
	for _, p := range paths {
		text, err := readRequestFile(p)
		if err != nil {
			return nil, err
		}
		out = append(out, splitRequests(text, o.Split)...)
	}
	if len(out) == 0 {
		return nil, core.ValidationError("There is nothing to queue", nil).
			WithHint("Give the step a request file with some text, or type the request into the step")
	}
	if len(out) > maxQueuedPerStep {
		return nil, core.ValidationError(fmt.Sprintf("That is %d requests; queue at most %d at once", len(out), maxQueuedPerStep), nil)
	}
	return out, nil
}

func readRequestFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", core.Errorf(core.CodeNotFound, "Couldn't open %s", filepath.Base(path)).WithCause(err)
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxRequestFileBytes+1))
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
	}
	if len(b) > maxRequestFileBytes {
		return "", core.ValidationError(filepath.Base(path)+" is bigger than 1 MiB", nil)
	}
	return string(b), nil
}

// queue adds one item per request (in order) and returns them.
func (m *Module) queue(ctx context.Context, o JobOptions, texts []string, key string) ([]foundry.Item, error) {
	in := make([]foundry.NewItem, len(texts))
	for i, t := range texts {
		in[i] = foundry.NewItem{ProjectID: o.Project, Request: withMarker(t, key, i), Quick: o.Quick}
	}
	items, err := m.f.AddItems(ctx, in)
	if err != nil {
		return nil, err
	}
	return items, nil
}

// linked finds the items a cell queued earlier (by its marker), in order.
func (m *Module) linked(ctx context.Context, project, key string) ([]foundry.Item, error) {
	if key == "" {
		return nil, nil
	}
	all, err := m.f.Items(ctx, foundry.ItemFilter{ProjectID: project, DoneSince: 1})
	if err != nil {
		return nil, err
	}
	type found struct {
		n  int
		it foundry.Item
	}
	var fs []found
	for _, it := range all {
		if n, ok := markerOrder(it.Request, key); ok {
			fs = append(fs, found{n, it})
		}
	}
	sort.Slice(fs, func(i, j int) bool { return fs[i].n < fs[j].n })
	out := make([]foundry.Item, len(fs))
	for i, f := range fs {
		out[i] = f.it
	}
	return out, nil
}

// refresh re-reads items; one that can't be read keeps its last known state.
func (m *Module) refresh(ctx context.Context, items []foundry.Item) []foundry.Item {
	out := make([]foundry.Item, len(items))
	for i, it := range items {
		out[i] = it
		if cur, err := m.f.Item(ctx, it.ID); err == nil && cur.ID == it.ID {
			out[i] = cur
		}
	}
	return out
}

func reached(s foundry.Stage, until WaitUntil) bool {
	switch until {
	case WaitReady:
		return s == foundry.StageReady || s == foundry.StageDeploying || s == foundry.StageDone
	case WaitDone:
		return s == foundry.StageDone
	}
	return true
}

var stageWords = map[foundry.Stage]string{
	foundry.StageSpecReview: "spec review",
	foundry.StageYourCheck:  "your check",
	foundry.StageReady:      "ready to deploy",
	foundry.StageStuck:      "stuck",
	foundry.StagePaused:     "paused",
}

// waitError is nil when every live item reached the stage; else the wait.
func waitError(items []foundry.Item, until WaitUntil) error {
	var live, you, busy []foundry.Item
	for _, it := range items {
		if it.Stage == foundry.StageAbandoned {
			continue
		}
		live = append(live, it)
		switch {
		case reached(it.Stage, until):
		case it.Stage.NeedsYou() || it.Stage == foundry.StagePaused:
			you = append(you, it)
		default:
			busy = append(busy, it)
		}
	}
	if len(live) == 0 {
		return core.ValidationError("Every queued item was abandoned", nil)
	}
	if len(you) > 0 {
		ids := make([]string, len(you))
		notes := make([]string, len(you))
		for i, it := range you {
			ids[i] = it.ID
			notes[i] = it.ID + ": " + stageWords[it.Stage]
		}
		verb := "are"
		if len(you) == 1 {
			verb = "is"
		}
		return core.ErrWaitingForYou(fmt.Sprintf("%s %s waiting for your review", joinIDs(ids), verb), strings.Join(notes, " · ")+". Open Foundry to continue")
	}
	if len(busy) > 0 {
		if len(busy) == 1 {
			return core.ErrWaiting(fmt.Sprintf("%s is %s", busy[0].ID, strings.ToLower(stageLabel(busy[0].Stage))), "")
		}
		return core.ErrWaiting(fmt.Sprintf("%d items are still being worked on", len(busy)), "")
	}
	return nil
}

func stageLabel(s foundry.Stage) string {
	switch s {
	case foundry.StageQueued:
		return "queued"
	case foundry.StageSpeccing:
		return "being specced"
	case foundry.StageBuilding, foundry.StageFixing, foundry.StageReworking:
		return "being built"
	case foundry.StageVerifying:
		return "being verified"
	case foundry.StageDeploying:
		return "deploying"
	}
	return string(s)
}

// runQueue is the "Queue features" job. Normally PrepareStep has queued the
// items already (opts.Items) and the job only reports them; a job submitted
// directly (no Items) queues its request files or text itself.
func (m *Module) runQueue(ctx context.Context, job *core.JobContext) error {
	o, err := decodeQueue(job.Options)
	if err != nil {
		return err
	}
	if m.f == nil {
		return errNotReady
	}
	var items []foundry.Item
	if len(o.Items) > 0 {
		for _, id := range o.Items {
			it, err := m.f.Item(ctx, id)
			if err != nil {
				return err
			}
			items = append(items, it)
		}
	} else {
		if strings.TrimSpace(o.Project) == "" {
			return core.ValidationError("Choose a project", map[string]string{"project": "Choose a project"})
		}
		texts, err := requestTexts(o, job.Inputs, nil)
		if err != nil {
			return err
		}
		if items, err = m.queue(ctx, o, texts, ""); err != nil {
			return err
		}
	}
	res := QueueResult{Items: []string{}, Titles: []string{}}
	for _, it := range items {
		res.Items = append(res.Items, it.ID)
		res.Titles = append(res.Titles, it.Title)
		job.Logf("%s  %s  (%s)", it.ID, it.Title, it.Stage)
	}
	job.SetTitle(fmt.Sprintf("Queued %d in Foundry", len(items)))
	return job.SetResult(res)
}

// ── Deploy ready items ──

// StepDefaults implements core.Chainable.
func (d *deployModule) StepDefaults() any { return DeployOptions{} }

// DescribeStep implements core.Chainable.
func (d *deployModule) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	info := core.StepInfo{
		Accepts: core.Accepts{Extensions: []string{}, Any: true}, NoFiles: true,
		Produces: []core.StepProduct{{Role: RoleDeployLog, Label: "Deploy log", Kind: core.KindDocument, Exts: []string{".txt"}}},
		Vars:     []core.StepVar{}, Secrets: []core.StepSecret{},
		Templates: []string{}, Warnings: []string{}, Summary: "Deploy ready items",
	}
	o, err := core.DecodeOptionsJSON[DeployOptions](options)
	if err != nil {
		return info, err
	}
	if strings.TrimSpace(o.Project) == "" {
		return info, core.ValidationError("Choose a project", map[string]string{"project": "Choose a project"})
	}
	p, found, err := d.m.project(context.Background(), o.Project)
	if err != nil {
		return info, err
	}
	name := o.Project
	if found {
		name = p.Name
		if len(p.DeployCmd) == 0 {
			info.Warnings = append(info.Warnings, name+" has no deploy command; ready items are only marked done")
		}
	}
	info.Summary = "Deploy ready items in " + name
	return info, nil
}

// PrepareStep implements core.Chainable: one job, whatever files arrive.
func (d *deployModule) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := core.DecodeOptionsJSON[DeployOptions](req.Options)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(o.Project) == "" {
		return nil, core.ValidationError("Choose a project", map[string]string{"project": "Choose a project"})
	}
	if d.m.f == nil {
		return nil, errNotReady
	}
	return []core.StepJob{{Inputs: []string{}, Options: o}}, nil
}

// StepOutputs implements core.Chainable: the deploy log, when there was one.
func (d *deployModule) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: filepath.Base(out.Path), Kind: core.KindDocument,
			Role: RoleDeployLog, RoleLabel: "Deploy log", OutputID: out.ID})
	}
	return res, nil
}

// pollEvery is how often runDeploy looks at the items it deploys (tests shorten it).
var pollEvery = 2 * time.Second

// DeployResult is a deploy job's result.
type DeployResult struct {
	Deployed []string `json:"deployed"` // reached done
	Failed   []string `json:"failed"`   // stuck, paused or abandoned meanwhile
}

// runDeploy deploys every ready item of the project, waits until each
// settles and writes the deploy runs' terminal text to a .txt output.
func (m *Module) runDeploy(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[DeployOptions](job)
	if err != nil {
		return err
	}
	if m.f == nil {
		return errNotReady
	}
	if strings.TrimSpace(o.Project) == "" {
		return core.ValidationError("Choose a project", map[string]string{"project": "Choose a project"})
	}
	started := time.Now().Add(-2 * time.Second).UnixMilli()
	ready, err := m.f.Items(ctx, foundry.ItemFilter{ProjectID: o.Project, Stages: []foundry.Stage{foundry.StageReady}})
	if err != nil {
		return err
	}
	if len(ready) == 0 {
		job.Log(core.StreamSystem, "No items are ready to deploy.")
		job.SetTitle("Nothing ready to deploy")
		return job.SetResult(DeployResult{Deployed: []string{}, Failed: []string{}})
	}
	sort.Slice(ready, func(i, j int) bool {
		return ready[i].Priority < ready[j].Priority || ready[i].Priority == ready[j].Priority && ready[i].ID < ready[j].ID
	})
	ids := make([]string, len(ready))
	for i, it := range ready {
		ids[i] = it.ID
	}
	job.SetTitle(fmt.Sprintf("Deploying %d item(s)", len(ids)))
	job.Logf("Deploying %s", joinIDs(ids))
	if err := m.f.Deploy(ctx, ids, false); err != nil {
		return err
	}

	res := DeployResult{Deployed: []string{}, Failed: []string{}}
	pending := append([]string{}, ids...)
	for len(pending) > 0 {
		var still []string
		for _, id := range pending {
			it, err := m.f.Item(ctx, id)
			if err != nil {
				return err
			}
			switch it.Stage {
			case foundry.StageDone:
				res.Deployed = append(res.Deployed, id)
				job.Logf("%s deployed", id)
			case foundry.StageStuck, foundry.StagePaused, foundry.StageAbandoned:
				res.Failed = append(res.Failed, id)
				job.Logf("%s did not deploy (%s)", id, it.Stage)
			default: // ready (about to start) or deploying
				still = append(still, id)
			}
		}
		pending = still
		if len(pending) == 0 {
			break
		}
		job.Progress(float64(len(ids)-len(pending))/float64(len(ids)), "Deploying "+joinIDs(pending))
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(pollEvery):
		}
	}

	if text := m.deployLog(ctx, ids, started); text != "" {
		path := core.UniquePath(job.OutputDir, "Deploy log "+safeName(o.Project)+" "+time.Now().Format("2006-01-02 15-04-05"), ".txt")
		if err := writeText(path, text); err != nil {
			return err
		}
		if _, err := job.Output(path); err != nil {
			return err
		}
	}
	if err := job.SetResult(res); err != nil {
		return err
	}
	if len(res.Failed) > 0 {
		return core.Errorf(core.CodeInternal, "%s didn't deploy", joinIDs(res.Failed)).
			WithHint("Open Foundry to see the deploy log, then retry")
	}
	return nil
}
