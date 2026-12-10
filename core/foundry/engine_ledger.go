package foundry

import (
	"context"
	"fmt"
	"sort"
	"time"

	"toolbox/core"
)

type ledgerAcc struct {
	row   LedgerRow
	done  map[string]bool // done items counted in the group
	usds  []float64
	walls []int64
}

func median[T float64 | int64](v []T) T {
	if len(v) == 0 {
		var z T
		return z
	}
	s := append([]T(nil), v...)
	sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
	if n := len(s); n%2 == 1 {
		return s[n/2]
	}
	return (s[len(s)/2-1] + s[len(s)/2]) / 2
}

func cacheShare(c Cost) float64 {
	den := float64(c.InTokens + c.CacheRead + c.CacheWrite)
	if den == 0 {
		return 0
	}
	return float64(c.CacheRead) / den
}

// Ledger answers a measurement query (SPEC §10.3).
func (e *Engine) Ledger(ctx context.Context, q LedgerQuery) (Ledger, error) {
	switch q.GroupBy {
	case "day", "project", "model", "kind", "playbook", "size", "item":
	case "":
		q.GroupBy = "day"
	default:
		return Ledger{}, core.ValidationError("Group by day, project, model, kind, playbook, size or item", map[string]string{"groupBy": q.GroupBy})
	}
	to := q.To
	if to <= 0 {
		to = e.nowMs() + 1
	}
	loc := e.now().Location()
	day := func(ms int64) string { return time.UnixMilli(ms).In(loc).Format("2006-01-02") }

	runs, err := e.o.Store.RunsBetween(ctx, q.From, to)
	if err != nil {
		return Ledger{}, err
	}
	items, err := e.o.Store.Items(ctx, ItemFilter{Stages: AllStages, DoneSince: 1})
	if err != nil {
		return Ledger{}, err
	}
	counters, err := e.o.Store.Counters(ctx, q.From, to)
	if err != nil {
		return Ledger{}, err
	}
	allCounters, err := e.o.Store.Counters(ctx, 0, 0)
	if err != nil {
		return Ledger{}, err
	}
	projs, _ := e.o.Store.Projects(ctx)
	pname := map[string]string{}
	for _, p := range projs {
		pname[p.ID] = p.Name
	}
	byItem := map[string]Item{}
	for _, it := range items {
		byItem[it.ID] = it
	}
	fixLoops := map[string]int64{}
	for _, c := range allCounters {
		if c.Name == CountFixLoop {
			fixLoops[c.ItemID] += c.N
		}
	}
	sizeOf := func(it Item) string {
		if it.Spec != nil && it.Spec.Size != "" {
			return it.Spec.Size
		}
		return "unknown"
	}
	orNone := func(s string) string {
		if s == "" {
			return "(none)"
		}
		return s
	}
	itemKey := func(it Item, at int64) string {
		switch q.GroupBy {
		case "day":
			return day(at)
		case "project":
			return orNone(it.ProjectID)
		case "size":
			return sizeOf(it)
		case "playbook":
			return orNone(it.Playbook)
		case "item":
			return it.ID
		}
		return ""
	}
	runKey := func(r RunRecord) string {
		switch q.GroupBy {
		case "day":
			return day(r.StartedAt)
		case "project":
			return orNone(r.ProjectID)
		case "model":
			return orNone(r.Model)
		case "kind":
			return string(r.Kind)
		case "playbook":
			return orNone(r.Playbook)
		case "size":
			if it, ok := byItem[r.ItemID]; ok {
				return sizeOf(it)
			}
			return "unknown"
		}
		return orNone(r.ItemID)
	}

	rows := map[string]*ledgerAcc{}
	acc := func(k string) *ledgerAcc {
		a := rows[k]
		if a == nil {
			a = &ledgerAcc{row: LedgerRow{Key: k, Label: k}, done: map[string]bool{}}
			rows[k] = a
		}
		return a
	}
	total := &ledgerAcc{row: LedgerRow{Key: "total", Label: "Total"}, done: map[string]bool{}}
	inRange := func(it Item) bool {
		return it.Stage == StageDone && it.DoneAt >= q.From && it.DoneAt < to && (q.ProjectID == "" || it.ProjectID == q.ProjectID)
	}
	runsByItem := map[string][]string{} // item → group keys it had runs in (kind/model)
	for _, r := range runs {
		if q.ProjectID != "" && r.ProjectID != q.ProjectID {
			continue
		}
		for _, a := range []*ledgerAcc{acc(runKey(r)), total} {
			a.row.Cost = a.row.Cost.Add(r.Cost)
		}
		if q.GroupBy == "kind" || q.GroupBy == "model" {
			runsByItem[r.ItemID] = append(runsByItem[r.ItemID], runKey(r))
		}
	}
	for _, it := range items {
		if !inRange(it) {
			continue
		}
		keys := []string{}
		if q.GroupBy == "kind" || q.GroupBy == "model" {
			seen := map[string]bool{}
			for _, k := range runsByItem[it.ID] {
				if !seen[k] {
					seen[k] = true
					keys = append(keys, k)
				}
			}
		} else {
			keys = append(keys, itemKey(it, it.DoneAt))
		}
		first := it.Round == 0 && fixLoops[it.ID] == 0
		for _, a := range append([]*ledgerAcc{total}, accs(acc, keys)...) {
			if a.done[it.ID] {
				continue
			}
			a.done[it.ID] = true
			a.row.Items++
			if first {
				a.row.FirstPass++
			}
			a.usds = append(a.usds, it.Cost.USD)
			a.walls = append(a.walls, it.Cost.WallMs)
		}
	}
	for _, c := range counters {
		it, ok := byItem[c.ItemID]
		if q.ProjectID != "" && (!ok || it.ProjectID != q.ProjectID) {
			continue
		}
		var targets []*ledgerAcc
		targets = append(targets, total)
		switch q.GroupBy {
		case "day":
			targets = append(targets, acc(day(c.At)))
		case "kind", "model":
		default:
			if ok {
				targets = append(targets, acc(itemKey(it, c.At)))
			}
		}
		for _, a := range targets {
			switch c.Name {
			case CountCollision:
				a.row.Collisions += int(c.N)
			case CountClaimWaitMs:
				a.row.ClaimWaitMs += c.N
			case CountSpecSendBack:
				a.row.SpecSendBack += int(c.N)
			case CountCheckSendBack:
				a.row.CheckSendBack += int(c.N)
			case CountYouWaitMs:
				a.row.YouWaitMs += c.N
			case CountFixLoop:
				a.row.FixLoops += int(c.N)
			}
		}
	}
	finish := func(a *ledgerAcc) LedgerRow {
		r := a.row
		r.CacheShare = cacheShare(r.Cost)
		r.MedianUSD, r.MedianWallMs = median(a.usds), median(a.walls)
		return r
	}
	out := Ledger{Rows: []LedgerRow{}, Totals: finish(total)}
	for _, a := range rows {
		r := finish(a)
		switch q.GroupBy {
		case "project":
			if n := pname[r.Key]; n != "" {
				r.Label = n
			}
		case "item":
			if it, ok := byItem[r.Key]; ok {
				r.Label = fmt.Sprintf("%s %s", it.ID, it.Title)
			}
		}
		out.Rows = append(out.Rows, r)
	}
	sort.Slice(out.Rows, func(i, j int) bool {
		a, b := out.Rows[i], out.Rows[j]
		if q.GroupBy == "day" || q.GroupBy == "item" {
			return a.Key < b.Key
		}
		if a.Cost.USD != b.Cost.USD {
			return a.Cost.USD > b.Cost.USD
		}
		return a.Key < b.Key
	})
	return out, nil
}

func accs(f func(string) *ledgerAcc, keys []string) []*ledgerAcc {
	out := make([]*ledgerAcc, 0, len(keys))
	for _, k := range keys {
		out = append(out, f(k))
	}
	return out
}

// ledgerSummary is a few lines of the last 30 days for the scout.
func (e *Engine) ledgerSummary() string {
	l, err := e.Ledger(contextBG(), LedgerQuery{From: e.nowMs() - 30*24*3600*1000, GroupBy: "kind"})
	if err != nil {
		return ""
	}
	t := l.Totals
	s := fmt.Sprintf("Last 30 days: %d items done, %d first pass, $%.2f (%d runs), cache share %.0f%%, %d fix loops, %d spec send-backs, %d check send-backs, %d collisions.",
		t.Items, t.FirstPass, t.Cost.USD, t.Cost.Runs, t.CacheShare*100, t.FixLoops, t.SpecSendBack, t.CheckSendBack, t.Collisions)
	return s
}
