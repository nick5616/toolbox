package picks

import (
	"toolbox/core"
)

// NextPair is the next narrow question: while more pictures are picked than
// Target, the two most similar picks (same burst, then same setup, then the
// nearest in shooting order). a comes before b in shooting order. ok is false
// when picked <= Target.
func NextPair(d Doc) (a, b int, ok bool) {
	picks := d.Picked()
	if len(picks) <= d.Target || len(picks) < 2 {
		return 0, 0, false
	}
	rank := shootingRank(d.Items)
	tier := func(x, y int) int {
		ix, iy := d.Items[x], d.Items[y]
		switch {
		case ix.Burst >= 0 && ix.Burst == iy.Burst:
			return 0
		case ix.Setup >= 0 && ix.Setup == iy.Setup:
			return 1
		}
		return 2
	}
	bestT, bestGap := 3, 0
	for i := 0; i < len(picks); i++ {
		for j := i + 1; j < len(picks); j++ {
			x, y := picks[i], picks[j]
			t := tier(x, y)
			gap := rank[x] - rank[y]
			if gap < 0 {
				gap = -gap
			}
			if t < bestT || (t == bestT && gap < bestGap) {
				bestT, bestGap, a, b = t, gap, x, y
			}
		}
	}
	if rank[a] > rank[b] {
		a, b = b, a
	}
	return a, b, true
}

// ApplyRound records that winner beat the other of a and b: the loser
// becomes not-this and the round is appended to Rounds. Both must be picked.
func ApplyRound(d *Doc, a, b, winner int) error {
	bad := func(msg string) error { return core.ValidationError(msg, nil) }
	if a < 0 || a >= len(d.Items) || b < 0 || b >= len(d.Items) || a == b {
		return bad("Those pictures aren't in this session")
	}
	if winner != a && winner != b {
		return bad("Choose one of the two pictures")
	}
	if d.Items[a].State != StatePicked || d.Items[b].State != StatePicked {
		return bad("Both pictures have to be picked")
	}
	loser := a
	if winner == a {
		loser = b
	}
	d.Items[loser].State = StateNotThis
	d.Rounds = append(d.Rounds, Round{A: a, B: b, Winner: winner, At: core.NowMillis()})
	return nil
}

// UndoRound takes back the last round: the loser is picked again. It reports
// false when there is nothing to undo.
func UndoRound(d *Doc) bool {
	if len(d.Rounds) == 0 {
		return false
	}
	r := d.Rounds[len(d.Rounds)-1]
	d.Rounds = d.Rounds[:len(d.Rounds)-1]
	loser := r.A
	if r.Winner == r.A {
		loser = r.B
	}
	if loser >= 0 && loser < len(d.Items) {
		d.Items[loser].State = StatePicked
	}
	return true
}
