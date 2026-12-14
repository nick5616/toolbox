package picks

// The four-round funnel ("Rounds", SPEC Phase 27 §3, §15). The UI owns it and
// writes votes; Go and TS derive the state with the same replay
// (frontend/src/tools/picks/rounds.ts), checked by the shared vectors in
// core/testdata/picks-rounds.json.

// FunnelVersion is the version of Funnel.
//   - 2 (2026-12-12): Round 1's cap defaults to two thirds of the photos instead of 400.
//   - 3 (2026-12-13): the sets round is split in two: Round 2 "Good enough" (only
//     what you mark goes on), Round 3 "Flaws" (cut), Round 4 the final.
const FunnelVersion = 3

// legacyCap1 is version 1's Round 1 cap; a version 1 funnel still at it is
// raised to DefaultCap1 on load.
const legacyCap1 = 400

// DefaultCap1 is Round 1's like cap for n photos: two thirds, rounded up.
func DefaultCap1(n int) int { return max(1, (2*n+2)/3) }

// Funnel is the four-round funnel ("Rounds"). It's a log of votes; both
// sides derive the state by replaying it, so Undo drops the last event.
type Funnel struct {
	Version int   `json:"version"` // FunnelVersion
	Started int64 `json:"started"` // Unix ms
	Cap1    int   `json:"cap1"`    // Round 1 like cap, default DefaultCap1 (2/3 of the photos), 1..MaxItems
	Cap4    int   `json:"cap4"`    // the final's like cap (= Doc.Target)
	Round   int   `json:"round"`   // the round on screen: 1..4; 5 = Report
	Reached int   `json:"reached"` // the furthest round opened (1..5)
	Seen1   int   `json:"seen1"`   // furthest wall position reached in Round 1 (-1 = none)
	// Visited2 and Visited3 are the set keys opened in Rounds 2 and 3;
	// Regroup clears them.
	Visited2 []int `json:"visited2"`
	Visited3 []int `json:"visited3"`
	// Set2 and Set3 are the set on screen in Rounds 2 and 3 (a set key); nil
	// = the first set with something to show.
	Set2     *int          `json:"set2,omitempty"`
	Set3     *int          `json:"set3,omitempty"`
	Events   []FunnelEvent `json:"events"`   // oldest first
	Finished int64         `json:"finished"` // when Finish was pressed (Unix ms; 0 = not yet)
	// Cap3 is version 2's name for Cap4; read only to migrate (always 0 after
	// normalize, so it's never written).
	Cap3 int `json:"cap3,omitempty"`
}

// FunnelEvent is one vote.
type FunnelEvent struct {
	R int   `json:"r"` // round 1..4
	I int   `json:"i"` // item index
	V int   `json:"v"` // 1 like / good enough / keep, -1 dislike / not / cut, 0 clear
	T int64 `json:"t"` // ms since Started
	// B is a batch number: the events of one mass operation (drag, range,
	// whole screen) share it and undo together; 0 = a single vote.
	B int `json:"b,omitempty"`
	// S = 1 makes a like (V = 1) a super like: a blue star on the photo in
	// that round and every round after it. 0 otherwise.
	S int `json:"s,omitempty"`
}

// FunnelState is what the votes come to (SPEC §15.1).
type FunnelState struct {
	V1, V2, V3, V4 []int  // each item's vote per round (-1, 0, 1)
	Liked1         []bool // liked in Round 1
	Good2          []bool // liked1 and marked good enough in Round 2: goes to Round 3
	Survives       []bool // good2 and not cut in Round 3: goes to the final
	Picked         []bool // survives and liked in the final
	Count1         int    // liked in Round 1
	Count2         int    // good enough
	Count3         int    // survivors (in the final)
	Count4         int    // picked
	// Super[r-1] is true for items whose standing vote in round r is a super
	// like (an event with S = 1).
	Super [4][]bool
}

// Starred reports whether item i carries a super like from round r or any
// round before it (what the wall of round r shows).
func (st FunnelState) Starred(i, r int) bool {
	for k := 0; k < r && k < 4; k++ {
		if i >= 0 && i < len(st.Super[k]) && st.Super[k][i] {
			return true
		}
	}
	return false
}

// ReplayFunnel derives the funnel's state from its events (SPEC §15.1).
// A nil funnel gives an all-zero state.
func ReplayFunnel(d *Doc) FunnelState {
	n := len(d.Items)
	st := FunnelState{V1: make([]int, n), V2: make([]int, n), V3: make([]int, n), V4: make([]int, n),
		Liked1: make([]bool, n), Good2: make([]bool, n), Survives: make([]bool, n), Picked: make([]bool, n)}
	for k := range st.Super {
		st.Super[k] = make([]bool, n)
	}
	f := d.Funnel
	if f == nil {
		return st
	}
	liked := 0 // items with v1 = 1
	good := func(i int) bool { return st.V1[i] == 1 && st.V2[i] == 1 }
	survives := func(i int) bool { return good(i) && st.V3[i] != -1 }
	picked := func() int { // surviving items with v4 = 1
		c := 0
		for i := range n {
			if st.V4[i] == 1 && survives(i) {
				c++
			}
		}
		return c
	}
	for _, e := range f.Events {
		if e.I < 0 || e.I >= n || e.V < -1 || e.V > 1 {
			continue
		}
		star := e.V == 1 && e.S == 1
		switch e.R {
		case 1:
			if e.V == 1 {
				if st.V1[e.I] == 1 {
					st.Super[0][e.I] = star // a like on a like only changes the star
					continue
				}
				if liked >= f.Cap1 {
					continue
				}
				liked++
			} else if st.V1[e.I] == 1 {
				liked--
			}
			st.V1[e.I] = e.V
			st.Super[0][e.I] = star
		case 2:
			if st.V1[e.I] != 1 {
				continue
			}
			st.V2[e.I] = e.V
			st.Super[1][e.I] = star
		case 3:
			if !good(e.I) {
				continue
			}
			st.V3[e.I] = e.V
			st.Super[2][e.I] = star
		case 4:
			if !survives(e.I) {
				continue
			}
			if e.V == 1 && st.V4[e.I] != 1 && picked() >= f.Cap4 {
				continue
			}
			st.V4[e.I] = e.V
			st.Super[3][e.I] = star
		}
	}
	// Going back can bring more than Cap4 earlier final likes back to life;
	// the earliest (by their latest like event) keep their place.
	over := picked() - f.Cap4
	if over > 0 {
		last := make([]int, n)
		for k, e := range f.Events {
			if e.R == 4 && e.I >= 0 && e.I < n && e.V == 1 {
				last[e.I] = k
			}
		}
		for over > 0 {
			worst := -1
			for i := range n {
				if st.V4[i] == 1 && survives(i) && (worst < 0 || last[i] > last[worst]) {
					worst = i
				}
			}
			st.V4[worst], st.Super[3][worst] = 0, false
			over--
		}
	}
	for i := range n {
		st.Liked1[i] = st.V1[i] == 1
		st.Good2[i] = good(i)
		st.Survives[i] = survives(i)
		st.Picked[i] = st.Survives[i] && st.V4[i] == 1
		if st.Liked1[i] {
			st.Count1++
		}
		if st.Good2[i] {
			st.Count2++
		}
		if st.Survives[i] {
			st.Count3++
		}
		if st.Picked[i] {
			st.Count4++
		}
	}
	return st
}

// normalize repairs a funnel loaded from the wire: older versions migrated,
// bad events dropped, caps, round and reached in range, Visited2/3
// deduplicated.
func (f *Funnel) normalize(n int) {
	if f.Cap1 < 1 {
		f.Cap1 = DefaultCap1(n)
	}
	// Version 1 capped Round 1 at 400 by default; raise a funnel still at
	// that default to two thirds of the photos (never lower it).
	if f.Version < 2 && f.Cap1 == legacyCap1 {
		f.Cap1 = max(legacyCap1, DefaultCap1(n))
	}
	if f.Version < 3 {
		f.migrateSplitSets(n)
	}
	f.Cap3 = 0
	f.Version = FunnelVersion
	f.Cap1 = min(f.Cap1, max(n, 1), MaxItems)
	if f.Cap4 < 1 {
		f.Cap4 = 1
	}
	f.Round = min(max(f.Round, 1), 5)
	f.Reached = min(max(f.Reached, f.Round), 5)
	f.Seen1 = min(max(f.Seen1, -1), n-1)
	ev := f.Events[:0:0]
	for _, e := range f.Events {
		if e.R >= 1 && e.R <= 4 && e.I >= 0 && e.I < n && e.V >= -1 && e.V <= 1 {
			if e.V != 1 || e.S != 1 {
				e.S = 0 // only a like can be super
			}
			ev = append(ev, e)
		}
	}
	f.Events = ev
	f.Visited2 = dedupKeys(f.Visited2)
	f.Visited3 = dedupKeys(f.Visited3)
}

func dedupKeys(keys []int) []int {
	seen := map[int]bool{}
	out := []int{}
	for _, k := range keys {
		if !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	return out
}

// migrateSplitSets turns a version 1–2 funnel (Sweep, Sets = cut, Final)
// into version 3 (Sweep, Good enough, Flaws, Final) (SPEC §15.1): old Round 2
// events become Round 3, old Round 3 events Round 4, and the screens move up
// one from the old final on. A funnel that had passed the old Sets round
// gets synthetic "good enough" votes so everything that went on still does.
func (f *Funnel) migrateSplitSets(n int) {
	passed := f.Reached >= 3
	if f.Round >= 3 {
		f.Round++
	}
	if f.Reached >= 3 {
		f.Reached++
	}
	if f.Cap3 > 0 && f.Cap4 < 1 {
		f.Cap4 = f.Cap3
	}
	f.Visited3 = []int{}
	nextB := 1
	for _, e := range f.Events {
		nextB = max(nextB, e.B+1)
	}
	out := make([]FunnelEvent, 0, len(f.Events)+n)
	v1 := make([]int, n)
	liked := 0
	inserted := false
	for _, e := range f.Events {
		old := e.R
		if old < 1 || old > 3 {
			continue // not a version 2 round
		}
		switch old {
		case 2:
			e.R = 3
		case 3:
			e.R = 4
		}
		if passed && !inserted && old != 1 {
			// Everything liked in Round 1 so far was good enough under the
			// old rules (it went on unless cut).
			for i := range n {
				if v1[i] == 1 {
					out = append(out, FunnelEvent{R: 2, I: i, V: 1, T: e.T, B: nextB})
				}
			}
			inserted = true
		}
		out = append(out, e)
		if old != 1 || e.I < 0 || e.I >= n || e.V < -1 || e.V > 1 {
			continue
		}
		// Round 1 replay (the same cap rule as ReplayFunnel) to know what is
		// liked at each point.
		was := v1[e.I]
		if e.V == 1 {
			if was == 1 || liked >= f.Cap1 {
				continue
			}
			liked++
		} else if was == 1 {
			liked--
		}
		v1[e.I] = e.V
		if inserted && e.V == 1 {
			// A photo liked after the old Sets round started went on too.
			out = append(out, FunnelEvent{R: 2, I: e.I, V: 1, T: e.T, B: e.B})
		}
	}
	if passed && !inserted {
		for i := range n {
			if v1[i] == 1 {
				out = append(out, FunnelEvent{R: 2, I: i, V: 1, B: nextB})
			}
		}
	}
	f.Events = out
}
