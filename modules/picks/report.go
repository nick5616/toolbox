package picks

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"math"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// The Rounds report (SPEC Phase 27 §4.6, §5, §15.2): which sets you liked most.
// Go computes everything; the UI, the Markdown and the CSV render the same
// FunnelReport. W1 builds the bodies.

// FunnelReport is the Rounds report.
type FunnelReport struct {
	Total          int   `json:"total"`
	Liked1         int   `json:"liked1"`
	Good           int   `json:"good"`     // marked good enough in Round 2
	Survived       int   `json:"survived"` // went on to the final
	Picked         int   `json:"picked"`
	Target         int   `json:"target"`
	Cap1           int   `json:"cap1"`
	Finished       bool  `json:"finished"`
	ActiveMs       int64 `json:"activeMs"`
	Round1MedianMs int64 `json:"round1MedianMs"`
	FinalMedianMs  int64 `json:"finalMedianMs"`
	// Cut is how many good-enough photos Round 3 (Flaws) cut.
	Cut int `json:"cut"`
	// Sets in shooting order.
	Sets []SetReport `json:"sets"`
	// Ranked holds indexes into Sets, liked most first.
	Ranked   []int    `json:"ranked"`
	Findings []string `json:"findings"`
	// Chunks says the sets are plain chunks of 30, not setups.
	Chunks bool `json:"chunks"`
	// Picks are the final picks' names (camera names, else file names) in
	// the order you picked them, for the copy box (SPEC §16).
	Picks []string `json:"picks"`
	// Collections are the folders "Make folders" would write, with counts.
	Collections []CollectionSummary `json:"collections"`
}

// SetReport is one set's line in the report.
type SetReport struct {
	Key      int     `json:"key"`
	Name     string  `json:"name"`
	First    string  `json:"first"` // camera name of the set's first photo
	Last     string  `json:"last"`
	Size     int     `json:"size"`
	Liked    int     `json:"liked"`
	Good     int     `json:"good"`     // good enough (Round 2)
	Survived int     `json:"survived"` // went on to the final
	Picked   int     `json:"picked"`
	LikeRate float64 `json:"likeRate"` // Liked / Size
	Score    float64 `json:"score"`    // Picked×9 + Survived×3 + Good×2 + Liked
	// Thumbs are ≤ 6 item indexes: picks, then survivors, then good enough, then liked.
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

// idleCapMs is the longest gap that counts as deciding time (SPEC §4.6).
const idleCapMs = 120000

// BuildReport builds the report from the doc's funnel.
func BuildReport(d *Doc) FunnelReport {
	st := ReplayFunnel(d)
	chunks := d.Analyzed == 0 || len(d.Setups) == 0
	fsets := FunnelSets(d, chunks)
	r := FunnelReport{
		Total: len(d.Items), Liked1: st.Count1, Good: st.Count2, Survived: st.Count3, Picked: st.Count4, Cut: st.Count2 - st.Count3,
		Target: d.Target, Chunks: chunks,
		Sets: make([]SetReport, 0, len(fsets)), Ranked: []int{}, Findings: []string{},
	}
	if f := d.Funnel; f != nil {
		r.Cap1, r.Finished = f.Cap1, f.Finished != 0
		r.ActiveMs, r.Round1MedianMs, r.FinalMedianMs = funnelTimings(f)
	}
	for _, fs := range fsets {
		sr := SetReport{Key: fs.Key, Name: fs.Name, Size: len(fs.Items), Thumbs: []int{}}
		sr.First, sr.Last = cameraOf(d, fs.Items[0]), cameraOf(d, fs.Items[len(fs.Items)-1])
		var picks, went, good, liked []int
		for _, i := range fs.Items {
			switch {
			case st.Picked[i]:
				picks = append(picks, i)
			case st.Survives[i]:
				went = append(went, i)
			case st.Good2[i]:
				good = append(good, i)
			case st.Liked1[i]:
				liked = append(liked, i)
			}
		}
		sr.Picked = len(picks)
		sr.Survived = len(picks) + len(went)
		sr.Good = sr.Survived + len(good)
		sr.Liked = sr.Good + len(liked)
		sr.LikeRate = float64(sr.Liked) / float64(sr.Size)
		sr.Score = float64(sr.Picked*9 + sr.Survived*3 + sr.Good*2 + sr.Liked)
		for _, list := range [][]int{picks, went, good, liked} {
			for _, i := range list {
				if len(sr.Thumbs) < 6 {
					sr.Thumbs = append(sr.Thumbs, i)
				}
			}
		}
		r.Sets = append(r.Sets, sr)
	}
	for i := range r.Sets {
		r.Ranked = append(r.Ranked, i)
	}
	slices.SortStableFunc(r.Ranked, func(a, b int) int {
		sa, sb := r.Sets[a], r.Sets[b]
		// Final picks first: a set you liked a lot in round 1 but picked nothing from shouldn't
		// outrank one that gave you picks (QA: a 100-photo set with 24 likes and no picks came first).
		switch {
		case sa.Picked != sb.Picked:
			return sb.Picked - sa.Picked
		case sa.Score != sb.Score:
			if sa.Score > sb.Score {
				return -1
			}
			return 1
		case sa.LikeRate != sb.LikeRate:
			if sa.LikeRate > sb.LikeRate {
				return -1
			}
			return 1
		}
		return a - b
	})
	r.Findings = findings(d, &r)
	r.Picks = []string{}
	for _, i := range finalPicksInOrder(d, st) {
		r.Picks = append(r.Picks, cameraOf(d, i))
	}
	r.Collections = []CollectionSummary{}
	for _, c := range funnelCollections(d, st, &r) {
		r.Collections = append(r.Collections, c.CollectionSummary)
	}
	return r
}

func cameraOf(d *Doc, i int) string {
	it := d.Items[i]
	if it.Camera != "" {
		return it.Camera
	}
	return filepath.Base(it.Path)
}

// funnelTimings reads the events' T: the active time (gaps capped at 2 min,
// negative gaps 0) and each of rounds 1 and 4's (the final's) median gap between its own
// consecutive events (gaps over 2 min left out; an even count takes the mean
// of the middle two).
func funnelTimings(f *Funnel) (active, med1, med3 int64) {
	var prev int64
	for k, e := range f.Events {
		if k > 0 {
			active += min(max(e.T-prev, 0), idleCapMs)
		}
		prev = e.T
	}
	median := func(round int) int64 {
		var gaps []int64
		var last int64
		seen := false
		for _, e := range f.Events {
			if e.R != round {
				continue
			}
			if seen {
				if g := max(e.T-last, 0); g <= idleCapMs {
					gaps = append(gaps, g)
				}
			}
			last, seen = e.T, true
		}
		if len(gaps) == 0 {
			return 0
		}
		slices.Sort(gaps)
		m := len(gaps) / 2
		if len(gaps)%2 == 1 {
			return gaps[m]
		}
		return (gaps[m-1] + gaps[m]) / 2
	}
	return active, median(1), median(4)
}

func pct(x float64) int { return int(math.Round(x * 100)) }

// plural is "1 set" / "3 sets".
func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

func findings(d *Doc, r *FunnelReport) []string {
	out := []string{}
	if len(r.Sets) == 0 {
		return out
	}
	// 1. Favourite set.
	if top := r.Sets[r.Ranked[0]]; top.Picked > 0 || top.Liked > 0 {
		if r.Picked > 0 {
			out = append(out, fmt.Sprintf("%s is your favourite: %d of your %d picks, and you liked %d of its %d.", top.Name, top.Picked, r.Picked, top.Liked, top.Size))
		} else {
			out = append(out, fmt.Sprintf("%s is your favourite: you liked %d of its %d.", top.Name, top.Liked, top.Size))
		}
	}
	// 2. Concentration.
	if r.Picked >= 4 {
		order := make([]int, len(r.Sets))
		for i := range order {
			order[i] = i
		}
		slices.SortStableFunc(order, func(a, b int) int { return r.Sets[b].Picked - r.Sets[a].Picked })
		held, names := 0, []string{}
		for _, i := range order[:min(3, len(order))] {
			if r.Sets[i].Picked > 0 {
				held += r.Sets[i].Picked
				names = append(names, r.Sets[i].Name)
			}
		}
		if held*2 >= r.Picked {
			out = append(out, fmt.Sprintf("%d of your %d picks come from %s (%s).", held, r.Picked, plural(len(names), "set", "sets"), joinNames(names)))
		}
	}
	// 3. Loved but left out.
	if r.Total > 0 && r.Liked1 > 0 {
		overall := float64(r.Liked1) / float64(r.Total)
		var left []SetReport
		for _, i := range r.Ranked {
			s := r.Sets[i]
			if s.Picked == 0 && s.Liked >= 3 && s.LikeRate >= 2*overall {
				left = append(left, s)
			}
		}
		slices.SortStableFunc(left, func(a, b SetReport) int {
			if a.LikeRate == b.LikeRate {
				return 0
			}
			if a.LikeRate > b.LikeRate {
				return -1
			}
			return 1
		})
		if len(left) > 0 {
			parts := []string{}
			for _, s := range left[:min(2, len(left))] {
				parts = append(parts, fmt.Sprintf("%s (%d of %d)", s.Name, s.Liked, s.Size))
			}
			out = append(out, fmt.Sprintf("You liked %s a lot, but none of it made your picks.", joinNames(parts)))
		}
	}
	// 4. Skipped.
	if r.Liked1 >= 1 {
		var none []string
		for _, s := range r.Sets {
			if s.Liked == 0 {
				none = append(none, s.Name)
			}
		}
		if len(none) > 0 {
			shown := strings.Join(none[:min(3, len(none))], ", ")
			if len(none) > 3 {
				shown += "…"
			}
			out = append(out, fmt.Sprintf("%s got no likes at all (%s).", plural(len(none), "set", "sets"), shown))
		}
	}
	// 5. Shoot arc.
	if third := r.Total / 3; third >= 1 {
		var a, b int
		st := ReplayFunnel(d)
		for i := range third {
			if st.Liked1[i] {
				a++
			}
			if st.Liked1[r.Total-1-i] {
				b++
			}
		}
		ra, rb := float64(a)/float64(third), float64(b)/float64(third)
		hi, lo := max(ra, rb), min(ra, rb)
		if (lo > 0 && hi >= 1.5*lo) || (lo == 0 && hi >= 0.10) {
			end := "end"
			if ra > rb {
				end = "start"
			}
			out = append(out, fmt.Sprintf("You liked the %s of the shoot most: %d%% vs %d%%.", end, pct(hi), pct(lo)))
		}
	}
	// 6. Flaws: how hard the critical pass was, and on which set.
	if r.Cut > 0 && r.Good > 0 {
		s := fmt.Sprintf("Flaws cut %d of your %s good-enough photos (%d%%)", r.Cut, thousands(r.Good), pct(float64(r.Cut)/float64(r.Good)))
		hard, rate := -1, 0.0
		for i, set := range r.Sets {
			if set.Good < 3 {
				continue
			}
			if x := float64(set.Good-set.Survived) / float64(set.Good); x > rate {
				hard, rate = i, x
			}
		}
		if hard >= 0 {
			h := r.Sets[hard]
			s += fmt.Sprintf("; hardest on %s (%d of %d)", h.Name, h.Good-h.Survived, h.Good)
		}
		out = append(out, s+".")
	}
	// 7. Pace.
	if r.Round1MedianMs > 0 {
		s := fmt.Sprintf("Round 1 took %.1f s a photo (median)", float64(r.Round1MedianMs)/1000)
		if r.FinalMedianMs > 0 {
			s += fmt.Sprintf("; the final took %.1f s", float64(r.FinalMedianMs)/1000)
		}
		out = append(out, s+".")
	}
	return out[:min(7, len(out))]
}

// joinNames is "A", "A and B", "A, B and C".
func joinNames(n []string) string {
	switch len(n) {
	case 0:
		return ""
	case 1:
		return n[0]
	}
	return strings.Join(n[:len(n)-1], ", ") + " and " + n[len(n)-1]
}

// thousands writes 1284 as "1,284".
func thousands(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

// duration is "45 s", "7 min" or "1 h 12 min".
func duration(ms int64) string {
	sec := (ms + 500) / 1000
	switch {
	case sec < 60:
		return strconv.FormatInt(sec, 10) + " s"
	case sec < 3600:
		return strconv.FormatInt((sec+30)/60, 10) + " min"
	}
	m := (sec + 30) / 60
	return strconv.FormatInt(m/60, 10) + " h " + strconv.FormatInt(m%60, 10) + " min"
}

// Markdown is the report as Markdown (Save report and Copy).
func (r FunnelReport) Markdown(sessionName string) string {
	var b strings.Builder
	b.WriteString("# Rounds report: " + sessionName + "\n\n")
	if r.Finished {
		fmt.Fprintf(&b, "You picked %d from %s in 4 rounds: %s liked in round 1, %s good enough, %s went on to the final.", r.Picked, thousands(r.Total), thousands(r.Liked1), thousands(r.Good), thousands(r.Survived))
		if r.ActiveMs > 0 {
			b.WriteString(" " + duration(r.ActiveMs) + " of deciding.")
		}
	} else {
		fmt.Fprintf(&b, "You've liked %s of %s so far, %s are good enough, %s went on to the final and %d are picked so far.", thousands(r.Liked1), thousands(r.Total), thousands(r.Good), thousands(r.Survived), r.Picked)
		if r.ActiveMs > 0 {
			b.WriteString(" " + duration(r.ActiveMs) + " of deciding so far.")
		}
	}
	b.WriteString("\n\n")
	if r.Chunks {
		b.WriteString("The photos weren't grouped into setups, so the sets are plain chunks of 30.\n\n")
	}
	if len(r.Sets) > 0 {
		b.WriteString("Liked most first: most picks, then the score (picks × 9 + went on × 3 + good enough × 2 + liked).\n\n")
		b.WriteString("| Set | Photos | Liked | Good enough | Went on | Picks | Score |\n|---|---|---|---|---|---|---|\n")
		for _, i := range r.Ranked {
			s := r.Sets[i]
			photos := s.First
			if s.Last != s.First {
				photos += "–" + s.Last
			}
			fmt.Fprintf(&b, "| %s | %s | %d of %d (%d%%) | %d | %d | %d | %d |\n", mdCell(s.Name), mdCell(photos), s.Liked, s.Size, pct(s.LikeRate), s.Good, s.Survived, s.Picked, int(s.Score))
		}
		b.WriteString("\n")
	}
	if len(r.Findings) > 0 {
		b.WriteString("## Findings\n\n")
		for _, f := range r.Findings {
			b.WriteString("- " + f + "\n")
		}
	}
	if len(r.Picks) > 0 {
		b.WriteString("\n## Your picks\n\n```text\n")
		for _, p := range r.Picks {
			b.WriteString(p + "\n")
		}
		b.WriteString("```\n")
	}
	return b.String()
}

func mdCell(s string) string { return strings.ReplaceAll(s, "|", `\|`) }

// CSV is one row per set with every number.
func (r FunnelReport) CSV() []byte {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"set", "key", "first", "last", "photos", "liked", "like_rate", "good_enough", "went_on", "picks", "score", "rank"})
	rank := make([]int, len(r.Sets))
	for pos, i := range r.Ranked {
		if i >= 0 && i < len(rank) {
			rank[i] = pos + 1
		}
	}
	for i, s := range r.Sets {
		_ = w.Write([]string{s.Name, strconv.Itoa(s.Key), s.First, s.Last, strconv.Itoa(s.Size), strconv.Itoa(s.Liked),
			strconv.FormatFloat(s.LikeRate, 'f', 3, 64), strconv.Itoa(s.Good), strconv.Itoa(s.Survived), strconv.Itoa(s.Picked),
			strconv.FormatFloat(s.Score, 'f', -1, 64), strconv.Itoa(rank[i])})
	}
	w.Flush()
	return buf.Bytes()
}
