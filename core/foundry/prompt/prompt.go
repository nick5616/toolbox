// Package prompt builds the prompts of Foundry's runs (SPEC §6.2). Build is
// pure and deterministic.
//
// The system prompt is stable per (kind, playbook, brief): principles, then
// the kind's playbook file, then the project brief, most stable first, and
// nothing about the item, so the CLI's prompt cache hits across items. Every
// item-specific fact is in the user message.
package prompt

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"toolbox/core/foundry"
	"toolbox/core/foundry/playbook"
)

// Size caps for text a caller hands over (callers trim too; this is the
// last line of defence for the token budget).
const (
	maxTestOut = 32 << 10 // keep the tail
	maxDiff    = 80 << 10 // keep the head
	maxFiles   = 15       // files listed per other item
	maxLessons = 30
)

type builder struct{}

// New returns the prompt builder.
func New() foundry.Prompts { return builder{} }

const finish = "Finish by returning the structured result."

// Build implements foundry.Prompts.
func (builder) Build(in foundry.PromptInput) (foundry.Prompt, error) {
	file, ok := kindFile(string(in.Kind))
	if !ok {
		return foundry.Prompt{}, fmt.Errorf("prompt: no prompt for run kind %q", in.Kind)
	}
	user, err := userMessage(in)
	if err != nil {
		return foundry.Prompt{}, err
	}
	return foundry.Prompt{
		System: system(in, file),
		User:   user,
		Schema: foundry.Schema(in.Kind),
	}, nil
}

func kindFile(kind string) (string, bool) {
	switch kind {
	case "spec", "quick-spec", "build", "fix", "rework", "escalate", "verify", "critic", "retro", "scout", "triage":
		return playbook.FileFor(kind), true
	}
	return "", false
}

func file(in foundry.PromptInput, name string) string {
	if s := strings.TrimSpace(in.Playbook[name]); s != "" {
		return s
	}
	return strings.TrimSpace(playbook.Defaults()[name])
}

func system(in foundry.PromptInput, name string) string {
	parts := []string{file(in, "principles.md"), file(in, name)}
	if b := strings.TrimSpace(in.Brief); b != "" {
		parts = append(parts, "# Project brief\n\n"+b)
	}
	return strings.Join(parts, "\n\n---\n\n") + "\n"
}

func userMessage(in foundry.PromptInput) (string, error) {
	var b strings.Builder
	var err error
	switch string(in.Kind) {
	case "spec":
		specTask(&b, in, false)
	case "quick-spec":
		specTask(&b, in, true)
	case "build":
		err = buildTask(&b, in)
	case "fix":
		err = fixTask(&b, in, false)
	case "escalate":
		err = fixTask(&b, in, true)
	case "rework":
		err = reworkTask(&b, in)
	case "verify":
		verifyTask(&b, in)
	case "critic":
		err = criticTask(&b, in)
	case "retro":
		retroTask(&b, in)
	case "scout":
		scoutTask(&b, in)
	case "triage":
		triageTask(&b, in)
	}
	if err != nil {
		return "", err
	}
	b.WriteString("\n" + finish + "\n")
	return b.String(), nil
}

// ---- kinds ----

func specTask(b *strings.Builder, in foundry.PromptInput, quick bool) {
	if in.Resumed {
		v := in.Item.SpecVersion
		fmt.Fprintf(b, "# Review of %s\n\nThe person sent your spec back", in.Item.ID)
		if v > 0 {
			fmt.Fprintf(b, " (version %d)", v)
		}
		b.WriteString(". Their notes:\n\n")
		writeNotes(b, in.Notes, in.General)
		next := "the next version"
		if v > 0 {
			next = fmt.Sprintf("version %d", v+1)
		}
		fmt.Fprintf(b, "\nWrite %s: address every note and return the whole spec.\n", next)
		return
	}
	itemHeader(b, in, true)
	if g := strings.TrimSpace(in.General); g != "" {
		b.WriteString("\n## Note from the person\n\n" + g + "\n")
	}
	if len(in.Notes) > 0 {
		if in.Item.Spec != nil {
			fmt.Fprintf(b, "\n## Previous version (v%d)\n\n%s\n", in.Item.Spec.Version, strings.TrimSpace(in.Item.Spec.Markdown))
		}
		b.WriteString("\n## Review notes to address\n\n")
		writeNotes(b, in.Notes, "")
	}
	writeActive(b, in.Active)
	if quick {
		b.WriteString("\nWrite the short spec (Goal, Change, Tests).\n")
	} else {
		b.WriteString("\nWrite the spec.\n")
	}
}

func buildTask(b *strings.Builder, in foundry.PromptInput) error {
	itemHeader(b, in, true)
	if err := writeSpec(b, in.Item); err != nil {
		return err
	}
	fmt.Fprintf(b, "\n## Round\n\n%s\n", roundLine(in.Item.Round))
	writeBusy(b, in.Busy)
	writeDirty(b, in.Dirty)
	writeActive(b, in.Active)
	writeTestCmd(b, in.TestCmd)
	b.WriteString("\nImplement the spec with its tests.\n")
	return nil
}

func fixTask(b *strings.Builder, in foundry.PromptInput, escalate bool) error {
	itemHeader(b, in, false)
	if !in.Resumed {
		if err := writeSpec(b, in.Item); err != nil {
			return err
		}
	}
	tj, err := compact(nonNilTickets(in.Tickets))
	if err != nil {
		return err
	}
	b.WriteString("\n## Failing tickets\n\n" + tj + "\n")
	if out := strings.TrimSpace(in.TestOut); out != "" {
		b.WriteString("\n## Failing output (tail)\n\n" + fence(tail(out, maxTestOut)) + "\n")
	}
	writeBusy(b, in.Busy)
	writeTestCmd(b, in.TestCmd)
	if escalate {
		b.WriteString("\nPrevious fix attempts did not work. Find the root cause before changing anything.\n")
	} else {
		b.WriteString("\nFix these tickets only.\n")
	}
	return nil
}

func reworkTask(b *strings.Builder, in foundry.PromptInput) error {
	itemHeader(b, in, false)
	if !in.Resumed {
		if err := writeSpec(b, in.Item); err != nil {
			return err
		}
		if s := strings.TrimSpace(in.Item.Summary); s != "" {
			b.WriteString("\n## What was built\n\n" + s + "\n")
		}
	}
	fmt.Fprintf(b, "\n## Sent back (%s)\n\n", roundLine(in.Item.Round))
	if len(in.Broken) == 0 {
		b.WriteString("No cards were marked as broken.\n")
	}
	for _, m := range in.Broken {
		fmt.Fprintf(b, "### %s %s\n", m.ID, m.Title)
		for i, s := range m.Steps {
			fmt.Fprintf(b, "%d. %s\n", i+1, s)
		}
		if m.Expected != "" {
			b.WriteString("Expected: " + m.Expected + "\n")
		}
		if n := strings.TrimSpace(m.Note); n != "" {
			b.WriteString("What the person saw: " + n + "\n")
		}
		for _, s := range m.Shots {
			b.WriteString("Screenshot: " + s + "\n")
		}
		b.WriteString("\n")
	}
	if g := strings.TrimSpace(in.General); g != "" {
		b.WriteString("## General note\n\n" + g + "\n")
	}
	writeBusy(b, in.Busy)
	writeTestCmd(b, in.TestCmd)
	b.WriteString("\nFix what was marked broken, as the notes say.\n")
	return nil
}

func verifyTask(b *strings.Builder, in foundry.PromptInput) {
	itemHeader(b, in, false)
	b.WriteString("\n## Test run\n\n")
	b.WriteString("Command: " + shellLine(in.TestCmd) + "\n")
	fmt.Fprintf(b, "Exit code: %d\n", in.ExitCode)
	if out := strings.TrimSpace(in.TestOut); out != "" {
		b.WriteString("\nFailing output (trimmed):\n\n" + fence(tail(out, maxTestOut)) + "\n")
	}
	if len(in.Item.Touched) > 0 {
		b.WriteString("\n## This item's files\n\n" + strings.Join(in.Item.Touched, "\n") + "\n")
	}
	if len(in.Active) > 0 {
		b.WriteString("\n## Other items' files (owner `other:<id>` when the failure is in these)\n\n")
		writeActiveLines(b, in.Active)
	}
	b.WriteString("\nDo not edit files. Triage the failures.\n")
}

func criticTask(b *strings.Builder, in foundry.PromptInput) error {
	itemHeader(b, in, false)
	if sp := in.Item.Spec; sp != nil {
		if s := strings.TrimSpace(sp.Summary); s != "" {
			b.WriteString("\n## Spec summary\n\n" + s + "\n")
		}
		aj, err := compact(nonNilCriteria(sp.Acceptance))
		if err != nil {
			return err
		}
		b.WriteString("\n## Acceptance criteria\n\n" + aj + "\n")
	}
	b.WriteString("\n## Diff\n\n" + fence(head(strings.TrimSpace(in.Diff), maxDiff)) + "\n")
	b.WriteString("\nReview the diff against the criteria. Read-only.\n")
	return nil
}

func retroTask(b *strings.Builder, in foundry.PromptInput) {
	itemHeader(b, in, false)
	b.WriteString("\n## What happened\n\n")
	fmt.Fprintf(b, "Outcome: %s\n", in.Item.Stage)
	fmt.Fprintf(b, "Spec versions: %d; rework rounds: %d; fix loops: %d\n", in.Item.SpecVersion, in.Item.Round, in.Item.FixLoops)
	if p := in.Item.Problem; p != nil {
		b.WriteString("Problem: " + p.Message + "\n")
	}
	if len(in.Notes) > 0 || strings.TrimSpace(in.General) != "" {
		b.WriteString("\nNotes from the person:\n")
		writeNotes(b, in.Notes, in.General)
	}
	if len(in.Tickets) > 0 {
		b.WriteString("\nTickets:\n")
		for _, t := range in.Tickets {
			fmt.Fprintf(b, "- %s %s (%s): %s\n", t.ID, t.Test, t.File, t.Cause)
		}
	}
	if len(in.Broken) > 0 {
		b.WriteString("\nCards sent back:\n")
		for _, m := range in.Broken {
			fmt.Fprintf(b, "- %s %s: %s\n", m.ID, m.Title, strings.TrimSpace(m.Note))
		}
	}
	if len(in.Lessons) > 0 {
		b.WriteString("\n## Existing lessons (do not repeat)\n\n")
		for i, l := range in.Lessons {
			if i == maxLessons {
				break
			}
			fmt.Fprintf(b, "- [%s] %s\n", l.Scope, l.Text)
		}
	}
	b.WriteString("\nPropose lessons, or none.\n")
}

func scoutTask(b *strings.Builder, in foundry.PromptInput) {
	b.WriteString("# Scout run\n\n## Current playbook files\n\n")
	m := in.Playbook
	if len(m) == 0 {
		m = playbook.Defaults()
	}
	for _, n := range playbook.Sorted(m) {
		b.WriteString("- " + n + "\n")
	}
	b.WriteString("\n## Ledger summary\n\n")
	if l := strings.TrimSpace(in.Ledger); l != "" {
		b.WriteString(l + "\n")
	} else {
		b.WriteString("No ledger data yet.\n")
	}
	b.WriteString("\n## Look for\n\n")
	b.WriteString("- Claude Code CLI changes: new flags, hooks, permission and structured-output behaviour, caching.\n")
	b.WriteString("- New models and guidance on using them.\n")
	b.WriteString("- Recent research and engineering write-ups on agentic coding: spec-driven development, context engineering, test-driven agents, verification, cost control.\n")
	b.WriteString("\nRead the playbook files you want to change first. Cite a source (title and URL) for every proposal; a proposal without a source is dropped.\n")
}

func triageTask(b *strings.Builder, in foundry.PromptInput) {
	b.WriteString("Request:\n\n" + strings.TrimSpace(in.Item.Request) + "\n\n")
	b.WriteString("Return a title of at most 80 characters and a size (xs, s, m, l, xl).\n")
}

// ---- pieces ----

func itemHeader(b *strings.Builder, in foundry.PromptInput, withRequest bool) {
	fmt.Fprintf(b, "# Item %s: %s\n", in.Item.ID, strings.TrimSpace(in.Item.Title))
	if withRequest {
		if r := strings.TrimSpace(in.Item.Request); r != "" {
			b.WriteString("\n## Request\n\n" + r + "\n")
		}
	}
}

func writeSpec(b *strings.Builder, it foundry.Item) error {
	sp := it.Spec
	if sp == nil {
		return fmt.Errorf("prompt: item %s has no approved spec", it.ID)
	}
	fmt.Fprintf(b, "\n## Approved spec (v%d)\n\n%s\n", sp.Version, strings.TrimSpace(sp.Markdown))
	aj, err := compact(nonNilCriteria(sp.Acceptance))
	if err != nil {
		return err
	}
	b.WriteString("\n### Acceptance criteria (JSON)\n\n" + aj + "\n")
	type card struct {
		ID       string   `json:"id"`
		Title    string   `json:"title"`
		Steps    []string `json:"steps"`
		Expected string   `json:"expected"`
	}
	cards := make([]card, 0, len(sp.ManualTests))
	for _, m := range sp.ManualTests {
		s := m.Steps
		if s == nil {
			s = []string{}
		}
		cards = append(cards, card{m.ID, m.Title, s, m.Expected})
	}
	mj, err := compact(cards)
	if err != nil {
		return err
	}
	b.WriteString("\n### Manual tests (JSON)\n\n" + mj + "\n")
	if len(sp.Files) > 0 {
		b.WriteString("\n### Expected files\n\n" + strings.Join(sp.Files, "\n") + "\n")
	}
	return nil
}

func writeNotes(b *strings.Builder, notes []foundry.ReviewNote, general string) {
	for _, n := range notes {
		where := "whole spec"
		switch {
		case strings.HasPrefix(n.Anchor, "Q"):
			where = "answer to " + n.Anchor
		case n.Anchor != "":
			where = "on " + n.Anchor
		}
		if q := strings.TrimSpace(n.Quote); q != "" {
			where += fmt.Sprintf(` ("%s")`, oneLine(q, 200))
		}
		fmt.Fprintf(b, "- %s: %s\n", where, strings.TrimSpace(n.Text))
	}
	if g := strings.TrimSpace(general); g != "" {
		b.WriteString("- general: " + g + "\n")
	}
}

func writeBusy(b *strings.Builder, busy map[string]string) {
	if len(busy) == 0 {
		return
	}
	paths := make([]string, 0, len(busy))
	for p := range busy {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	b.WriteString("\n## Busy files\n\n")
	// group by holder, holders sorted
	by := map[string][]string{}
	for _, p := range paths {
		by[busy[p]] = append(by[busy[p]], p)
	}
	holders := make([]string, 0, len(by))
	for h := range by {
		holders = append(holders, h)
	}
	sort.Strings(holders)
	for _, h := range holders {
		fmt.Fprintf(b, "%s is changing these; leave them or do them last: %s\n", h, strings.Join(by[h], ", "))
	}
}

func writeDirty(b *strings.Builder, dirty []string) {
	if len(dirty) == 0 {
		return
	}
	b.WriteString("\n## The person's uncommitted changes\n\nThese files already have the person's own uncommitted changes. Keep them; build on top and do not revert or reformat them: " + strings.Join(dirty, ", ") + "\n")
}

func writeActive(b *strings.Builder, active []foundry.ActiveItem) {
	if len(active) == 0 {
		return
	}
	b.WriteString("\n## Other items in this project right now\n\n")
	writeActiveLines(b, active)
}

func writeActiveLines(b *strings.Builder, active []foundry.ActiveItem) {
	for _, a := range active {
		files := a.Files
		more := ""
		if len(files) > maxFiles {
			more = fmt.Sprintf(", +%d more", len(files)-maxFiles)
			files = files[:maxFiles]
		}
		fmt.Fprintf(b, "- %s (%s) %s: %s%s\n", a.ID, a.Stage, strings.TrimSpace(a.Title), strings.Join(files, ", "), more)
	}
}

func writeTestCmd(b *strings.Builder, cmd []string) {
	if len(cmd) > 0 {
		b.WriteString("\nProject test command: `" + shellLine(cmd) + "`\n")
	}
}

func roundLine(round int) string {
	if round <= 0 {
		return "first build"
	}
	return fmt.Sprintf("rework round %d", round)
}

func compact(v any) (string, error) {
	var sb strings.Builder
	enc := json.NewEncoder(&sb)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return "", fmt.Errorf("prompt: encoding: %w", err)
	}
	return strings.TrimSpace(sb.String()), nil
}

func nonNilTickets(t []foundry.Ticket) []foundry.Ticket {
	if t == nil {
		return []foundry.Ticket{}
	}
	return t
}

func nonNilCriteria(c []foundry.Criterion) []foundry.Criterion {
	if c == nil {
		return []foundry.Criterion{}
	}
	return c
}

func shellLine(argv []string) string {
	if len(argv) == 0 {
		return "(none set)"
	}
	out := make([]string, len(argv))
	for i, a := range argv {
		if a == "" || strings.ContainsAny(a, " \t\"'") {
			a = `"` + strings.ReplaceAll(a, `"`, `\"`) + `"`
		}
		out[i] = a
	}
	return strings.Join(out, " ")
}

func oneLine(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.ReplaceAll(s, `"`, `'`)
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "..."
}

// fence wraps text in a code fence long enough not to be closed by its content.
func fence(s string) string {
	f := "```"
	for strings.Contains(s, f) {
		f += "`"
	}
	return f + "\n" + s + "\n" + f
}

// head keeps the first n bytes (on a rune boundary).
func head(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "\n[... trimmed]"
}

// tail keeps the last n bytes (on a rune boundary).
func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := len(s) - n
	for cut < len(s) && !utf8.RuneStart(s[cut]) {
		cut++
	}
	return "[... trimmed]\n" + s[cut:]
}
