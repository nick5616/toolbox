package foundry

import (
	"context"
	"encoding/base64"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"toolbox/core/foundry"
	"toolbox/core/foundry/agent"
)

// maxDeployLogBytes caps the deploy log file.
const maxDeployLogBytes = 4 << 20

// ansiRE matches CSI and OSC escape sequences and stray control characters.
var ansiRE = regexp.MustCompile(`\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]`)

// stripANSI removes terminal escapes; a bare CR rewrites its line, so only
// the last segment of a CR-separated line is kept.
func stripANSI(s string) string {
	s = ansiRE.ReplaceAllString(s, "")
	s = strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		l = strings.TrimRight(l, "\r")
		lines[i] = l
		if j := strings.LastIndex(l, "\r"); j >= 0 {
			lines[i] = l[j+1:]
		}
	}
	return strings.Map(func(r rune) rune {
		if r < 32 && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, strings.Join(lines, "\n"))
}

// deployLog concatenates the terminal text of the deploy runs the given
// items had since `since` (unix ms), oldest first. "" = nothing to write.
func (m *Module) deployLog(ctx context.Context, ids []string, since int64) string {
	var runs []foundry.RunRecord
	for _, id := range ids {
		rs, err := m.f.Runs(ctx, id)
		if err != nil {
			continue
		}
		for _, r := range rs {
			if r.Kind == agent.KindDeploy && r.StartedAt >= since {
				runs = append(runs, r)
			}
		}
	}
	sort.SliceStable(runs, func(i, j int) bool { return runs[i].StartedAt < runs[j].StartedAt })
	var b strings.Builder
	for _, r := range runs {
		when := time.UnixMilli(r.StartedAt).Format("2006-01-02 15:04:05")
		fmt.Fprintf(&b, "=== %s deploy, %s, %s", r.ItemID, when, r.Status)
		if r.Status != foundry.RunRunning {
			fmt.Fprintf(&b, ", exit %d", r.ExitCode)
		}
		b.WriteString(" ===\n")
		body := ""
		if bl, err := m.f.TermBacklog(r.ID, 0); err == nil && bl.Data != "" {
			if raw, err := base64.StdEncoding.DecodeString(bl.Data); err == nil {
				body = stripANSI(string(raw))
			}
		}
		if strings.TrimSpace(body) == "" && r.Error != "" {
			body = r.Error
		}
		b.WriteString(strings.TrimRight(body, "\n "))
		b.WriteString("\n\n")
		if b.Len() > maxDeployLogBytes {
			b.WriteString("(log cut)\n")
			break
		}
	}
	return b.String()
}
