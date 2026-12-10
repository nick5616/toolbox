package foundry

import (
	"fmt"
	"time"
)

// claimWaitDenials is how often the same file may be denied before the item
// waits for it (SPEC §6.4).
const claimWaitDenials = 3

// idleClaimRelease is how long a paused or stuck item keeps its claims.
const idleClaimRelease = 30 * time.Second

// pollClaims reads the hook's denials, counts collisions and makes an item
// wait on a file it keeps being denied (SPEC §6.4).
func (e *Engine) pollClaims() {
	if e.o.Claims == nil {
		return
	}
	projects := map[string]bool{}
	for _, st := range e.items {
		if st.it.Stage.buildSide() {
			projects[st.it.ProjectID] = true
		}
	}
	for p := range projects {
		dens, err := e.o.Claims.Denials(p)
		if err != nil {
			e.logf("foundry: denials: %v", err)
			continue
		}
		for _, d := range dens {
			st := e.items[d.Item]
			if st == nil {
				continue
			}
			st.denials[d.Path]++
			if st.denials[d.Path] == 1 {
				e.count(d.Item, CountCollision, 1)
			}
			if st.denials[d.Path] >= claimWaitDenials && st.waitClaim == "" && st.cur != nil && buildSideKind(st.cur.kind) {
				st.waitFile, st.waitHolder, st.waitSince = d.Path, d.Holder, e.now()
				st.waitClaim = fmt.Sprintf("%s holds %s", d.Holder, d.Path)
				st.cur.cancel("claimwait")
				e.save(st)
			}
		}
	}
	e.breakDeadlocks()
}

// breakDeadlocks makes the newer of two items waiting on each other yield: its
// claims are released and it waits for the older item's checkpoint.
func (e *Engine) breakDeadlocks() {
	for _, a := range e.items {
		if a.waitFile == "" || a.waitHolder == "" {
			continue
		}
		b := e.items[a.waitHolder]
		if b == nil || b.waitFile == "" || b.waitHolder != a.it.ID {
			continue
		}
		newer, older := a, b
		if a.it.CreatedAt < b.it.CreatedAt || (a.it.CreatedAt == b.it.CreatedAt && a.it.ID < b.it.ID) {
			newer, older = b, a
		}
		if e.o.Claims != nil {
			_ = e.o.Claims.ReleaseItem(newer.it.ProjectID, newer.it.ID)
		}
		e.count(newer.it.ID, CountClaimWaitMs, e.now().Sub(newer.waitSince).Milliseconds())
		e.count(newer.it.ID, CountCollision, 1)
		file := newer.waitFile
		newer.waitFile, newer.waitHolder = "", ""
		newer.waitItem, newer.waitCommits = older.it.ID, len(older.it.Commits)
		newer.waitClaim = fmt.Sprintf("Waiting for %s's next checkpoint", older.it.ID)
		newer.nextPrompt = fmt.Sprintf("%s and you were each waiting for the other's files, so your claims were released. Continue with files nobody else needs first; %s is yours again once it is free.", older.it.ID, file)
		e.save(newer)
		return
	}
}

// tickWaits ends waits whose reason is gone.
func (e *Engine) tickWaits() {
	now := e.now()
	for _, st := range e.items {
		it := st.it
		if st.waitFile != "" {
			var holders map[string]string
			if e.o.Claims != nil {
				holders, _ = e.o.Claims.Holders(it.ProjectID)
			}
			if h := holders[st.waitFile]; h == "" || h == it.ID {
				e.count(it.ID, CountClaimWaitMs, now.Sub(st.waitSince).Milliseconds())
				if e.o.Claims != nil {
					_, _ = e.o.Claims.Claim(it.ProjectID, it.ID, []string{st.waitFile})
				}
				st.nextPrompt = fmt.Sprintf("%s is free now.", st.waitFile)
				st.denials[st.waitFile] = 0
				st.waitFile, st.waitHolder, st.waitClaim = "", "", ""
				e.save(st)
			}
		}
		if st.waitItem != "" {
			o := e.items[st.waitItem]
			if o == nil || !o.it.Stage.buildSide() || len(o.it.Commits) > st.waitCommits {
				st.waitItem, st.waitClaim = "", ""
				if it.Stage == StageVerifying && st.phase == phaseWaitOther {
					st.phase = ""
				}
				e.save(st)
			}
		}
	}
}

// tickIdleClaims releases the claims of paused and stuck items 30 s after
// they stopped running.
func (e *Engine) tickIdleClaims() {
	if e.o.Claims == nil {
		return
	}
	for _, st := range e.items {
		if st.it.Stage != StagePaused && st.it.Stage != StageStuck {
			continue
		}
		if st.cur != nil || st.released {
			continue
		}
		if st.idleSince.IsZero() {
			st.idleSince = e.now()
			continue
		}
		if e.now().Sub(st.idleSince) >= idleClaimRelease {
			_ = e.o.Claims.ReleaseItem(st.it.ProjectID, st.it.ID)
			st.released = true
		}
	}
}
