// Package atlas is Atlas (Phase 28 Part B §B2.6): the constellation of how
// notes, Workbench projects, Library files, tools, pipelines and tags connect.
// Go assembles the graph from the database; the renderer lives in
// frontend/src/atlas/. The module's job is the "Find related" pipeline step.
package atlas

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
)

// Module implements core.Module and core.Chainable.
type Module struct {
	b      *Builder
	search Searcher
}

// New makes the module. search may be nil (no similarity).
func New(b *Builder, search Searcher) *Module { return &Module{b: b, search: search} }

// Register adds m to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Atlas", Icon: "orbit", Category: core.CategoryMind,
		Tagline:     "See how your notes, projects and files connect",
		Description: "A constellation of everything you keep: notes, projects, files, tools, pipelines and tags, joined by links, lineage and the work that made them. Recent things shine; running work glows.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Any: true},
		Order:       310, OutputSubdir: OutputSubdir,
		SplitInputs: true, Interactive: true,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	o, err := decodeOptions(options)
	if err != nil {
		return err
	}
	if err := o.Validate(); err != nil {
		return err
	}
	if len(inputs) == 0 {
		return core.ValidationError("Choose a file or a note", nil)
	}
	for _, in := range inputs {
		if strings.HasPrefix(in, "http://") || strings.HasPrefix(in, "https://") {
			return core.ValidationError("Atlas works on files and notes, not links", nil)
		}
		if _, err := os.Stat(in); err != nil {
			return core.ValidationError(fmt.Sprintf("%s isn't there any more", filepath.Base(in)), nil)
		}
	}
	return nil
}

func decodeOptions(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(strings.TrimSpace(string(raw))) == 0 {
		return o, nil
	}
	return decodeOver(raw, o)
}

// Result is a "Find related" job's result (JobContext.SetResult).
type Result struct {
	Input string        `json:"input"`
	Items []RelatedItem `json:"items"`
}

// Run implements core.Module: find what is related to the input and write the
// list as Markdown (Related/Related to <name>.md).
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := decodeOptions(job.Options)
	if err != nil {
		return err
	}
	if len(job.Inputs) == 0 {
		return core.ValidationError("Choose a file or a note", nil)
	}
	in := job.Inputs[0]
	job.Progress(core.IndeterminateProgress, "Looking for connections")
	var sr Searcher
	if o.Similar {
		sr = m.search
	}
	items, err := m.b.Related(ctx, in, o.Limit, sr)
	if err != nil {
		return fmt.Errorf("finding related items: %w", err)
	}
	name := strings.TrimSuffix(filepath.Base(in), filepath.Ext(in))
	job.SetTitle("Related to " + name)
	out := filepath.Join(job.OutputDir, safeName("Related to "+name)+".md")
	if err := os.WriteFile(out, []byte(Markdown(in, items)), 0o644); err != nil {
		return fmt.Errorf("writing the related list: %w", err)
	}
	if _, err := job.OutputFrom(out, in); err != nil {
		return err
	}
	if len(items) > 200 {
		items = items[:200]
	}
	if err := job.SetResult(Result{Input: in, Items: items}); err != nil {
		return err
	}
	job.Progress(1, fmt.Sprintf("%d related", len(items)))
	return nil
}

// Markdown renders the related list.
func Markdown(input string, items []RelatedItem) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Related to %s\n\n", filepath.Base(input))
	if len(items) == 0 {
		b.WriteString("Nothing is connected to this yet.\n")
		return b.String()
	}
	for _, it := range items {
		why := strings.Join(it.Why, ", ")
		if it.Kind == "note" {
			fmt.Fprintf(&b, "- [[%s]] (note) · %s\n", it.Name, why)
		} else {
			fmt.Fprintf(&b, "- %s · `%s` · %s\n", it.Name, it.Path, why)
		}
	}
	return b.String()
}

func safeName(s string) string {
	repl := strings.NewReplacer(`<`, "", `>`, "", `:`, "", `"`, "", `/`, "", `\`, "", `|`, "", `?`, "", `*`, "")
	s = strings.TrimSpace(repl.Replace(s))
	if len(s) > 100 {
		s = s[:100]
	}
	if s == "" {
		return "Related"
	}
	return s
}
