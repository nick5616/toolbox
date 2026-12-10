package foundry

import (
	"embed"
	"encoding/json"
	"fmt"
)

// Structured results of each run kind. The JSON schemas the CLI enforces
// (--json-schema) are in schema/*.json; these types decode them.

// SpecResult is a spec run's output (schema/spec.json).
type SpecResult struct {
	Title       string       `json:"title"`
	Summary     string       `json:"summary"`
	Markdown    string       `json:"markdown"`
	Acceptance  []Criterion  `json:"acceptance"`
	ManualTests []ManualTest `json:"manualTests"`
	Files       []string     `json:"files"`
	Size        string       `json:"size"`
	Questions   []string     `json:"questions"`
}

// BuildResult is a build/fix/rework/escalate run's output (schema/build.json).
type BuildResult struct {
	Summary     string       `json:"summary"`     // what was built, ≤ 5 sentences
	Touched     []string     `json:"touched"`     // repo-relative files changed
	TestCmd     []string     `json:"testCmd"`     // argv that runs the tests it wrote ([] = the project's)
	Tests       []string     `json:"tests"`       // names of tests added/changed
	ManualTests []ManualTest `json:"manualTests"` // updated cards (ids kept; new ones appended)
	Blocked     string       `json:"blocked"`     // "" or why it couldn't finish (→ stuck)
}

// Ticket is one triaged failure (SPEC §5.7).
type Ticket struct {
	ID    string `json:"id"`
	Test  string `json:"test"`
	File  string `json:"file"`
	Cause string `json:"cause"`
	Fix   string `json:"fix"`
	Owner string `json:"owner"` // "mine", "other:F-14" or "flaky"
}

// VerifyResult is a verify run's output (schema/verify.json).
type VerifyResult struct {
	Passed  bool     `json:"passed"`
	Tickets []Ticket `json:"tickets"`
	Rerun   []string `json:"rerun"`
}

// CriticResult (schema/critic.json).
type CriticResult struct {
	OK       bool      `json:"ok"`
	Findings []Finding `json:"findings"`
}

// RetroResult (schema/retro.json).
type RetroResult struct {
	Lessons []struct {
		Scope    string `json:"scope"`
		Text     string `json:"text"`
		Evidence string `json:"evidence"`
	} `json:"lessons"`
}

// ScoutResult (schema/scout.json).
type ScoutResult struct {
	Proposals []struct {
		Title    string   `json:"title"`
		File     string   `json:"file"`
		Change   string   `json:"change"`
		Why      string   `json:"why"`
		Effect   string   `json:"effect"`
		Sources  []Source `json:"sources"`
		NeedsApp bool     `json:"needsApp"`
	} `json:"proposals"`
}

// TriageResult (schema/triage.json).
type TriageResult struct {
	Title string `json:"title"`
	Size  string `json:"size"`
}

//go:embed schema/*.json
var schemaFS embed.FS

// Schema returns the JSON schema for a run kind (nil for kinds without one).
func Schema(k RunKind) json.RawMessage {
	name := ""
	switch k {
	case "spec", "quick-spec":
		name = "spec"
	case "build", "fix", "rework", "escalate":
		name = "build"
	case "verify":
		name = "verify"
	case "critic":
		name = "critic"
	case "retro":
		name = "retro"
	case "scout":
		name = "scout"
	case "triage":
		name = "triage"
	default:
		return nil
	}
	b, err := schemaFS.ReadFile("schema/" + name + ".json")
	if err != nil {
		panic(fmt.Sprintf("foundry: schema %s: %v", name, err))
	}
	return json.RawMessage(b)
}
