package foundry

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

func notFound(what string) *core.AppError {
	return core.Errorf(core.CodeNotFound, "%s doesn't exist", what)
}

func (e *Engine) state(id string) (*itemState, error) {
	st := e.items[id]
	if st == nil {
		return nil, notFound("Item " + id)
	}
	return st, nil
}

func wrongStage(st *itemState, doing string) *core.AppError {
	return core.ValidationError(fmt.Sprintf("%s is %s, so it can't be %s", st.it.ID, st.it.Stage, doing), nil)
}

// ---- reading ----

// Items lists items from the store (which the loop keeps current).
func (e *Engine) Items(ctx context.Context, f ItemFilter) ([]Item, error) {
	return e.o.Store.Items(ctx, f)
}

// Item returns one item.
func (e *Engine) Item(ctx context.Context, id string) (Item, error) {
	it, ok, err := e.o.Store.Item(ctx, id)
	if err != nil {
		return Item{}, err
	}
	if !ok {
		return Item{}, notFound("Item " + id)
	}
	return it, nil
}

// ---- adding ----

// AddItems queues feature requests (SPEC §8.2). Triage and spec runs start by
// themselves.
func (e *Engine) AddItems(ctx context.Context, in []NewItem) ([]Item, error) {
	if len(in) == 0 {
		return []Item{}, nil
	}
	return doVal(e, func() ([]Item, error) {
		for _, n := range in {
			if e.projs[n.ProjectID] == nil {
				return nil, core.ValidationError("Choose a project", map[string]string{"projectId": "Unknown project"})
			}
			if strings.TrimSpace(n.Request) == "" {
				return nil, core.ValidationError("Write the feature request first", map[string]string{"request": "Empty"})
			}
		}
		out := make([]Item, 0, len(in))
		for _, n := range in {
			num, err := e.o.Store.NextItemNumber(ctx)
			if err != nil {
				return out, fmt.Errorf("numbering the item: %w", err)
			}
			req := strings.TrimSpace(n.Request)
			title := firstLineTitle(req)
			if title == "" {
				title = fmt.Sprintf("Item F-%d", num)
			}
			e.maxPriority++
			now := e.nowMs()
			it := &Item{ID: fmt.Sprintf("F-%d", num), ProjectID: n.ProjectID, Title: title, Request: req,
				Priority: e.maxPriority, Stage: StageQueued, Quick: n.Quick, Checks: []ManualTest{}, Commits: []string{},
				Touched: []string{}, Critic: []Finding{}, CreatedAt: now, UpdatedAt: now}
			st := newItemState(it)
			st.gateSince = 0
			e.items[it.ID] = st
			e.save(st)
			out = append(out, cloneItem(*it))
		}
		return out, nil
	})
}

func (e *Engine) SetPriority(ctx context.Context, id string, priority float64) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		st.it.Priority = priority
		if priority > e.maxPriority {
			e.maxPriority = priority
		}
		e.save(st)
		return nil
	})
}

func (e *Engine) SetQuick(ctx context.Context, id string, quick bool) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		st.it.Quick = quick
		e.save(st)
		return nil
	})
}

// ---- spec gate ----

func specDocPath(it Item) string {
	if s := slugify(it.Title, 40); s != "" {
		return "docs/foundry/" + it.ID + "-" + s + ".md"
	}
	return "docs/foundry/" + it.ID + ".md"
}

// ApproveSpec starts the build (SPEC §3.1). With SpecInRepo the spec is
// written into the repo and goes into the first checkpoint commit.
func (e *Engine) ApproveSpec(ctx context.Context, id string, version int) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageSpecReview {
			return wrongStage(st, "approved")
		}
		if version != 0 && version != it.SpecVersion {
			return core.ValidationError("That version isn't the latest", map[string]string{"version": fmt.Sprintf("The latest is v%d", it.SpecVersion)})
		}
		proj := e.projs[it.ProjectID]
		if proj == nil || !proj.Armed {
			return core.ValidationError("Arm the project first", map[string]string{"projectId": "Not armed"})
		}
		if proj.SpecInRepo && it.Spec != nil {
			rel := specDocPath(*it)
			abs := filepath.Join(proj.Path, filepath.FromSlash(rel))
			if err := writeFileAtomic(abs, []byte(it.Spec.Markdown+"\n")); err != nil {
				return fmt.Errorf("writing the spec into the repo: %w", err)
			}
			it.Touched = unionStrings(it.Touched, []string{rel})
		}
		st.criticDone = false
		e.setStage(st, StageBuilding)
		e.save(st)
		return nil
	})
}

// SendBackSpec returns the spec to Opus with notes (the session resumes).
func (e *Engine) SendBackSpec(ctx context.Context, id string, notes []ReviewNote) error {
	if len(notes) == 0 {
		return core.ValidationError("Add at least one note first", map[string]string{"notes": "Pin a note or answer a question"})
	}
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageSpecReview || it.Spec == nil {
			return wrongStage(st, "sent back")
		}
		sp := *it.Spec
		sp.Notes = append([]ReviewNote(nil), notes...)
		if err := e.writeSpec(it.ID, sp); err != nil {
			return fmt.Errorf("saving the notes: %w", err)
		}
		it.Spec = &sp
		st.notes = sp.Notes
		e.count(it.ID, CountSpecSendBack, 1)
		e.setStage(st, StageSpeccing)
		e.save(st)
		e.queueRetro(st, "the spec was sent back", nil, sp.Notes, nil)
		return nil
	})
}

// SaveSpecEdit makes your edits the next spec version.
func (e *Engine) SaveSpecEdit(ctx context.Context, id string, markdown string, acceptance []Criterion, tests []ManualTest) (Item, error) {
	if strings.TrimSpace(markdown) == "" {
		return Item{}, core.ValidationError("The spec can't be empty", map[string]string{"markdown": "Empty"})
	}
	return doVal(e, func() (Item, error) {
		st, err := e.state(id)
		if err != nil {
			return Item{}, err
		}
		it := st.it
		if (it.Stage != StageSpecReview && it.Stage != StageStuck) || it.Spec == nil {
			return Item{}, wrongStage(st, "edited")
		}
		sp := *it.Spec
		sp.Version, sp.By, sp.Markdown, sp.CreatedAt = it.SpecVersion+1, "you", markdown, e.nowMs()
		sp.Acceptance, sp.ManualTests, sp.Notes = acceptance, tests, []ReviewNote{}
		if sp.Acceptance == nil {
			sp.Acceptance = []Criterion{}
		}
		if sp.ManualTests == nil {
			sp.ManualTests = []ManualTest{}
		}
		for i := range sp.ManualTests {
			if sp.ManualTests[i].ID == "" {
				sp.ManualTests[i].ID = fmt.Sprintf("M%d", i+1)
			}
			sp.ManualTests[i].Result = CheckUntested
		}
		if err := e.writeSpec(it.ID, sp); err != nil {
			return Item{}, fmt.Errorf("saving the spec: %w", err)
		}
		e.adoptSpec(st, sp)
		if it.Stage == StageStuck && it.BuildSession != "" {
			st.nextPrompt = fmt.Sprintf("The spec was edited (version %d). Read it again and adjust your work:\n\n%s", sp.Version, trimTo(markdown, 20000))
		}
		e.save(st)
		return cloneItem(*it), nil
	})
}

// SpecVersions reads every stored version of an item's spec.
func (e *Engine) SpecVersions(ctx context.Context, id string) ([]Spec, error) {
	it, err := e.Item(ctx, id)
	if err != nil {
		return nil, err
	}
	out := []Spec{}
	for v := 1; v <= it.SpecVersion; v++ {
		if sp, ok := e.readSpec(id, v); ok {
			out = append(out, sp)
		}
	}
	return out, nil
}

// ---- your check ----

func validResult(r string) bool {
	switch r {
	case CheckUntested, CheckWorks, CheckBroken, CheckSkipped:
		return true
	}
	return false
}

func (e *Engine) MarkCheck(ctx context.Context, id, checkID, result, note string) (Item, error) {
	if !validResult(result) {
		return Item{}, core.ValidationError("Use works, broken or skipped", map[string]string{"result": result})
	}
	return doVal(e, func() (Item, error) {
		st, err := e.state(id)
		if err != nil {
			return Item{}, err
		}
		it := st.it
		if it.Stage != StageYourCheck {
			return Item{}, wrongStage(st, "checked")
		}
		for i := range it.Checks {
			if it.Checks[i].ID == checkID {
				it.Checks[i].Result, it.Checks[i].Note, it.Checks[i].Round = result, note, it.Round
				e.save(st)
				return cloneItem(*it), nil
			}
		}
		return Item{}, notFound("Check " + checkID)
	})
}

const maxShotBytes = 12 << 20

// AttachShot saves a pasted image beside the item and lists it on the card.
func (e *Engine) AttachShot(ctx context.Context, id, checkID string, png []byte) (Item, error) {
	if len(png) == 0 || len(png) > maxShotBytes {
		return Item{}, core.ValidationError("That image is empty or too large", nil)
	}
	return doVal(e, func() (Item, error) {
		st, err := e.state(id)
		if err != nil {
			return Item{}, err
		}
		it := st.it
		if it.Stage != StageYourCheck {
			return Item{}, wrongStage(st, "checked")
		}
		for i := range it.Checks {
			if it.Checks[i].ID != checkID {
				continue
			}
			dir := e.o.Paths.ShotsDir(id)
			name := fmt.Sprintf("%s-r%d-%d.png", checkID, it.Round, len(it.Checks[i].Shots)+1)
			path := filepath.Join(dir, name)
			if err := writeFileAtomic(path, png); err != nil {
				return Item{}, fmt.Errorf("saving the image: %w", err)
			}
			it.Checks[i].Shots = append(it.Checks[i].Shots, path)
			e.save(st)
			return cloneItem(*it), nil
		}
		return Item{}, notFound("Check " + checkID)
	})
}

func (e *Engine) ApproveCheck(ctx context.Context, id string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageYourCheck {
			return wrongStage(st, "approved")
		}
		for _, c := range it.Checks {
			switch c.Result {
			case CheckUntested:
				return core.ValidationError("Mark every check first", map[string]string{"checks": c.ID + " is untested"})
			case CheckBroken:
				return core.ValidationError("A check doesn't work: send it back instead", map[string]string{"checks": c.ID + " is broken"})
			}
		}
		e.setStage(st, StageReady)
		e.save(st)
		return nil
	})
}

func (e *Engine) SendBackCheck(ctx context.Context, id, note string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageYourCheck {
			return wrongStage(st, "sent back")
		}
		var broken []ManualTest
		for _, c := range it.Checks {
			if c.Result == CheckBroken {
				broken = append(broken, c)
			}
		}
		note = strings.TrimSpace(note)
		if len(broken) == 0 && note == "" {
			return core.ValidationError("Mark a check as not working or write a note", map[string]string{"note": "Empty"})
		}
		it.Round++
		it.FixLoops, it.Escalated = 0, false
		st.criticDone, st.general, st.lastSig, st.flakyRerun = false, note, "", false
		e.count(it.ID, CountCheckSendBack, 1)
		e.setStage(st, StageReworking)
		e.save(st)
		e.queueRetro(st, "sent back from your check: "+note, nil, nil, broken)
		return nil
	})
}

// ---- ready, deploy, done ----

func (e *Engine) MarkDone(ctx context.Context, id string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageReady && !(it.Stage == StageStuck && it.PausedFrom == StageDeploying) {
			return wrongStage(st, "marked done")
		}
		e.finishItem(st)
		return nil
	})
}

func (e *Engine) finishItem(st *itemState) {
	e.releaseVerify(st)
	e.setStage(st, StageDone)
	e.save(st)
	e.queueRetro(st, "done", nil, nil, nil)
}

// ---- pause, resume, retry, abandon ----

func (e *Engine) pauseItem(st *itemState, reason string) {
	it := st.it
	if it.Stage != StagePaused && it.Stage != StageStuck {
		it.PausedFrom = it.Stage
	}
	if st.cur != nil && st.cur.kind == "commit" {
		// A commit in flight finishes: cancelling git mid-write is worse.
	} else {
		e.cancelCur(st, reason)
	}
	e.releaseVerify(st)
	e.setStage(st, StagePaused)
}

func (e *Engine) Pause(ctx context.Context, id string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		switch st.it.Stage {
		case StagePaused:
			return nil
		case StageDone, StageAbandoned:
			return wrongStage(st, "paused")
		}
		e.pauseItem(st, "pause")
		e.save(st)
		return nil
	})
}

// Resume continues a paused item. On an item waiting because your own files
// are dirty it means "Build anyway" (SPEC §15).
func (e *Engine) Resume(ctx context.Context, id string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StagePaused {
			if it.Stage.buildSide() && st.waitPre != "" {
				st.anyway, st.waitPre, st.notBefore = true, "", time.Time{}
				e.save(st)
				return nil
			}
			return wrongStage(st, "resumed")
		}
		e.resumeFromPause(st)
		e.save(st)
		return nil
	})
}

func (e *Engine) resumeFromPause(st *itemState) {
	it := st.it
	to := it.PausedFrom
	if to == "" || to == StagePaused || to == StageStuck {
		to = StageQueued
	}
	st.wheel = false
	st.notBefore = time.Time{}
	e.setStage(st, to)
	switch to {
	case StageSpeccing, StageBuilding, StageFixing, StageReworking:
		st.resumeNote = true
	}
	if st.waitPre != "" {
		st.anyway = true
	}
}

// Retry takes a stuck item back to the stage it was in.
func (e *Engine) Retry(ctx context.Context, id string) error {
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		it := st.it
		if it.Stage != StageStuck {
			return wrongStage(st, "retried")
		}
		to := it.PausedFrom
		if to == "" || to == StagePaused || to == StageStuck {
			to = StageQueued
		}
		it.FixLoops, it.Escalated = 0, false
		st.failures, st.notBefore, st.lastSig, st.flakyRerun = 0, time.Time{}, "", false
		st.schemaTries = map[RunKind]int{}
		e.setStage(st, to)
		switch to {
		case StageSpeccing, StageBuilding, StageFixing, StageReworking:
			st.resumeNote = true
		}
		e.save(st)
		return nil
	})
}

// Abandon stops an item for good: runs are cancelled, claims released and,
// when asked, its commits reverted and its uncommitted files discarded
// (SPEC §7.3).
func (e *Engine) Abandon(ctx context.Context, id string, o AbandonOptions) error {
	type prep struct {
		dones   []chan struct{}
		proj    Project
		commits []string
		touched []string
		prev    Stage
	}
	pr, err := doVal(e, func() (prep, error) {
		st, err := e.state(id)
		if err != nil {
			return prep{}, err
		}
		it := st.it
		if it.Stage.Terminal() {
			return prep{}, wrongStage(st, "abandoned")
		}
		var p prep
		if pj := e.projs[it.ProjectID]; pj != nil {
			p.proj = *pj
		}
		p.commits = append([]string(nil), it.Commits...)
		p.touched = append([]string(nil), it.Touched...)
		p.prev = it.Stage
		st.abandoning = true
		if st.cur != nil {
			st.cur.cancel("abandon")
			p.dones = append(p.dones, st.cur.done)
		}
		for _, g := range e.deploys {
			for _, gid := range g.ids {
				if gid == id && g.ar != nil {
					g.ar.cancel("abandon")
					p.dones = append(p.dones, g.ar.done)
				}
			}
		}
		e.releaseVerify(st)
		return p, nil
	})
	if err != nil {
		return err
	}
	for _, d := range pr.dones {
		select {
		case <-d:
		case <-time.After(15 * time.Second):
		}
	}
	fail := func(err error) error {
		_ = e.do(func() error {
			if st := e.items[id]; st != nil {
				st.abandoning = false
				e.pauseItem(st, "abandon")
				e.save(st)
			}
			return nil
		})
		return err
	}
	g := e.o.Git
	if pr.proj.Path != "" && g != nil {
		if o.Discard && len(pr.touched) > 0 {
			status, err := g.Status(ctx, pr.proj.Path)
			if err != nil {
				return fail(fmt.Errorf("reading the repo's changes: %w", err))
			}
			var holders map[string]string
			if e.o.Claims != nil {
				_ = e.o.Claims.ReleaseItem(pr.proj.ID, id)
				holders, _ = e.o.Claims.Holders(pr.proj.ID)
			}
			dirty := map[string]bool{}
			for _, s := range status {
				dirty[filepathSlash(s)] = true
			}
			var paths []string
			for _, t := range pr.touched {
				if dirty[t] && (holders[t] == "" || holders[t] == id) {
					paths = append(paths, t)
				}
			}
			if len(paths) > 0 {
				if err := g.Restore(ctx, pr.proj.Path, paths); err != nil {
					return fail(fmt.Errorf("discarding the item's changes: %w", err))
				}
			}
		}
		if o.Revert && len(pr.commits) > 0 {
			shas := make([]string, len(pr.commits))
			for i, s := range pr.commits {
				shas[len(pr.commits)-1-i] = s
			}
			if _, err := g.Revert(ctx, pr.proj.Path, shas, "Revert "+id); err != nil {
				var ce *ConflictError
				if errors.As(err, &ce) {
					ae := core.Errorf(core.CodeConflict, "The revert conflicts with later changes").
						WithHint("These files changed since: " + strings.Join(firstN(ce.Files, 8), ", "))
					ae.Fields = map[string]string{"files": strings.Join(ce.Files, "\n")}
					return fail(ae)
				}
				return fail(fmt.Errorf("reverting %s: %w", id, err))
			}
		}
	}
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		st.abandoning = false
		e.releaseClaims(st)
		e.releaseVerify(st)
		e.setStage(st, StageAbandoned)
		e.save(st)
		return nil
	})
}

// ---- runs, transcripts, cancel ----

// Runs lists an item's runs, with the live state of those still running.
func (e *Engine) Runs(ctx context.Context, itemID string) ([]RunRecord, error) {
	runs, err := e.o.Store.Runs(ctx, itemID)
	if err != nil {
		return nil, err
	}
	live, lerr := doVal(e, func() (map[string]RunRecord, error) {
		m := map[string]RunRecord{}
		for id, ar := range e.runs {
			ar.mu.Lock()
			if ar.started && ar.itemID == itemID {
				m[id] = ar.rec
			}
			ar.mu.Unlock()
		}
		return m, nil
	})
	if lerr == nil {
		for i, r := range runs {
			if l, ok := live[r.ID]; ok {
				runs[i] = l
				delete(live, r.ID)
			}
		}
		for _, l := range live {
			runs = append(runs, l)
		}
	}
	sort.SliceStable(runs, func(i, j int) bool {
		if runs[i].StartedAt != runs[j].StartedAt {
			return runs[i].StartedAt < runs[j].StartedAt
		}
		return runs[i].ID < runs[j].ID
	})
	if runs == nil {
		runs = []RunRecord{}
	}
	return runs, nil
}

// Transcript pages a run's transcript.jsonl by line.
func (e *Engine) Transcript(runID string, offset, limit int) (TranscriptPage, error) {
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > 1000 {
		limit = 1000
	}
	f, err := os.Open(e.o.Paths.TranscriptFile(runID))
	if errors.Is(err, os.ErrNotExist) {
		return TranscriptPage{Lines: []string{}, Next: -1}, nil
	}
	if err != nil {
		return TranscriptPage{}, fmt.Errorf("opening the transcript: %w", err)
	}
	defer f.Close()
	r := bufio.NewReaderSize(f, 64<<10)
	page := TranscriptPage{Lines: []string{}, Next: -1}
	for i := 0; ; i++ {
		line, err := r.ReadString('\n')
		line = strings.TrimRight(line, "\r\n")
		if line != "" || err == nil {
			if i >= offset {
				if len(page.Lines) >= limit {
					page.Next = i
					return page, nil
				}
				page.Lines = append(page.Lines, line)
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				return page, nil
			}
			return page, fmt.Errorf("reading the transcript: %w", err)
		}
	}
}

// CancelRun stops one run. The run's item pauses (Resume continues from the
// session).
func (e *Engine) CancelRun(runID string) error {
	return e.do(func() error {
		ar := e.runs[runID]
		if ar == nil {
			return notFound("That run")
		}
		if st := ar.st; st != nil && !ar.detached && st.it.Stage.runs() && st.cur == ar {
			e.pauseItem(st, "user")
			e.save(st)
			return nil
		}
		ar.cancel("user")
		return nil
	})
}

// ---- take the wheel ----

// WheelCommand pauses the item and returns the interactive command for it.
func (e *Engine) WheelCommand(ctx context.Context, id string) (argv, env []string, dir string, err error) {
	type prep struct {
		spec agent.Spec
		done chan struct{}
	}
	pr, err := doVal(e, func() (prep, error) {
		st, err := e.state(id)
		if err != nil {
			return prep{}, err
		}
		it := st.it
		proj := e.projs[it.ProjectID]
		if proj == nil {
			return prep{}, notFound("The project")
		}
		kind, session := agent.KindBuild, it.BuildSession
		if it.Stage == StageSpeccing || it.Stage == StageSpecReview || (session == "" && it.SpecSession != "") {
			kind, session = agent.KindSpec, it.SpecSession
		}
		if session == "" {
			return prep{}, core.ValidationError("There's no session to take over yet", nil)
		}
		var p prep
		if st.cur != nil {
			p.done = st.cur.done
		}
		if !it.Stage.Terminal() && it.Stage != StagePaused {
			e.pauseItem(st, "wheel")
		}
		st.wheel = true
		e.save(st)
		req := startReq{kind: kind, proj: *proj, item: cloneItem(*it), resume: session}
		key := ""
		if e.currentBilling() == BillingAPI {
			key = e.apiKey()
		}
		req.dir = proj.Path
		p.spec = e.agentSpecBase("", &req, key)
		return p, nil
	})
	if err != nil {
		return nil, nil, "", err
	}
	if pr.done != nil {
		select {
		case <-pr.done:
		case <-time.After(10 * time.Second):
		case <-ctx.Done():
		}
	}
	argv, env, err = e.o.Runner.InteractiveArgs(pr.spec)
	if err != nil {
		return nil, nil, "", fmt.Errorf("preparing the interactive session: %w", err)
	}
	return argv, env, pr.spec.Dir, nil
}

// HandBack resumes an item after Take the wheel: what changed in the tree is
// re-read from git status.
func (e *Engine) HandBack(ctx context.Context, id string) error {
	type prep struct {
		proj Project
		it   Item
	}
	pr, err := doVal(e, func() (prep, error) {
		st, err := e.state(id)
		if err != nil {
			return prep{}, err
		}
		if st.it.Stage != StagePaused {
			return prep{}, wrongStage(st, "handed back")
		}
		var p prep
		if pj := e.projs[st.it.ProjectID]; pj != nil {
			p.proj = *pj
		}
		p.it = cloneItem(*st.it)
		return p, nil
	})
	if err != nil {
		return err
	}
	var changed []string
	if pr.proj.Path != "" && e.o.Git != nil {
		if status, err := e.o.Git.Status(ctx, pr.proj.Path); err == nil {
			var holders map[string]string
			if e.o.Claims != nil {
				holders, _ = e.o.Claims.Holders(pr.proj.ID)
			}
			for _, s := range status {
				s = filepathSlash(s)
				mine := holders[s] == id
				if !mine && pr.it.Spec != nil {
					for _, f := range pr.it.Spec.Files {
						if pathMatches(f, s) && holders[s] == "" {
							mine = true
						}
					}
				}
				if mine {
					changed = append(changed, s)
				}
			}
		}
	}
	return e.do(func() error {
		st, err := e.state(id)
		if err != nil {
			return err
		}
		if st.it.Stage != StagePaused {
			return wrongStage(st, "handed back")
		}
		st.it.Touched = unionStrings(st.it.Touched, changed)
		e.resumeFromPause(st)
		e.save(st)
		return nil
	})
}

// ---- changes ----

func (e *Engine) Changes(ctx context.Context, id string) (Change, error) {
	it, err := e.Item(ctx, id)
	if err != nil {
		return Change{}, err
	}
	projs, err := e.o.Store.Projects(ctx)
	if err != nil {
		return Change{}, err
	}
	var proj Project
	for _, p := range projs {
		if p.ID == it.ProjectID {
			proj = p
		}
	}
	ch := Change{Commits: []CommitInfo{}, Files: []FileDiff{}, Branch: it.Branch, Repo: proj.Path}
	if proj.Path == "" || e.o.Git == nil {
		return ch, nil
	}
	if len(it.Commits) > 0 {
		cs, err := e.o.Git.Commits(ctx, proj.Path, it.Commits)
		if err != nil {
			return ch, fmt.Errorf("reading the item's commits: %w", err)
		}
		ch.Commits = cs
	}
	var uncommitted []string
	if status, err := e.o.Git.Status(ctx, proj.Path); err == nil {
		dirty := map[string]bool{}
		for _, s := range status {
			dirty[filepathSlash(s)] = true
		}
		for _, t := range it.Touched {
			if dirty[t] {
				uncommitted = append(uncommitted, t)
			}
		}
	}
	if len(it.Commits) > 0 || len(uncommitted) > 0 {
		files, err := e.o.Git.Diff(ctx, proj.Path, it.Commits, uncommitted)
		if err != nil {
			return ch, fmt.Errorf("reading the item's diff: %w", err)
		}
		if files != nil {
			ch.Files = files
		}
	}
	return ch, nil
}
