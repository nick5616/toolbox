package agent

import (
	"encoding/json"
	"strings"
	"unicode/utf8"
)

// maxToolOutput is how much of a tool result's text an event keeps.
const maxToolOutput = 64 << 10

// Parser turns stream-json lines into Events. It keeps a little state (the
// last rejected rate-limit event) so a result that follows a rejected limit
// can say it hit the plan's limit. One Parser per run; not safe for
// concurrent use.
type Parser struct {
	lastLimit RateLimit
}

// Wire shapes (unknown fields are ignored).
type wireLine struct {
	Type      string         `json:"type"`
	Subtype   string         `json:"subtype"`
	SessionID string         `json:"session_id"`
	Message   *wireMessage   `json:"message"`
	Info      *wireRateLimit `json:"rate_limit_info"`
	Model     string         `json:"model"`
	Mode      string         `json:"permissionMode"`
	KeySource string         `json:"apiKeySource"`
	Version   string         `json:"claude_code_version"`
}

type wireMessage struct {
	Content json.RawMessage `json:"content"`
}

type wireBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

type wireRateLimit struct {
	Status        string `json:"status"`
	ResetsAt      int64  `json:"resetsAt"`
	Type          string `json:"rateLimitType"`
	OverageStatus string `json:"overageStatus"`
	UsingOverage  bool   `json:"isUsingOverage"`
}

type wireResult struct {
	Session   string          `json:"session_id"`
	Subtype   string          `json:"subtype"`
	IsError   bool            `json:"is_error"`
	Result    any             `json:"result"`
	Structure json.RawMessage `json:"structured_output"`
	Cost      float64         `json:"total_cost_usd"`
	Usage     struct {
		In         int64 `json:"input_tokens"`
		Out        int64 `json:"output_tokens"`
		CacheRead  int64 `json:"cache_read_input_tokens"`
		CacheWrite int64 `json:"cache_creation_input_tokens"`
	} `json:"usage"`
	ModelUsage map[string]struct {
		Cost float64 `json:"costUSD"`
	} `json:"modelUsage"`
	Turns      int               `json:"num_turns"`
	DurationMs int64             `json:"duration_ms"`
	Errors     []string          `json:"errors"`
	Denials    []json.RawMessage `json:"permission_denials"`
	Terminal   string            `json:"terminal_reason"`
	APIStatus  json.RawMessage   `json:"api_error_status"`
}

// Parse maps one stdout line to zero or more events. Anything it cannot read
// becomes an EvOther (never an error); partial-message stream events are
// dropped.
func (p *Parser) Parse(line string) []Event {
	line = strings.TrimSpace(line)
	if line == "" {
		return nil
	}
	raw := json.RawMessage(line)
	var w wireLine
	if err := json.Unmarshal([]byte(line), &w); err != nil {
		return []Event{{Type: EvOther, Raw: raw}}
	}
	switch w.Type {
	case "stream_event":
		return nil
	case "system":
		if w.Subtype == "init" {
			return []Event{{Type: EvInit, Raw: raw, Session: w.SessionID, Model: w.Model,
				APIKeySource: w.KeySource, Version: w.Version, Mode: w.Mode}}
		}
		return []Event{{Type: EvOther, Raw: raw}}
	case "assistant":
		return p.assistant(raw, &w)
	case "user":
		return p.user(raw, &w)
	case "rate_limit_event":
		if w.Info == nil {
			return []Event{{Type: EvOther, Raw: raw}}
		}
		rl := RateLimit{Status: w.Info.Status, ResetsAt: w.Info.ResetsAt, Type: w.Info.Type,
			OverageStatus: w.Info.OverageStatus, UsingOverage: w.Info.UsingOverage}
		if rl.Rejected() {
			p.lastLimit = rl
		} else if rl.Status == "allowed" {
			p.lastLimit = RateLimit{}
		}
		return []Event{{Type: EvRateLimit, Raw: raw, Limit: rl}}
	case "result":
		res, ok := p.result(line)
		if !ok {
			return []Event{{Type: EvOther, Raw: raw}}
		}
		return []Event{{Type: EvResult, Raw: raw, Result: &res}}
	}
	return []Event{{Type: EvOther, Raw: raw}}
}

func blocksOf(m *wireMessage) []wireBlock {
	if m == nil || len(m.Content) == 0 {
		return nil
	}
	var bs []wireBlock
	if err := json.Unmarshal(m.Content, &bs); err != nil {
		// content may be a plain string
		var s string
		if json.Unmarshal(m.Content, &s) == nil && s != "" {
			return []wireBlock{{Type: "text", Text: s}}
		}
		return nil
	}
	return bs
}

func (p *Parser) assistant(raw json.RawMessage, w *wireLine) []Event {
	var out []Event
	for _, b := range blocksOf(w.Message) {
		switch b.Type {
		case "text":
			if strings.TrimSpace(b.Text) != "" {
				out = append(out, Event{Type: EvText, Raw: raw, Text: b.Text})
			}
		case "thinking", "redacted_thinking":
			out = append(out, Event{Type: EvThinking, Raw: raw})
		case "tool_use":
			ev := Event{Type: EvToolUse, Raw: raw, Tool: b.Name, ToolID: b.ID, Input: b.Input}
			var in map[string]json.RawMessage
			if json.Unmarshal(b.Input, &in) == nil {
				ev.FilePath = jsonString(in["file_path"])
				if ev.FilePath == "" {
					ev.FilePath = jsonString(in["notebook_path"])
				}
				ev.Command = jsonString(in["command"])
			}
			out = append(out, ev)
		}
	}
	if len(out) == 0 {
		out = append(out, Event{Type: EvOther, Raw: raw})
	}
	return out
}

func (p *Parser) user(raw json.RawMessage, w *wireLine) []Event {
	var out []Event
	for _, b := range blocksOf(w.Message) {
		if b.Type != "tool_result" {
			continue
		}
		text := toolResultText(b.Content)
		out = append(out, Event{
			Type: EvToolResult, Raw: raw, ToolID: b.ToolUseID, Output: text, IsError: b.IsError,
			HookDenied: strings.HasPrefix(text, "PreToolUse:") && strings.Contains(text, "hook"),
		})
	}
	if len(out) == 0 {
		out = append(out, Event{Type: EvOther, Raw: raw})
	}
	return out
}

func jsonString(r json.RawMessage) string {
	var s string
	if len(r) > 0 && json.Unmarshal(r, &s) == nil {
		return s
	}
	return ""
}

// toolResultText reads a tool_result's content (a string, or blocks) and caps it.
func toolResultText(c json.RawMessage) string {
	if len(c) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(c, &s) == nil {
		return capText(s)
	}
	var bs []wireBlock
	if json.Unmarshal(c, &bs) == nil {
		var parts []string
		for _, b := range bs {
			if b.Type == "text" && b.Text != "" {
				parts = append(parts, b.Text)
			}
		}
		return capText(strings.Join(parts, "\n"))
	}
	return ""
}

func capText(s string) string {
	if len(s) <= maxToolOutput {
		return s
	}
	s = s[:maxToolOutput]
	for len(s) > 0 && !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}
	return s
}

func (p *Parser) result(line string) (Result, bool) {
	var w wireResult
	if err := json.Unmarshal([]byte(line), &w); err != nil {
		return Result{}, false
	}
	r := Result{
		Session: w.Session, Subtype: w.Subtype, IsError: w.IsError,
		USD: w.Cost, InTokens: w.Usage.In, OutTokens: w.Usage.Out,
		CacheRead: w.Usage.CacheRead, CacheWrite: w.Usage.CacheWrite,
		Turns: w.Turns, WallMs: w.DurationMs, Errors: w.Errors,
		Denials: len(w.Denials), Terminal: w.Terminal,
	}
	if s, ok := w.Result.(string); ok {
		r.Text = s
	}
	if so := strings.TrimSpace(string(w.Structure)); so != "" && so != "null" {
		r.Output = append(json.RawMessage(nil), w.Structure...)
	}
	best := -1.0
	for name, mu := range w.ModelUsage {
		if mu.Cost > best || (mu.Cost == best && name < r.Model) {
			best, r.Model = mu.Cost, name
		}
	}
	r.LimitHit, r.ResetsAt = p.limitHit(&r, w.APIStatus)
	return r, true
}

// limitHit decides whether a result ended on the plan's usage limit: a
// rejected rate-limit event came before it, the API status is 429, or the
// error text says so.
func (p *Parser) limitHit(r *Result, apiStatus json.RawMessage) (bool, int64) {
	if !r.IsError {
		return false, 0
	}
	hit := p.lastLimit.Rejected()
	if strings.TrimSpace(string(apiStatus)) == "429" {
		hit = true
	}
	hay := strings.ToLower(r.Text + " " + strings.Join(r.Errors, " ") + " " + r.Subtype + " " + r.Terminal)
	for _, k := range []string{"usage limit", "rate limit", "rate_limit", "limit reached", "hit your limit", "usage_limit"} {
		if strings.Contains(hay, k) {
			hit = true
		}
	}
	if !hit {
		return false, 0
	}
	return true, p.lastLimit.ResetsAt
}
