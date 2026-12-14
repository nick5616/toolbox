package recall

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"toolbox/core"
	"toolbox/core/deps"
)

// LocalChatID is the tool Recall is a variant of.
const LocalChatID = "llm-chat"

// Module implements core.Module and core.Chainable. Its jobs are the "Ask
// your notes" step; the tool's own screen calls Service.Ask directly.
type Module struct {
	e *Engine
}

// New makes the module around an engine.
func New(e *Engine) *Module { return &Module{e: e} }

// Register adds m to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Recall", Icon: "message-circle-question", Category: core.CategoryMind,
		Tagline:     "Ask your own notes and files, with sources",
		Description: "Ask a question and the local model answers from your notes, Inbox, transcripts, scans, captions and documents, citing each passage it used. Nothing leaves this computer.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: []string{}},
		Requires:    []string{deps.Llama},
		Base:        LocalChatID,
		Order:       320, OutputSubdir: OutputSubdir,
		MaxConcurrent: 1,
	}
}

// Engine is the question-answering engine (the service uses it directly).
func (m *Module) Engine() *Engine { return m.e }

// Validate implements core.Module.
func (m *Module) Validate(_ []string, options json.RawMessage) error {
	o, err := decodeOptions(options)
	if err != nil {
		return err
	}
	return o.Validate()
}

// Result is a step job's result (JobContext.SetResult).
type Result struct {
	Question string   `json:"question"`
	Answer   string   `json:"answer"`
	Sources  []string `json:"sources"` // source titles, in order
	Empty    bool     `json:"empty"`
}

// Run implements core.Module: ask, then write the answer as Markdown.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := decodeOptions(job.Options)
	if err != nil {
		return err
	}
	if err := o.Validate(); err != nil {
		return err
	}
	job.Progress(core.IndeterminateProgress, "Reading your notes")
	ans, err := m.e.Ask(ctx, AskRequest{Question: o.Question, Scope: o.Scope, Limit: o.Limit})
	if err != nil {
		return err
	}
	job.SetTitle("Asked: " + clip(oneLine(o.Question), 60))
	stem := safeStem(clip(oneLine(o.Question), 60))
	if stem == "" {
		stem = "Answer"
	}
	path := core.UniquePath(job.OutputDir, m.e.cfg.Now().Format("2006-01-02")+" "+stem, ".md")
	md := fmt.Sprintf("# %s\n\n%s", oneLine(o.Question), AnswerMarkdown(ans))
	if err := os.WriteFile(path, []byte(md), 0o644); err != nil {
		return fmt.Errorf("writing the answer: %w", err)
	}
	if _, err := job.Output(path); err != nil {
		return err
	}
	res := Result{Question: ans.Question, Answer: ans.Text, Empty: ans.Empty, Sources: []string{}}
	for _, s := range ans.Sources {
		res.Sources = append(res.Sources, s.Title)
	}
	if err := job.SetResult(res); err != nil {
		// A very long answer: keep the file, trim the stored copy.
		res.Answer = clip(res.Answer, 8000)
		if err := job.SetResult(res); err != nil {
			return err
		}
	}
	job.Progress(1, "Answered")
	return nil
}

func decodeOptions(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(strings.TrimSpace(string(raw))) == 0 {
		return o, nil
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	return o, nil
}

// safeStem makes text usable in a file name on every OS.
func safeStem(s string) string {
	repl := strings.NewReplacer("<", "", ">", "", ":", "", `"`, "", "/", "", `\`, "", "|", "", "?", "", "*", "", "…", "")
	s = strings.Trim(strings.TrimSpace(repl.Replace(s)), ". ")
	return s
}
