package agent

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

// The terminal palette (SGR sequences). Obelisk's ember is the warm red-orange.
const (
	sgrReset  = "\x1b[0m"
	sgrDim    = "\x1b[2m"
	sgrBold   = "\x1b[1m"
	sgrEmber  = "\x1b[38;5;203m"
	sgrAmber  = "\x1b[38;5;214m"
	sgrGreen  = "\x1b[38;5;78m"
	sgrAccent = "\x1b[38;5;180m"
)

// foldLines is how many lines of a tool result the terminal shows.
const foldLines = 3

// maxLineWidth caps one folded/summary line (xterm wraps the rest anyway).
const maxLineWidth = 160

// Renderer turns events into terminal bytes for xterm (CRLF line ends). It is
// stateless apart from its inputs; Render never outputs raw JSON.
type Renderer struct {
	dir    string // paths inside it are shown relative
	effort string
}

// NewRenderer returns a renderer. dir is the project folder (paths inside it
// are shown relative); effort is shown in the header line.
func NewRenderer(dir, effort string) *Renderer { return &Renderer{dir: dir, effort: effort} }

// Render returns the bytes for one event (nil = nothing to show).
func (r *Renderer) Render(ev Event) []byte {
	var b strings.Builder
	switch ev.Type {
	case EvInit:
		eff := r.effort
		if eff == "" {
			eff = "default"
		}
		sess := ev.Session
		if len(sess) > 8 {
			sess = sess[:8]
		}
		mode := ev.Mode
		if mode == "" {
			mode = "default"
		}
		fmt.Fprintf(&b, "%s%s◆ %s · effort %s · %s · session %s%s\r\n", sgrBold, sgrAccent, ev.Model, eff, mode, sess, sgrReset)
	case EvText:
		b.WriteString(crlf(strings.ReplaceAll(strings.TrimRight(ev.Text, "\r\n"), "\x1b", "")))
		b.WriteString("\r\n\r\n")
	case EvToolUse:
		fmt.Fprintf(&b, "%s⟡ %s%s\r\n", sgrDim, r.toolSummary(ev), sgrReset)
	case EvToolResult:
		r.toolResult(&b, ev)
	case EvRateLimit:
		if ev.Limit.Status == "" || ev.Limit.Status == "allowed" {
			break
		}
		col := sgrAmber
		if ev.Limit.Rejected() {
			col = sgrEmber
		}
		fmt.Fprintf(&b, "%s⚠ plan limit %s", col, ev.Limit.Status)
		if ev.Limit.Type != "" {
			fmt.Fprintf(&b, " · %s", ev.Limit.Type)
		}
		if ev.Limit.ResetsAt > 0 {
			fmt.Fprintf(&b, " · resets %s", time.Unix(ev.Limit.ResetsAt, 0).Format("15:04"))
		}
		b.WriteString(sgrReset + "\r\n")
	case EvResult:
		if ev.Result != nil {
			r.result(&b, ev.Result)
		}
	case EvStderr:
		if s := strings.TrimSpace(ev.Text); s != "" {
			fmt.Fprintf(&b, "%s%s%s\r\n", sgrEmber+sgrDim, truncate(oneLine(s), maxLineWidth), sgrReset)
		}
	}
	if b.Len() == 0 {
		return nil
	}
	return []byte(b.String())
}

func (r *Renderer) result(b *strings.Builder, res *Result) {
	b.WriteString("\r\n")
	if !res.IsError && (res.Subtype == "success" || res.Subtype == "") {
		in := res.InTokens + res.CacheRead + res.CacheWrite
		fmt.Fprintf(b, "%s✓ done · %d turns · %s in / %s out", sgrGreen, res.Turns, kfmt(in), kfmt(res.OutTokens))
		if in > 0 {
			fmt.Fprintf(b, " · cache %d%%", (res.CacheRead*100+in/2)/in)
		}
		fmt.Fprintf(b, " · %s%s\r\n", usd(res.USD), sgrReset)
		return
	}
	sub := res.Subtype
	if sub == "" {
		sub = "error"
	}
	fmt.Fprintf(b, "%s✗ %s", sgrEmber, sub)
	if res.Terminal != "" {
		fmt.Fprintf(b, " · %s", res.Terminal)
	}
	fmt.Fprintf(b, " · %d turns · %s%s\r\n", res.Turns, usd(res.USD), sgrReset)
	for _, e := range res.Errors {
		fmt.Fprintf(b, "%s  %s%s\r\n", sgrEmber, truncate(oneLine(e), maxLineWidth), sgrReset)
	}
}

func (r *Renderer) toolResult(b *strings.Builder, ev Event) {
	text := strings.TrimSpace(ev.Output)
	if text == "" && !ev.IsError {
		return
	}
	col := sgrDim
	prefix := "  "
	if ev.IsError || ev.HookDenied {
		col = sgrEmber
		prefix = "✗ "
	}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	if text == "" {
		lines = []string{"(error)"}
	}
	for i, l := range lines {
		if i == foldLines {
			fmt.Fprintf(b, "%s  … +%d lines%s\r\n", sgrDim, len(lines)-foldLines, sgrReset)
			break
		}
		p := prefix
		if i > 0 {
			p = "  "
		}
		fmt.Fprintf(b, "%s%s%s%s\r\n", col, p, truncate(strings.TrimRight(stripCtl(l), " \t\r"), maxLineWidth), sgrReset)
	}
}

// toolSummary is "Edit src/app.ts", "Bash npm test" or just the tool name.
func (r *Renderer) toolSummary(ev Event) string {
	name := ev.Tool
	if name == "" {
		name = "tool"
	}
	switch {
	case ev.FilePath != "":
		return name + " " + r.rel(ev.FilePath)
	case ev.Command != "":
		return name + " " + truncate(oneLine(ev.Command), maxLineWidth)
	}
	var in map[string]json.RawMessage
	if json.Unmarshal(ev.Input, &in) == nil {
		for _, k := range []string{"pattern", "query", "url", "path", "description"} {
			if s := jsonString(in[k]); s != "" {
				if k == "path" {
					s = r.rel(s)
				}
				return name + " " + truncate(oneLine(s), maxLineWidth)
			}
		}
	}
	return name
}

// rel shows p relative to the project folder when it is inside it.
func (r *Renderer) rel(p string) string {
	if r.dir == "" || !filepath.IsAbs(p) {
		return p
	}
	rel, err := filepath.Rel(r.dir, p)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return p
	}
	return filepath.ToSlash(rel)
}

func crlf(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	return strings.ReplaceAll(s, "\n", "\r\n")
}

func oneLine(s string) string {
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		return strings.TrimSpace(s[:i]) + " …"
	}
	return strings.TrimSpace(s)
}

// stripCtl drops escape characters so tool output can't drive the terminal.
func stripCtl(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '\t' {
			return ' '
		}
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, s)
}

func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	rs := []rune(s)
	return string(rs[:n-1]) + "…"
}

func kfmt(n int64) string {
	switch {
	case n >= 1_000_000:
		return fmt.Sprintf("%.1fM", float64(n)/1e6)
	case n >= 1000:
		return fmt.Sprintf("%.1fk", float64(n)/1e3)
	}
	return fmt.Sprintf("%d", n)
}

func usd(v float64) string {
	if v > 0 && v < 0.01 {
		return fmt.Sprintf("$%.3f", v)
	}
	return fmt.Sprintf("$%.2f", v)
}
