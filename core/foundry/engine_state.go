package foundry

import (
	"context"
	"strings"
	"sync"
	"time"

	"toolbox/core/foundry/agent"
)

// itemState is the loop's working state for one item: the persisted Item plus
// what is only meaningful while the engine runs.
type itemState struct {
	it    *Item
	cur   *activeRun // the run or task in flight for this item
	phase string     // sub-phase inside verifying (see verify.go)

	triaged, triageChecked bool
	tickets                []Ticket     // current fix tickets
	general                string       // rework: the general note
	notes                  []ReviewNote // spec send-back notes
	testCmd                []string     // the build's own test command
	lastSig                string       // signature of the last failing test output
	flakyRerun             bool
	criticDone             bool
	fixKind                RunKind // fix or escalate while stage = fixing

	nextPrompt  string // overrides the next resumed run's message
	resumeNote  bool   // the next run continues an interrupted one
	schemaTries map[RunKind]int
	retryResume string
	failures    int
	notBefore   time.Time

	waitClaim, waitPre, waitSched string
	waitFile, waitHolder          string
	waitSince                     time.Time
	waitItem                      string
	waitCommits                   int
	denials                       map[string]int
	anyway                        bool
	gateSince                     int64
	idleSince                     time.Time
	released                      bool
	wheel                         bool
	testOut                       string
	testExit                      int
	abandoning                    bool
}

func newItemState(it *Item) *itemState {
	if it.Checks == nil {
		it.Checks = []ManualTest{}
	}
	if it.Commits == nil {
		it.Commits = []string{}
	}
	if it.Touched == nil {
		it.Touched = []string{}
	}
	if it.Critic == nil {
		it.Critic = []Finding{}
	}
	return &itemState{it: it, schemaTries: map[RunKind]int{}, denials: map[string]int{}, gateSince: it.UpdatedAt}
}

// refreshWaiting recomputes Item.Waiting from the reasons the item can't move.
func (st *itemState) refreshWaiting() {
	w := ""
	switch {
	case st.cur != nil, !st.it.Stage.runs():
	case st.waitClaim != "":
		w = st.waitClaim
	case st.waitPre != "":
		w = st.waitPre
	default:
		w = st.waitSched
	}
	st.it.Waiting = w
}

// runs is true for stages where Foundry itself is doing the work.
func (s Stage) runs() bool {
	switch s {
	case StageQueued, StageSpeccing, StageBuilding, StageVerifying, StageFixing, StageReworking, StageDeploying:
		return true
	}
	return false
}

// buildSide is true for stages whose agents edit the shared tree.
func (s Stage) buildSide() bool {
	return s == StageBuilding || s == StageVerifying || s == StageFixing || s == StageReworking
}

func buildSideKind(k RunKind) bool {
	switch k {
	case agent.KindBuild, agent.KindFix, agent.KindRework, agent.KindEscalate:
		return true
	}
	return false
}

// activeRun is a run or deterministic task in flight. Its fields below the
// mutex are written by its goroutine and read by the loop.
type activeRun struct {
	id     string
	kind   RunKind
	agent  bool // an agent run (counts against MaxAgents)
	itemID string
	proj   string
	st     *itemState
	ctx    context.Context
	stop   context.CancelFunc
	done   chan struct{}
	term   *termBuf

	mu           sync.Mutex
	rec          RunRecord
	run          agent.Run
	reason       string // why the engine cancelled it
	touched      map[string]struct{}
	limited      bool
	resetsAt     int64
	usedAPI      bool
	textTurns    int
	stalled      bool
	lastEmit     time.Time
	out          []byte // captured output of a task (tail)
	initModel    string
	initSession  string
	denied       int
	apiKeySource string
	started      bool // a record exists (the run really began)
	detached     bool // not the item's current run (retro)
	cancelHook   func()
}

// cancel asks the run to stop; reason says why (pause, abandon, stop, user…).
func (ar *activeRun) cancel(reason string) {
	ar.mu.Lock()
	if ar.reason == "" {
		ar.reason = reason
	}
	r := ar.run
	ar.mu.Unlock()
	if r != nil {
		r.Cancel()
		return
	}
	ar.stop()
}

func (ar *activeRun) cancelReason() string {
	ar.mu.Lock()
	defer ar.mu.Unlock()
	return ar.reason
}

type deployGroup struct {
	project string
	ids     []string
	ar      *activeRun
	anyway  bool
}

type retroReq struct {
	itemID  string
	trigger string
	tickets []Ticket
	notes   []ReviewNote
	broken  []ManualTest
}

type dayTotals struct {
	Key string
	USD float64
	API float64
}

func (c Cost) addRecord(usd float64, api bool) Cost {
	c.USD += usd
	if api {
		c.APIUSD += usd
	} else {
		c.PlanUSD += usd
	}
	return c
}

func joinNonEmpty(sep string, parts ...string) string {
	var out []string
	for _, p := range parts {
		if strings.TrimSpace(p) != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, sep)
}
