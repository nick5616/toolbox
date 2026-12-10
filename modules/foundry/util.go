package foundry

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"os"
	"strings"

	"toolbox/core/foundry"
)

func safeName(s string) string {
	s = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`<>:"/\|?*`, r) || r < 32 {
			return '-'
		}
		return r
	}, s)
	s = strings.TrimSpace(s)
	if len(s) > 80 {
		s = s[:80]
	}
	if s == "" {
		s = "spec"
	}
	return s
}

func writeText(dest, text string) error {
	if err := os.WriteFile(dest, []byte(text), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", dest, err)
	}
	return nil
}

func ledgerCSV(l foundry.Ledger) string {
	var b bytes.Buffer
	w := csv.NewWriter(&b)
	_ = w.Write([]string{"group", "usd", "plan_usd", "api_usd", "in_tokens", "out_tokens", "cache_read", "cache_write", "wall_ms", "runs",
		"items", "first_pass", "fix_loops", "spec_send_backs", "check_send_backs", "collisions", "claim_wait_ms", "you_wait_ms", "cache_share", "median_usd", "median_wall_ms"})
	row := func(r foundry.LedgerRow) {
		c := r.Cost
		_ = w.Write([]string{r.Label, f2(c.USD), f2(c.PlanUSD), f2(c.APIUSD), i64(c.InTokens), i64(c.OutTokens), i64(c.CacheRead), i64(c.CacheWrite), i64(c.WallMs), fmt.Sprint(c.Runs),
			fmt.Sprint(r.Items), fmt.Sprint(r.FirstPass), fmt.Sprint(r.FixLoops), fmt.Sprint(r.SpecSendBack), fmt.Sprint(r.CheckSendBack), fmt.Sprint(r.Collisions),
			i64(r.ClaimWaitMs), i64(r.YouWaitMs), fmt.Sprintf("%.3f", r.CacheShare), f2(r.MedianUSD), i64(r.MedianWallMs)})
	}
	for _, r := range l.Rows {
		row(r)
	}
	t := l.Totals
	t.Label = "total"
	row(t)
	w.Flush()
	return b.String()
}

func f2(v float64) string { return fmt.Sprintf("%.4f", v) }
func i64(v int64) string  { return fmt.Sprint(v) }
