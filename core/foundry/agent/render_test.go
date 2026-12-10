package agent

import (
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var sgrRe = regexp.MustCompile("\x1b\\[[0-9;]*m")

func plain(b []byte) string { return sgrRe.ReplaceAllString(string(b), "") }

func renderAll(r *Renderer, evs []Event) string {
	var sb strings.Builder
	for _, e := range evs {
		sb.Write(r.Render(e))
	}
	return sb.String()
}

func TestRenderFixtures(t *testing.T) {
	for _, name := range []string{"spike-s1.jsonl", "spike-s1b.jsonl", "spike-s1c.jsonl", "spike-s1d.jsonl", "spike-s1e.jsonl"} {
		out := renderAll(NewRenderer("", "high"), fixtureEvents(t, name))
		if out == "" {
			t.Errorf("%s: nothing rendered", name)
		}
		// CRLF only; never raw JSON
		if strings.Contains(strings.ReplaceAll(out, "\r\n", ""), "\n") {
			t.Errorf("%s: bare LF in output", name)
		}
		if strings.Contains(out, `{"type"`) || strings.Contains(out, `"session_id"`) {
			t.Errorf("%s: raw JSON in output", name)
		}
	}
}

func TestRenderHeaderAndResult(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1b.jsonl")
	out := plain([]byte(renderAll(NewRenderer("", "high"), evs)))
	lines := strings.Split(out, "\r\n")
	if lines[0] != "◆ claude-haiku-5-5 · effort high · default · session f1673005" && !strings.HasPrefix(lines[0], "◆ claude-haiku-5-5 · effort high · ") {
		t.Errorf("header = %q", lines[0])
	}
	if !strings.Contains(lines[0], "session f1673005") {
		t.Errorf("header session: %q", lines[0])
	}
	if !strings.Contains(out, "✓ done · 4 turns · ") || !strings.Contains(out, " in / ") || !strings.Contains(out, "cache ") || !strings.Contains(out, "$0.009") {
		t.Errorf("result line missing:\n%s", out)
	}
}

func TestRenderResultLines(t *testing.T) {
	r := NewRenderer("", "")
	ok := plain(r.Render(Event{Type: EvResult, Result: &Result{Subtype: "success", Turns: 12, InTokens: 2500, CacheRead: 30000, CacheWrite: 2000, OutTokens: 2100, USD: 0.081}}))
	if !strings.Contains(ok, "✓ done · 12 turns · 34.5k in / 2.1k out · cache 87% · $0.08") {
		t.Errorf("ok line = %q", ok)
	}
	bad := plain(r.Render(Event{Type: EvResult, Result: &Result{Subtype: "error_max_budget_usd", IsError: true, Terminal: "budget_exhausted", Errors: []string{"Reached maximum budget ($0.3)"}}}))
	if !strings.Contains(bad, "✗ error_max_budget_usd") || !strings.Contains(bad, "Reached maximum budget") {
		t.Errorf("bad line = %q", bad)
	}
}

func TestRenderToolCalls(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "proj")
	r := NewRenderer(dir, "")
	cases := []struct {
		ev   Event
		want string
	}{
		{Event{Type: EvToolUse, Tool: "Edit", FilePath: filepath.Join(dir, "src", "app.ts")}, "⟡ Edit src/app.ts"},
		{Event{Type: EvToolUse, Tool: "Edit", FilePath: filepath.Join(filepath.Dir(dir), "other", "x.ts")}, "⟡ Edit " + filepath.Join(filepath.Dir(dir), "other", "x.ts")},
		{Event{Type: EvToolUse, Tool: "Bash", Command: "npm test\nsecond line"}, "⟡ Bash npm test …"},
		{Event{Type: EvToolUse, Tool: "Grep", Input: []byte(`{"pattern":"TODO"}`)}, "⟡ Grep TODO"},
		{Event{Type: EvToolUse, Tool: "Task"}, "⟡ Task"},
	}
	for _, c := range cases {
		got := plain(r.Render(c.ev))
		if got != c.want+"\r\n" {
			t.Errorf("got %q, want %q", got, c.want)
		}
		if !strings.HasPrefix(string(r.Render(c.ev)), sgrDim) {
			t.Error("tool lines are dim")
		}
	}
}

func TestRenderToolResultsFoldAndDenials(t *testing.T) {
	r := NewRenderer("", "")
	long := "one\ntwo\nthree\nfour\nfive"
	got := plain(r.Render(Event{Type: EvToolResult, Output: long}))
	if got != "  one\r\n  two\r\n  three\r\n  … +2 lines\r\n" {
		t.Errorf("folded = %q", got)
	}
	raw := string(r.Render(Event{Type: EvToolResult, Output: "PreToolUse:Edit hook error: busy\r\n", IsError: true, HookDenied: true}))
	if !strings.Contains(raw, sgrEmber) || !strings.Contains(plain([]byte(raw)), "✗ PreToolUse:Edit hook error: busy") {
		t.Errorf("denial = %q", raw)
	}
	if r.Render(Event{Type: EvToolResult}) != nil {
		t.Error("an empty successful result shows nothing")
	}
	// escape characters from tool output never reach the terminal
	esc := string(r.Render(Event{Type: EvToolResult, Output: "a\x1b[31mb"}))
	if strings.Contains(plain([]byte(esc)), "\x1b") {
		t.Errorf("escape leaked: %q", esc)
	}
}

func TestRenderTextRateLimitStderr(t *testing.T) {
	r := NewRenderer("", "")
	if got := string(r.Render(Event{Type: EvText, Text: "line one\nline two\n"})); got != "line one\r\nline two\r\n\r\n" {
		t.Errorf("text = %q", got)
	}
	if r.Render(Event{Type: EvRateLimit, Limit: RateLimit{Status: "allowed"}}) != nil {
		t.Error("allowed limit events are silent")
	}
	w := plain(r.Render(Event{Type: EvRateLimit, Limit: RateLimit{Status: "rejected", Type: "five_hour", ResetsAt: 1796955600}}))
	if !strings.Contains(w, "⚠ plan limit rejected · five_hour · resets ") {
		t.Errorf("limit = %q", w)
	}
	if got := plain(r.Render(Event{Type: EvStderr, Text: "boom"})); got != "boom\r\n" {
		t.Errorf("stderr = %q", got)
	}
	for _, typ := range []EventType{EvThinking, EvOther} {
		if r.Render(Event{Type: typ}) != nil {
			t.Errorf("%s renders nothing", typ)
		}
	}
}
