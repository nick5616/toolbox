package picks

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

// Collections (SPEC Phase 27 §16): the photos sorted into folders by how you
// engaged with Rounds. "1 Picks" is the final picks; the others are photos
// you might want anyway. Tiers 1–5 don't overlap; 6–8 cut across them.

// CollectionSummary is one folder the export would make.
type CollectionSummary struct {
	Folder string `json:"folder"` // the child folder's name ("1 Picks")
	About  string `json:"about"`  // one plain sentence
	Count  int    `json:"count"`
}

type collection struct {
	CollectionSummary
	items []int // item indexes, in the order the files are written
}

// finalPicksInOrder are the final's picks (Picked) in the order of their
// latest final like, as FinishRounds orders them.
func finalPicksInOrder(d *Doc, st FunnelState) []int {
	last := make([]int, len(d.Items))
	if d.Funnel != nil {
		for k, e := range d.Funnel.Events {
			if e.R == 4 && e.V == 1 && e.I >= 0 && e.I < len(d.Items) {
				last[e.I] = k
			}
		}
	}
	picks := []int{}
	for i := range d.Items {
		if st.Picked[i] {
			picks = append(picks, i)
		}
	}
	slices.SortStableFunc(picks, func(a, b int) int { return last[a] - last[b] })
	return picks
}

// funnelCollections sorts the photos into collections (empty ones left out).
// rep is the report built from the same doc (for the favourite set).
func funnelCollections(d *Doc, st FunnelState, rep *FunnelReport) []collection {
	n := len(d.Items)
	if d.Funnel == nil || n == 0 {
		return []collection{}
	}
	// Engagement per item, from the log.
	finalLiked := make([]bool, n) // liked in the final at some point
	flips := make([]int, n)       // times a mark in one round was changed or taken back
	prev := make([][5]int, n)     // the last vote per round
	for _, e := range d.Funnel.Events {
		if e.I < 0 || e.I >= n || e.R < 1 || e.R > 4 {
			continue
		}
		if e.R == 4 && e.V == 1 && st.Survives[e.I] {
			finalLiked[e.I] = true
		}
		if p := prev[e.I][e.R]; p != 0 && p != e.V {
			flips[e.I]++ // a mark changed or taken back
		}
		prev[e.I][e.R] = e.V
	}
	in := func(f func(i int) bool) []int {
		out := []int{}
		for i := range n {
			if f(i) {
				out = append(out, i)
			}
		}
		return out
	}
	picks := finalPicksInOrder(d, st)
	tier := make([]int, n) // 1 picked … 5 liked in the sweep, 0 = never liked
	for i := range n {
		switch {
		case st.Picked[i]:
			tier[i] = 1
		case st.Survives[i] && finalLiked[i]:
			tier[i] = 2
		case st.Survives[i]:
			tier[i] = 3
		case st.Good2[i]:
			tier[i] = 4
		case st.Liked1[i]:
			tier[i] = 5
		}
	}
	all := []collection{
		{CollectionSummary{Folder: "1 Picks", About: "Your final picks."}, picks},
		{CollectionSummary{Folder: "2 Close calls", About: "In the final, liked at some point, then let go."}, in(func(i int) bool { return tier[i] == 2 })},
		{CollectionSummary{Folder: "3 Finalists", About: "Made the final but weren't picked."}, in(func(i int) bool { return tier[i] == 3 })},
		{CollectionSummary{Folder: "4 Cut for flaws", About: "Good enough, then cut in Flaws."}, in(func(i int) bool { return tier[i] == 4 })},
		{CollectionSummary{Folder: "5 Liked in the sweep", About: "Liked in round 1 but not marked good enough."}, in(func(i int) bool { return tier[i] == 5 })},
		{CollectionSummary{Folder: "6 Second thoughts", About: "Photos you changed your mind about at least once, wherever they ended up."}, in(func(i int) bool { return flips[i] > 0 && st.Liked1[i] })},
	}
	// 7. The best photo of every set you liked: the highest tier, the earliest of it.
	best := []int{}
	for _, s := range FunnelSets(d, rep.Chunks) {
		b := -1
		for _, i := range s.Items {
			if tier[i] > 0 && (b < 0 || tier[i] < tier[b]) {
				b = i
			}
		}
		if b >= 0 {
			best = append(best, b)
		}
	}
	all = append(all, collection{CollectionSummary{Folder: "7 Best of each set", About: "The one you rated highest from every set you liked anything in."}, best})
	// 8. Your favourite set (the report's first), everything you liked in it.
	if len(rep.Ranked) > 0 {
		if top := rep.Sets[rep.Ranked[0]]; top.Liked > 0 {
			var items []int
			for _, s := range FunnelSets(d, rep.Chunks) {
				if s.Key == top.Key {
					for _, i := range s.Items {
						if st.Liked1[i] {
							items = append(items, i)
						}
					}
				}
			}
			all = append(all, collection{CollectionSummary{Folder: "8 Favourite set - " + safeFolderName(top.Name), About: fmt.Sprintf("Everything you liked in %s, your favourite set.", top.Name)}, items})
		}
	}
	// 9. Every photo with a blue star, whatever happened after.
	all = append(all, collection{CollectionSummary{Folder: "9 Super likes", About: "Every photo you super liked (the blue star), in any round, wherever it ended up."},
		in(func(i int) bool { return st.Liked1[i] && st.Starred(i, 4) })})
	out := []collection{}
	for _, c := range all {
		if len(c.items) > 0 {
			c.Count = len(c.items)
			out = append(out, c)
		}
	}
	return out
}

// collectionsReadme is "About these folders.txt".
func collectionsReadme(name string, cols []collection, picks []string) string {
	var b strings.Builder
	b.WriteString("Rounds folders: " + name + "\n\n")
	b.WriteString("Copies of your photos, sorted by how you went through Rounds. The originals weren't touched.\n")
	b.WriteString("Folders 1 to 5 don't overlap; 6 to 8 cut across them.\n\n")
	for _, c := range cols {
		fmt.Fprintf(&b, "%s (%d): %s\n", c.Folder, c.Count, c.About)
	}
	if len(picks) > 0 {
		b.WriteString("\nYour picks, in the order you picked them:\n\n")
		for _, p := range picks {
			b.WriteString(p + "\n")
		}
	}
	return b.String()
}

// writeCollections copies the photos into dir's child folders and writes
// "About these folders.txt" (SPEC §16).
func (m *Module) writeCollections(ctx context.Context, job *core.JobContext, d *Doc, dir string, stepDone, steps int, res *ExportResult) error {
	st := ReplayFunnel(d)
	rep := BuildReport(d)
	cols := funnelCollections(d, st, &rep)
	total := 0
	for _, c := range cols {
		total += len(c.items)
	}
	done := 0
	for _, c := range cols {
		cdir := filepath.Join(dir, c.Folder)
		if err := os.MkdirAll(cdir, 0o755); err != nil {
			return fmt.Errorf("create %s: %w", c.Folder, err)
		}
		for _, i := range c.items {
			if err := ctx.Err(); err != nil {
				return err
			}
			it := d.Items[i]
			dst := core.UniquePath(cdir, safeFolderName(cs.StemOf(cameraOf(d, i))), filepath.Ext(it.Path))
			if err := copyFile(it.Path, dst); err != nil {
				return core.Errorf(core.CodeInternal, "Couldn't copy %s", cameraOf(d, i)).WithCause(err)
			}
			if _, err := job.OutputFrom(dst, it.Path); err != nil {
				return err
			}
			done++
			job.Progress((float64(stepDone)+float64(done)/float64(max(1, total)))/float64(steps), "Sorting the photos into folders: "+c.Folder)
		}
		res.Collections = append(res.Collections, CollectionResult{Name: c.Folder, Folder: cdir, Count: len(c.items)})
	}
	about := filepath.Join(dir, "About these folders.txt")
	if err := os.WriteFile(about, []byte(collectionsReadme(d.Name, cols, rep.Picks)), 0o644); err != nil {
		return fmt.Errorf("write About these folders.txt: %w", err)
	}
	_, err := job.OutputFrom(about)
	return err
}
