package picks

import (
	"fmt"
	"slices"
)

// The Rounds report (SPEC Phase 27 §4.6, §5): which sets you liked most.
// Go computes everything; the UI, the Markdown and the CSV render the same
// FunnelReport. W1 builds the bodies.

// FunnelReport is the Rounds report.
type FunnelReport struct {
	Total          int   `json:"total"`
	Liked1         int   `json:"liked1"`
	Survived       int   `json:"survived"`
	Picked         int   `json:"picked"`
	Target         int   `json:"target"`
	Cap1           int   `json:"cap1"`
	Finished       bool  `json:"finished"`
	ActiveMs       int64 `json:"activeMs"`
	Round1MedianMs int64 `json:"round1MedianMs"`
	Round3MedianMs int64 `json:"round3MedianMs"`
	// Sets in shooting order.
	Sets []SetReport `json:"sets"`
	// Ranked holds indexes into Sets, liked most first.
	Ranked   []int    `json:"ranked"`
	Findings []string `json:"findings"`
	// Chunks says the sets are plain chunks of 30, not setups.
	Chunks bool `json:"chunks"`
}

// SetReport is one set's line in the report.
type SetReport struct {
	Key      int     `json:"key"`
	Name     string  `json:"name"`
	First    string  `json:"first"` // camera name of the set's first photo
	Last     string  `json:"last"`
	Size     int     `json:"size"`
	Liked    int     `json:"liked"`
	Survived int     `json:"survived"`
	Picked   int     `json:"picked"`
	LikeRate float64 `json:"likeRate"` // Liked / Size
	Score    float64 `json:"score"`    // Picked×9 + Survived×3 + Liked
	// Thumbs are ≤ 6 item indexes: picks, then survivors, then liked.
	Thumbs []int `json:"thumbs"`
}

// ChunkSize is how many photos a plain chunk holds when there are no setups.
const ChunkSize = 30

// FunnelSet is a set of the funnel (SPEC §3.4): a setup, "Not grouped"
// (Key -1) or a plain chunk (Key -1000-n).
type FunnelSet struct {
	Key   int    `json:"key"`
	Name  string `json:"name"`
	Items []int  `json:"items"` // shooting order
}

// FunnelSets are the doc's sets in shooting order (SPEC §3.4). chunks forces
// plain chunks; they are also used when the doc has no setups.
func FunnelSets(d *Doc, chunks bool) []FunnelSet {
	n := len(d.Items)
	out := []FunnelSet{}
	if chunks || len(d.Setups) == 0 {
		for c := 0; c*ChunkSize < n; c++ {
			lo, hi := c*ChunkSize, min((c+1)*ChunkSize, n)
			items := make([]int, 0, hi-lo)
			for i := lo; i < hi; i++ {
				items = append(items, i)
			}
			out = append(out, FunnelSet{Key: -1000 - c, Name: fmt.Sprintf("Photos %d–%d", lo+1, hi), Items: items})
		}
		return out
	}
	inSetup := make([]bool, n)
	for _, g := range d.Setups {
		items := []int{}
		for _, i := range g.Items {
			if i >= 0 && i < n && !inSetup[i] {
				inSetup[i] = true
				items = append(items, i)
			}
		}
		if len(items) == 0 {
			continue
		}
		slices.Sort(items)
		name := g.Name
		if name == "" {
			name = fmt.Sprintf("Setup %d", g.ID+1)
		}
		out = append(out, FunnelSet{Key: g.ID, Name: name, Items: items})
	}
	rest := []int{}
	for i := range n {
		if !inSetup[i] {
			rest = append(rest, i)
		}
	}
	if len(rest) > 0 {
		out = append(out, FunnelSet{Key: -1, Name: "Not grouped", Items: rest})
	}
	// Shooting order: by each set's first photo.
	slices.SortStableFunc(out, func(a, b FunnelSet) int { return a.Items[0] - b.Items[0] })
	return out
}

// BuildReport builds the report from the doc's funnel.
func BuildReport(d *Doc) FunnelReport {
	panic("W1: BuildReport not built")
}

// Markdown is the report as Markdown (Save report and Copy).
func (r FunnelReport) Markdown(sessionName string) string {
	panic("W1: Markdown not built")
}

// CSV is one row per set with every number.
func (r FunnelReport) CSV() []byte {
	panic("W1: CSV not built")
}
