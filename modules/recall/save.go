package recall

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"toolbox/core"
)

// Saving an answer into the Notebook's daily note (SPEC §B2.7: "answers can
// be saved to a note"). Notebook owns the notes folder; Recall only appends
// one block to today's daily note, atomically, and keeps the previous version
// in <support>/notes-history/ like Notebook's own saves (B0.2).

const maxDailyBytes = 4 << 20

// AnswerMarkdown renders an answer as Markdown: the question, the answer with
// its [n] citations and the list of sources.
func AnswerMarkdown(a Answer) string {
	var b strings.Builder
	fmt.Fprintf(&b, "> %s\n\n%s\n", oneLine(a.Question), strings.TrimSpace(a.Text))
	cited := map[int]bool{}
	for _, n := range a.Cited {
		cited[n] = true
	}
	var lines []string
	for _, s := range a.Sources {
		if len(cited) > 0 && !cited[s.N] {
			continue
		}
		lines = append(lines, fmt.Sprintf("%d. %s", s.N, sourceLine(s)))
	}
	if len(lines) > 0 {
		b.WriteString("\nSources:\n")
		b.WriteString(strings.Join(lines, "\n"))
		b.WriteString("\n")
	}
	return b.String()
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// sourceLine names a source; notes become [[links]] so Atlas and backlinks
// see the connection.
func sourceLine(s Source) string {
	switch s.Kind {
	case SourceNote:
		stem := strings.TrimSuffix(filepath.Base(s.Path), filepath.Ext(s.Path))
		l := "[[" + stem
		if s.Heading != "" {
			l += "#" + s.Heading
		}
		return l + "]]"
	case SourceInbox:
		return "Inbox: " + s.Title
	}
	l := s.Title
	switch s.Via {
	case "speech":
		l += ", at " + clock(s.Pos)
	case "pdf", "doc":
		if s.Pos >= 0 {
			l += fmt.Sprintf(", page %d", s.Pos+1)
		}
	}
	return l
}

// SaveToDaily appends the answer to <library>/Notes/Daily/YYYY-MM-DD.md and
// returns that path.
func (e *Engine) SaveToDaily(a Answer) (string, error) {
	if strings.TrimSpace(a.Text) == "" {
		return "", core.ValidationError("There's no answer to save", nil)
	}
	dir := e.notesDir()
	if dir == "" {
		return "", core.ValidationError("Your library folder isn't set up yet", nil)
	}
	now := e.cfg.Now()
	if e.cfg.AppendDaily != nil {
		block := fmt.Sprintf("## Recall · %s\n\n%s", now.Format("15:04"), AnswerMarkdown(a))
		rel, err := e.cfg.AppendDaily(block)
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, filepath.FromSlash(rel)), nil
	}
	day := now.Format("2006-01-02")
	path := filepath.Join(dir, "Daily", day+".md")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", fmt.Errorf("creating the Daily folder: %w", err)
	}
	var existing []byte
	if st, err := os.Stat(path); err == nil {
		if st.Size() > maxDailyBytes {
			return "", core.Errorf(core.CodeValidation, "Today's note is too large to add to")
		}
		if existing, err = os.ReadFile(path); err != nil {
			return "", fmt.Errorf("reading today's note: %w", err)
		}
		e.keepHistory(path, existing, now)
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("reading today's note: %w", err)
	}
	block := fmt.Sprintf("\n## Recall · %s\n\n%s", now.Format("15:04"), AnswerMarkdown(a))
	var out string
	if len(existing) == 0 {
		out = "# " + day + "\n" + block
	} else {
		out = strings.TrimRight(string(existing), "\n") + "\n" + block
	}
	if err := writeAtomic(path, []byte(out)); err != nil {
		return "", err
	}
	return path, nil
}

// keepHistory saves the previous version of a note (best effort).
func (e *Engine) keepHistory(path string, old []byte, now time.Time) {
	if e.cfg.Support == "" {
		return
	}
	rel, err := filepath.Rel(e.notesDir(), path)
	if err != nil {
		return
	}
	dir := filepath.Join(e.cfg.Support, "notes-history", filepath.FromSlash(filepath.ToSlash(rel)))
	if os.MkdirAll(dir, 0o755) != nil {
		return
	}
	_ = os.WriteFile(filepath.Join(dir, now.UTC().Format("20060102T150405.000Z")+".md"), old, 0o644)
}

// writeAtomic writes next to path and renames over it.
func writeAtomic(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".recall-*.tmp")
	if err != nil {
		return fmt.Errorf("saving the note: %w", err)
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return fmt.Errorf("saving the note: %w", err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return fmt.Errorf("saving the note: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return fmt.Errorf("saving the note: %w", err)
	}
	return nil
}
