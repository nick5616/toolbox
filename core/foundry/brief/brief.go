// Package brief implements foundry.Briefer (SPEC §5.2): the project card,
// the repo's own rules, a repo map and the accepted lessons, as deterministic
// markdown of at most 6 000 tokens (4 characters per token). The same repo
// state and lessons always give the same bytes, so every run in a project at
// one HEAD shares a cached prompt prefix.
package brief

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"toolbox/core/foundry"
	"toolbox/core/foundry/git"
)

const (
	// MaxTokens is the size cap of a brief; a token is estimated as 4 characters.
	MaxTokens     = 6000
	charsPerToken = 4
	// RulesTokens is how much of CLAUDE.md / AGENTS.md goes in verbatim.
	RulesTokens = 2000
	// MaxMapLines is the repo map's line budget.
	MaxMapLines = 400

	maxTrackedForMap = 50000
	maxFilesPerDir   = 40
	maxSymbols       = 8
	maxSymbolFile    = 200 << 10
	maxLineChars     = 160
	churnCommits     = 200
	maxLessons       = 50
)

type briefer struct{ git *git.Client }

// New returns the briefer; it finds git on PATH when first used.
func New() foundry.Briefer { return &briefer{git: git.NewClient("")} }

// NewWith returns a briefer that uses the given git client.
func NewWith(c *git.Client) foundry.Briefer { return &briefer{git: c} }

// Brief builds the brief for in.Project.
func (b *briefer) Brief(ctx context.Context, in foundry.BriefInput) (string, error) {
	p := in.Project
	if p.Path == "" {
		return "", fmt.Errorf("the project has no path")
	}
	card := projectCard(p)
	rules := rulesSection(p.Path)
	lessons := lessonsSection(in.Lessons)

	var tracked []string
	var churn map[string]int
	if p.Scan.IsGit {
		var err error
		if tracked, err = b.git.TrackedFiles(ctx, p.Path); err != nil {
			return "", err
		}
		if churn, err = b.git.Churn(ctx, p.Path, churnCommits); err != nil {
			return "", err
		}
	}

	limit := MaxTokens * charsPerToken
	maxLines := MaxMapLines
	for {
		out := assemble(card, rules, repoMap(p.Path, tracked, churn, maxLines, p.Scan.IsGit), lessons)
		if len(out) <= limit || maxLines <= 10 {
			return capText(out, limit), nil
		}
		maxLines = maxLines * 3 / 4
	}
}

func assemble(parts ...string) string {
	var kept []string
	for _, s := range parts {
		if s != "" {
			kept = append(kept, strings.TrimRight(s, "\n"))
		}
	}
	return strings.Join(kept, "\n\n") + "\n"
}

// capText cuts s to at most limit bytes on a line boundary.
func capText(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	const note = "\n[brief cut to fit]\n"
	cut := s[:limit-len(note)]
	if i := strings.LastIndexByte(cut, '\n'); i > 0 {
		cut = cut[:i]
	}
	for !utf8.ValidString(cut) && len(cut) > 0 {
		cut = cut[:len(cut)-1]
	}
	return cut + note
}

func cmdText(own, suggested []string) string {
	c := own
	if len(c) == 0 {
		c = suggested
	}
	if len(c) == 0 {
		return ""
	}
	return "`" + strings.Join(c, " ") + "`"
}

func projectCard(p foundry.Project) string {
	var b strings.Builder
	name := p.Name
	if name == "" {
		name = filepath.Base(p.Path)
	}
	fmt.Fprintf(&b, "# Project: %s\n\n", name)
	if len(p.Scan.Stack) > 0 {
		fmt.Fprintf(&b, "- Stack: %s\n", strings.Join(p.Scan.Stack, ", "))
	}
	if p.Scan.Branch != "" {
		fmt.Fprintf(&b, "- Branch: %s\n", p.Scan.Branch)
	}
	var cmds []string
	for _, c := range []struct {
		label    string
		own, sug []string
	}{
		{"test", p.TestCmd, p.Scan.TestCmd}, {"build", p.BuildCmd, p.Scan.BuildCmd},
		{"lint", p.LintCmd, p.Scan.LintCmd}, {"dev", p.DevCmd, p.Scan.DevCmd},
	} {
		if t := cmdText(c.own, c.sug); t != "" {
			cmds = append(cmds, c.label+" "+t)
		}
	}
	if len(cmds) > 0 {
		fmt.Fprintf(&b, "- Commands: %s\n", strings.Join(cmds, "; "))
	}
	if p.Scan.Files > 0 {
		fmt.Fprintf(&b, "- Tracked files: %d (%s)\n", p.Scan.Files, humanBytes(p.Scan.Bytes))
	}
	if len(p.Scan.TopFolders) > 0 {
		fmt.Fprintf(&b, "- Largest folders: %s\n", strings.Join(p.Scan.TopFolders, ", "))
	}
	if !p.Scan.IsGit {
		b.WriteString("- Not a git repository.\n")
	}
	b.WriteString("- Foundry commits for you; do not run git commands that change history or the branch.\n")
	return b.String()
}

func humanBytes(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.0f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}

// rulesSection puts the first RulesTokens of CLAUDE.md and AGENTS.md
// verbatim, sharing one budget (CLAUDE.md first).
func rulesSection(dir string) string {
	budget := RulesTokens * charsPerToken
	var b strings.Builder
	for _, name := range []string{"CLAUDE.md", "AGENTS.md"} {
		if budget <= 0 {
			break
		}
		raw, err := readHead(filepath.Join(dir, name), budget+1)
		if err != nil || len(raw) == 0 {
			continue
		}
		text := strings.ReplaceAll(string(raw), "\r\n", "\n")
		cut := false
		if len(text) > budget {
			text, cut = cutOnLine(text, budget), true
		}
		fmt.Fprintf(&b, "## Rules from %s\n\n%s\n", name, strings.TrimRight(text, "\n"))
		if cut {
			b.WriteString("\n[… the rest is in the file]\n")
		}
		b.WriteString("\n")
		budget -= len(text)
	}
	return b.String()
}

func readHead(path string, n int) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	buf := make([]byte, n)
	m, _ := f.Read(buf)
	for m < n { // a short read is not necessarily the end
		k, err := f.Read(buf[m:])
		m += k
		if err != nil || k == 0 {
			break
		}
	}
	return buf[:m], nil
}

// cutOnLine returns at most max bytes of s, ending at a line break when one
// is near, and never inside a UTF-8 sequence.
func cutOnLine(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := s[:max]
	if i := strings.LastIndexByte(cut, '\n'); i > max*3/4 {
		return cut[:i]
	}
	for len(cut) > 0 && !utf8.ValidString(cut) {
		cut = cut[:len(cut)-1]
	}
	return cut
}

func lessonsSection(ls []foundry.Lesson) string {
	var use []foundry.Lesson
	for _, l := range ls {
		if l.Status == "proposed" || l.Status == "dismissed" || strings.TrimSpace(l.Text) == "" {
			continue
		}
		use = append(use, l)
	}
	if len(use) == 0 {
		return ""
	}
	sort.SliceStable(use, func(i, j int) bool {
		if use[i].Scope != use[j].Scope {
			return use[i].Scope > use[j].Scope // "project" before "global"
		}
		return use[i].ID < use[j].ID
	})
	if len(use) > maxLessons {
		use = use[:maxLessons]
	}
	var b strings.Builder
	b.WriteString("## Lessons learned\n\n")
	for _, l := range use {
		t := strings.Join(strings.Fields(l.Text), " ")
		if len(t) > 400 {
			t = cutOnLine(t, 400) + "…"
		}
		fmt.Fprintf(&b, "- %s\n", t)
	}
	return b.String()
}
