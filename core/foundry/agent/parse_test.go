package agent

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fixtureEvents(t *testing.T, name string) []Event {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var p Parser
	var evs []Event
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	for sc.Scan() {
		evs = append(evs, p.Parse(sc.Text())...)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	return evs
}

func count(evs []Event, typ EventType) int {
	n := 0
	for _, e := range evs {
		if e.Type == typ {
			n++
		}
	}
	return n
}

func first(t *testing.T, evs []Event, typ EventType) Event {
	t.Helper()
	for _, e := range evs {
		if e.Type == typ {
			return e
		}
	}
	t.Fatalf("no %s event", typ)
	return Event{}
}

func TestParseFixtureBudgetStop(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1.jsonl")
	init := first(t, evs, EvInit)
	if init.Session != "a449570f-895c-4c2c-b11d-0070e3ad2faf" || init.Model != "claude-haiku-5-5" ||
		init.APIKeySource != "none" || init.Version != "2.1.341" || init.Mode != "plan" {
		t.Errorf("init = %+v", init)
	}
	rl := first(t, evs, EvRateLimit).Limit
	if rl.Status != "allowed" || rl.Type != "five_hour" || rl.ResetsAt != 1796955600 || rl.OverageStatus != "allowed" || rl.UsingOverage || rl.Rejected() {
		t.Errorf("rate limit = %+v", rl)
	}
	r := first(t, evs, EvResult).Result
	if r.Subtype != "error_max_budget_usd" || r.Terminal != "budget_exhausted" || !r.IsError || r.Turns != 6 {
		t.Errorf("result = %+v", r)
	}
	if r.Model != "claude-sonnet-5-5" {
		t.Errorf("result model = %q, want the modelUsage key", r.Model)
	}
	if r.USD < 0.306 || r.USD > 0.307 || r.CacheRead != 136415 || r.CacheWrite != 68916 || r.OutTokens != 683 || r.InTokens != 6 {
		t.Errorf("usage = %+v", r)
	}
	if len(r.Errors) != 1 || !strings.Contains(r.Errors[0], "maximum budget") {
		t.Errorf("errors = %v", r.Errors)
	}
	if r.LimitHit {
		t.Error("a budget stop is not a plan limit")
	}
	if r.Session != init.Session {
		t.Errorf("result session %q", r.Session)
	}
	// the Read tool call
	var read Event
	for _, e := range evs {
		if e.Type == EvToolUse && e.Tool == "Read" {
			read = e
			break
		}
	}
	if !strings.HasSuffix(read.FilePath, "calc.py") || read.ToolID == "" || len(read.Input) == 0 {
		t.Errorf("tool use = %+v", read)
	}
	// every tool result is paired with a tool use ID
	for _, e := range evs {
		if e.Type == EvToolResult && e.ToolID == "" {
			t.Errorf("tool result without an ID: %+v", e)
		}
	}
	if e := evs[0]; e.Type != EvInit {
		t.Errorf("first event %s", e.Type)
	}
}

func TestParseFixtureStructuredOutput(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1b.jsonl")
	r := first(t, evs, EvResult).Result
	if r.Subtype != "success" || r.IsError || r.Terminal != "completed" {
		t.Errorf("result = %+v", r)
	}
	var out struct {
		Title string   `json:"title"`
		Files []string `json:"files"`
	}
	if err := json.Unmarshal(r.Output, &out); err != nil || !strings.HasPrefix(out.Title, "Spec: add subtract") || len(out.Files) != 1 {
		t.Errorf("structured output %s: %v", r.Output, err)
	}
	if r.Text == "" {
		t.Error("result text empty")
	}
	if first(t, evs, EvInit).APIKeySource != "none" {
		t.Error("apiKeySource")
	}
}

func TestParseFixtureHookDenied(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1c.jsonl")
	r := first(t, evs, EvResult).Result
	if r.Denials != 2 || r.Subtype != "success" {
		t.Errorf("result = %+v", r)
	}
	denied := 0
	for _, e := range evs {
		if e.Type == EvToolResult && e.HookDenied {
			denied++
			if !e.IsError || !strings.HasPrefix(e.Output, "PreToolUse:Edit hook error") {
				t.Errorf("denied result = %+v", e)
			}
		}
	}
	if denied != 2 {
		t.Errorf("hook denials = %d, want 2", denied)
	}
	if count(evs, EvThinking) == 0 {
		t.Error("expected thinking events")
	}
	// the Edit tool call carries its file path
	for _, e := range evs {
		if e.Type == EvToolUse && e.Tool == "Edit" && !strings.HasSuffix(e.FilePath, "test_calc.py") && !strings.HasSuffix(e.FilePath, "calc.py") {
			t.Errorf("edit path %q", e.FilePath)
		}
	}
}

func TestParseFixtureResumeAndDeny(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1d.jsonl")
	r := first(t, evs, EvResult).Result
	if r.Denials != 1 || r.Session == "" || r.Session != first(t, evs, EvInit).Session {
		t.Errorf("result = %+v", r)
	}
	var bash Event
	for _, e := range evs {
		if e.Type == EvToolResult && e.IsError {
			bash = e
		}
	}
	if bash.HookDenied || !strings.Contains(bash.Output, "has been denied") {
		t.Errorf("deny-rule result = %+v", bash)
	}
	// system/permission_denied is not an error; it is just other
	if count(evs, EvOther) == 0 {
		t.Error("expected the permission_denied system line as EvOther")
	}
}

func TestParseFixtureInterrupt(t *testing.T) {
	evs := fixtureEvents(t, "spike-s1e.jsonl")
	if n := count(evs, EvInit); n != 1 {
		t.Errorf("init events %d", n)
	}
	r := first(t, evs, EvResult).Result
	if r.Subtype != "error_during_execution" || r.Terminal != "aborted_streaming" || !r.IsError {
		t.Errorf("result = %+v", r)
	}
	// 200 partial-message stream events are dropped, not turned into noise
	if len(evs) > 10 {
		t.Errorf("%d events; stream_event lines should be ignored", len(evs))
	}
	if r.LimitHit {
		t.Error("an interrupt is not a plan limit")
	}
}

func TestParseTolerance(t *testing.T) {
	var p Parser
	for name, line := range map[string]string{
		"garbage":     `not json at all`,
		"truncated":   `{"type":"assistant","message":{"content":[{"type":"te`,
		"unknown":     `{"type":"brand_new_event","x":1}`,
		"empty array": `[]`,
	} {
		evs := p.Parse(line)
		if len(evs) != 1 || evs[0].Type != EvOther || string(evs[0].Raw) != line {
			t.Errorf("%s: %+v", name, evs)
		}
	}
	if evs := p.Parse("   "); evs != nil {
		t.Errorf("blank line gave %+v", evs)
	}
	if evs := p.Parse(`{"type":"stream_event","event":{}}`); evs != nil {
		t.Errorf("stream_event gave %+v", evs)
	}
}

func TestParseAssistantBlocksAndToolResults(t *testing.T) {
	var p Parser
	evs := p.Parse(`{"type":"assistant","message":{"content":[
		{"type":"thinking","thinking":"secret"},
		{"type":"text","text":"hello"},
		{"type":"tool_use","id":"t1","name":"NotebookEdit","input":{"notebook_path":"a.ipynb"}},
		{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"npm test"}}]}}`)
	if len(evs) != 4 || evs[0].Type != EvThinking || evs[0].Text != "" || evs[1].Text != "hello" ||
		evs[2].FilePath != "a.ipynb" || evs[3].Command != "npm test" || evs[3].ToolID != "t2" {
		t.Errorf("events = %+v", evs)
	}
	// content as blocks, and a huge result is capped at 64 KiB
	big := strings.Repeat("x", 100<<10)
	line, _ := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"content": []any{
		map[string]any{"type": "tool_result", "tool_use_id": "t1", "content": []any{
			map[string]any{"type": "text", "text": big}, map[string]any{"type": "image"}}},
	}}})
	evs = p.Parse(string(line))
	if len(evs) != 1 || evs[0].Type != EvToolResult || len(evs[0].Output) != 64<<10 || evs[0].IsError {
		t.Errorf("tool result len %d", len(evs[0].Output))
	}
}

func TestParseLimitDetection(t *testing.T) {
	var p Parser
	rej := p.Parse(`{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1900000000,"rateLimitType":"five_hour","isUsingOverage":false}}`)
	if len(rej) != 1 || !rej[0].Limit.Rejected() || rej[0].Limit.ResetsAt != 1900000000 {
		t.Fatalf("rejected = %+v", rej)
	}
	res := p.Parse(`{"type":"result","subtype":"error_during_execution","is_error":true,"result":"x","num_turns":1}`)[0].Result
	if !res.LimitHit || res.ResetsAt != 1900000000 {
		t.Errorf("after a rejected event: %+v", res)
	}
	// text-only detection, no event
	var q Parser
	res = q.Parse(`{"type":"result","subtype":"success","is_error":true,"result":"You've hit your usage limit","num_turns":1}`)[0].Result
	if !res.LimitHit || res.ResetsAt != 0 {
		t.Errorf("text detection: %+v", res)
	}
	// 429
	res = q.Parse(`{"type":"result","subtype":"error_during_execution","is_error":true,"api_error_status":429}`)[0].Result
	if !res.LimitHit {
		t.Errorf("429: %+v", res)
	}
	// a successful result never counts, even after a warning
	q.Parse(`{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}`)
	res = q.Parse(`{"type":"result","subtype":"success","is_error":false,"result":"ok"}`)[0].Result
	if res.LimitHit {
		t.Errorf("success flagged: %+v", res)
	}
	// an allowed event clears an earlier rejection
	q.Parse(`{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}`)
	res = q.Parse(`{"type":"result","subtype":"error_max_turns","is_error":true}`)[0].Result
	if res.LimitHit {
		t.Errorf("stale rejection: %+v", res)
	}
}
