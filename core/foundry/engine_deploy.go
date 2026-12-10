package foundry

import (
	"context"
	"fmt"
	"strings"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// Deploy moves ready items to deploying; the project settles, then its deploy
// command runs once for everything deploying there (SPEC §7.4).
func (e *Engine) Deploy(ctx context.Context, ids []string, anyway bool) error {
	if len(ids) == 0 {
		return core.ValidationError("Choose what to deploy", nil)
	}
	return e.do(func() error {
		var sts []*itemState
		for _, id := range ids {
			st, err := e.state(id)
			if err != nil {
				return err
			}
			if st.it.Stage != StageReady {
				return wrongStage(st, "deployed")
			}
			p := e.projs[st.it.ProjectID]
			switch {
			case p == nil || p.Missing:
				return core.ValidationError("The project is missing", nil)
			case len(p.DeployCmd) == 0:
				return core.ValidationError("This project has no deploy command", map[string]string{"deployCmd": "Add one in the project's settings, or use Mark done"})
			case !p.Armed || p.Approval != ApprovalHash(*p):
				return core.ValidationError("Approve the project's commands first", map[string]string{"projectId": "Not armed"})
			}
			sts = append(sts, st)
		}
		for _, st := range sts {
			st.anyway = anyway
			e.setStage(st, StageDeploying)
			e.save(st)
		}
		return nil
	})
}

// settling is true while a project has items waiting to deploy: no new
// build-side runs or tests start there.
func (e *Engine) settling(project string) bool {
	for _, st := range e.items {
		if st.it.ProjectID == project && st.it.Stage == StageDeploying && !st.abandoning {
			return true
		}
	}
	return false
}

// projectBusy is true while build-side work is running in a project.
func (e *Engine) projectBusy(project string) bool {
	if e.verifyOwner[project] != "" {
		return true
	}
	for _, ar := range e.runs {
		if ar.proj != project || ar.st == nil || ar.detached {
			continue
		}
		if ar.st.it.Stage == StageDeploying {
			continue
		}
		if buildSideKind(ar.kind) || ar.kind == agent.KindVerify || ar.kind == agent.KindTests || ar.kind == "commit" {
			return true
		}
	}
	return false
}

func (e *Engine) scheduleDeploys() {
	byProj := map[string][]*itemState{}
	for _, st := range e.items {
		if st.it.Stage == StageDeploying && st.cur == nil && !st.abandoning {
			byProj[st.it.ProjectID] = append(byProj[st.it.ProjectID], st)
		}
	}
	for pid, sts := range byProj {
		if e.deploys[pid] != nil {
			continue
		}
		proj := e.projs[pid]
		anyway := false
		for _, st := range sts {
			anyway = anyway || st.anyway
		}
		if proj == nil || proj.Missing || len(proj.DeployCmd) == 0 || !proj.Armed || proj.Approval != ApprovalHash(*proj) {
			for _, st := range sts {
				e.stick(st, core.Errorf(core.CodeValidation, "The project's deploy command isn't approved").
					WithHint("Arm the project again, then Retry"))
			}
			continue
		}
		if !anyway && e.projectBusy(pid) {
			for _, st := range sts {
				st.waitSched = "Waiting for running work in this project to reach a checkpoint"
			}
			continue
		}
		e.startDeploy(proj, sts, anyway)
	}
}

func (e *Engine) startDeploy(proj *Project, sts []*itemState, anyway bool) {
	ids := make([]string, len(sts))
	for i, st := range sts {
		ids[i] = st.it.ID
	}
	g := &deployGroup{project: proj.ID, ids: ids, anyway: anyway}
	e.deploys[proj.ID] = g
	if e.o.Claims != nil {
		_ = e.o.Claims.SetQuiet(proj.ID, "deploy")
	}
	dir, argv, pid := proj.Path, append([]string(nil), proj.DeployCmd...), proj.ID
	ar := e.spawnTask(nil, agent.KindDeploy, pid, ids[0], true,
		func(ctx context.Context, ar *activeRun) taskOut {
			out := e.runCommand(ctx, ar, dir, argv, e.deployTimeout)
			if out.err == nil && out.exit == 0 && e.o.Git != nil {
				head, _, _ := e.o.Git.Head(ctx, dir)
				out.data = head
			}
			return out
		},
		func(ar *activeRun, out taskOut) { e.onDeployDone(g, ar, out) })
	g.ar = ar
	ar.cancelHook = func() { e.onDeployCancelled(g) }
	for _, st := range sts {
		st.cur = ar
		st.waitSched = ""
		st.anyway = false
	}
}

func (e *Engine) endDeploy(g *deployGroup) {
	delete(e.deploys, g.project)
	if e.o.Claims != nil {
		_ = e.o.Claims.ClearQuiet(g.project)
	}
	for _, id := range g.ids {
		if st := e.items[id]; st != nil && st.cur == g.ar {
			st.cur = nil
		}
	}
}

func (e *Engine) onDeployDone(g *deployGroup, ar *activeRun, out taskOut) {
	e.endDeploy(g)
	for _, id := range g.ids {
		st := e.items[id]
		if st == nil || st.it.Stage != StageDeploying {
			continue
		}
		if out.err == nil && out.exit == 0 {
			if h, ok := out.data.(string); ok {
				st.it.DeployedHead = h
			}
			e.finishItem(st)
			continue
		}
		hint := trimTo(strings.TrimSpace(string(tailBytes([]byte(ar.output()), 1500))), 1500)
		msg := fmt.Sprintf("The deploy failed (exit %d)", out.exit)
		if out.timedOut {
			msg = "The deploy timed out"
		} else if out.err != nil && out.exit == 0 {
			msg = "The deploy command couldn't run"
		}
		if hint == "" {
			hint = "Open the deploy's terminal for the log"
		}
		e.stick(st, core.Errorf(core.CodeToolFailed, "%s", msg).WithHint("Retry or Mark done. Log: "+hint))
	}
}

func (e *Engine) onDeployCancelled(g *deployGroup) {
	e.endDeploy(g)
	for _, id := range g.ids {
		st := e.items[id]
		if st == nil || st.it.Stage != StageDeploying {
			continue
		}
		e.stick(st, core.Errorf(core.CodeCancelled, "The deploy was cancelled").
			WithHint("Check whether it finished, then Retry or Mark done"))
	}
}
