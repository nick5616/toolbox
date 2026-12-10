// Package playbook holds Foundry's default playbook (SPEC §10.1): one
// markdown file per run kind plus principles.md, embedded. User overrides
// live in <support>/foundry/playbook/ and are merged by the engine.
package playbook

import (
	"embed"
	"io/fs"
	"sort"
	"strings"
)

//go:embed *.md
var files embed.FS

// Names lists the playbook files in display order.
var Names = []string{
	"principles.md", "spec.md", "quick-spec.md", "build.md", "fix.md", "rework.md",
	"escalate.md", "verify.md", "critic.md", "retro.md", "scout.md", "triage.md",
}

// Defaults returns every default file by name.
func Defaults() map[string]string {
	out := map[string]string{}
	entries, _ := fs.ReadDir(files, ".")
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		b, err := files.ReadFile(e.Name())
		if err == nil {
			out[e.Name()] = string(b)
		}
	}
	return out
}

// FileFor names the playbook file of a run kind ("build" → "build.md").
func FileFor(kind string) string { return kind + ".md" }

// Sorted returns names in display order, then any others alphabetically.
func Sorted(m map[string]string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, n := range Names {
		if _, ok := m[n]; ok {
			out = append(out, n)
			seen[n] = true
		}
	}
	rest := []string{}
	for n := range m {
		if !seen[n] {
			rest = append(rest, n)
		}
	}
	sort.Strings(rest)
	return append(out, rest...)
}
