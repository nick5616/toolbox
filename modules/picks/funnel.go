package picks

// The three-round funnel ("Rounds", SPEC Phase 27 §3). The UI owns it and
// writes votes; Go and TS derive the state with the same replay
// (frontend/src/tools/picks/rounds.ts), checked by the shared vectors in
// core/testdata/picks-rounds.json.

// FunnelVersion is the version of Funnel. Version 2 (2026-12-12): Round 1's
// cap defaults to two thirds of the photos instead of 400.
const FunnelVersion = 2

// legacyCap1 is version 1's Round 1 cap; a version 1 funnel still at it is
// raised to DefaultCap1 on load.
const legacyCap1 = 400

// DefaultCap1 is Round 1's like cap for n photos: two thirds, rounded up.
func DefaultCap1(n int) int { return max(1, (2*n+2)/3) }

// Funnel is the three-round funnel ("Rounds"). It's a log of votes; both
// sides derive the state by replaying it, so Undo drops the last event.
type Funnel struct {
	Version  int           `json:"version"`  // FunnelVersion
	Started  int64         `json:"started"`  // Unix ms
	Cap1     int           `json:"cap1"`     // Round 1 like cap, default DefaultCap1 (2/3 of the photos), 1..MaxItems
	Cap3     int           `json:"cap3"`     // Round 3 like cap (= Doc.Target)
	Round    int           `json:"round"`    // the round on screen: 1, 2, 3; 4 = Report
	Reached  int           `json:"reached"`  // the furthest round opened (1..4)
	Seen1    int           `json:"seen1"`    // furthest wall position reached in Round 1 (-1 = none)
	Visited2 []int         `json:"visited2"` // set keys opened in Round 2; cleared by Regroup
	Events   []FunnelEvent `json:"events"`   // oldest first
	Finished int64         `json:"finished"` // when Finish was pressed (Unix ms; 0 = not yet)
}

// FunnelEvent is one vote.
type FunnelEvent struct {
	R int   `json:"r"` // round 1..3
	I int   `json:"i"` // item index
	V int   `json:"v"` // 1 like / keep, -1 dislike / cut, 0 clear
	T int64 `json:"t"` // ms since Started
	// B is a batch number: the events of one mass operation (drag, range,
	// whole screen) share it and undo together; 0 = a single vote.
	B int `json:"b,omitempty"`
}

// FunnelState is what the votes come to (SPEC §3.2).
type FunnelState struct {
	V1, V2, V3 []int  // each item's vote per round (-1, 0, 1)
	Liked1     []bool // liked in Round 1
	Survives   []bool // goes to Round 3: liked1 and not cut in Round 2
	Picked3    []bool // survives and liked in Round 3
	Count1     int    // liked in Round 1
	Count2     int    // survivors
	Count3     int    // picked in Round 3
}

// ReplayFunnel derives the funnel's state from its events (SPEC §3.2).
// A nil funnel gives an all-zero state.
func ReplayFunnel(d *Doc) FunnelState {
	n := len(d.Items)
	st := FunnelState{V1: make([]int, n), V2: make([]int, n), V3: make([]int, n), Liked1: make([]bool, n), Survives: make([]bool, n), Picked3: make([]bool, n)}
	f := d.Funnel
	if f == nil {
		return st
	}
	liked := 0 // items with v1 = 1
	survives := func(i int) bool { return st.V1[i] == 1 && st.V2[i] != -1 }
	picked := func() int { // surviving items with v3 = 1
		c := 0
		for i := range n {
			if st.V3[i] == 1 && survives(i) {
				c++
			}
		}
		return c
	}
	for _, e := range f.Events {
		if e.I < 0 || e.I >= n || e.V < -1 || e.V > 1 {
			continue
		}
		switch e.R {
		case 1:
			if e.V == 1 {
				if st.V1[e.I] == 1 || liked >= f.Cap1 {
					continue
				}
				liked++
			} else if st.V1[e.I] == 1 {
				liked--
			}
			st.V1[e.I] = e.V
		case 2:
			if st.V1[e.I] != 1 {
				continue
			}
			st.V2[e.I] = e.V
		case 3:
			if !survives(e.I) {
				continue
			}
			if e.V == 1 && st.V3[e.I] != 1 && picked() >= f.Cap3 {
				continue
			}
			st.V3[e.I] = e.V
		}
	}
	// Going back can bring more than Cap3 earlier Round 3 likes back to life;
	// the earliest (by their latest like event) keep their place.
	over := picked() - f.Cap3
	if over > 0 {
		last := make([]int, n)
		for k, e := range f.Events {
			if e.R == 3 && e.I >= 0 && e.I < n && e.V == 1 {
				last[e.I] = k
			}
		}
		for over > 0 {
			worst := -1
			for i := range n {
				if st.V3[i] == 1 && survives(i) && (worst < 0 || last[i] > last[worst]) {
					worst = i
				}
			}
			st.V3[worst] = 0
			over--
		}
	}
	for i := range n {
		st.Liked1[i] = st.V1[i] == 1
		st.Survives[i] = survives(i)
		st.Picked3[i] = st.Survives[i] && st.V3[i] == 1
		if st.Liked1[i] {
			st.Count1++
		}
		if st.Survives[i] {
			st.Count2++
		}
		if st.Picked3[i] {
			st.Count3++
		}
	}
	return st
}

// normalize repairs a funnel loaded from the wire: bad events dropped, caps,
// round and reached in range, Visited2 deduplicated.
func (f *Funnel) normalize(n int) {
	if f.Cap1 < 1 {
		f.Cap1 = DefaultCap1(n)
	}
	// Version 1 capped Round 1 at 400 by default; raise a funnel still at
	// that default to two thirds of the photos (never lower it).
	if f.Version < 2 && f.Cap1 == legacyCap1 {
		f.Cap1 = max(legacyCap1, DefaultCap1(n))
	}
	f.Version = FunnelVersion
	f.Cap1 = min(f.Cap1, max(n, 1), MaxItems)
	if f.Cap3 < 1 {
		f.Cap3 = 1
	}
	f.Round = min(max(f.Round, 1), 4)
	f.Reached = min(max(f.Reached, f.Round), 4)
	f.Seen1 = min(max(f.Seen1, -1), n-1)
	ev := f.Events[:0:0]
	for _, e := range f.Events {
		if e.R >= 1 && e.R <= 3 && e.I >= 0 && e.I < n && e.V >= -1 && e.V <= 1 {
			ev = append(ev, e)
		}
	}
	f.Events = ev
	seen := map[int]bool{}
	vis := []int{}
	for _, k := range f.Visited2 {
		if !seen[k] {
			seen[k] = true
			vis = append(vis, k)
		}
	}
	f.Visited2 = vis
}
