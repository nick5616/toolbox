package workbench

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"toolbox/core"
)

// The project's log is a plain Markdown note in <library>/Notes/Projects/, so
// Notebook (which indexes <library>/Notes) shows it too. Workbench only
// creates that one file and appends sections to it, atomically.

const (
	notesDir     = "Notes"
	projectsSub  = "Projects"
	logTimeForm  = "2006-01-02 15:04"
	maxNoteBytes = 4 << 20
)

// LogEntry is one dated section of a project's note.
type LogEntry struct {
	Heading string `json:"heading"` // "2026-12-13 14:05"
	Body    string `json:"body"`
	At      int64  `json:"at"` // Unix ms parsed from the heading, 0 if it isn't a date
}

// safeNoteName turns a project name into a file stem.
func safeNoteName(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r < 0x20, strings.ContainsRune(`\/:*?"<>|`, r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	s := strings.Join(strings.Fields(b.String()), " ")
	s = strings.Trim(s, ". ")
	if utf8.RuneCountInString(s) > 80 {
		s = strings.TrimSpace(string([]rune(s)[:80]))
	}
	if s == "" {
		s = "Project"
	}
	return s
}

// notesRoot is <library>/Notes ("" library = an error).
func (m *Module) notesRoot() (string, error) {
	lib := ""
	if m.d.Library != nil {
		lib = m.d.Library()
	}
	if lib == "" {
		return "", core.Errorf(core.CodeInternal, "The library folder isn't set")
	}
	return filepath.Join(lib, notesDir), nil
}

// notePath resolves a doc's relative note file, refusing anything that would
// leave <library>/Notes.
func (m *Module) notePath(rel string) (string, error) {
	root, err := m.notesRoot()
	if err != nil {
		return "", err
	}
	if rel == "" {
		return "", core.Errorf(core.CodeNotFound, "This project has no note yet")
	}
	abs := filepath.Join(root, filepath.FromSlash(rel))
	back, err := filepath.Rel(root, abs)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) || filepath.IsAbs(back) {
		return "", core.ValidationError("That note is outside the Notes folder", nil)
	}
	return abs, nil
}

// pickNoteFile finds a free "Projects/<name>.md" (not on disk, not used by
// another project in taken).
func (m *Module) pickNoteFile(name string, taken map[string]bool) (string, error) {
	root, err := m.notesRoot()
	if err != nil {
		return "", err
	}
	stem := safeNoteName(name)
	for i := 0; i < 1000; i++ {
		s := stem
		if i > 0 {
			s = fmt.Sprintf("%s %d", stem, i+1)
		}
		rel := projectsSub + "/" + s + ".md"
		if taken[strings.ToLower(rel)] {
			continue
		}
		if _, err := os.Stat(filepath.Join(root, projectsSub, s+".md")); errors.Is(err, fs.ErrNotExist) {
			return rel, nil
		}
	}
	return "", core.Errorf(core.CodeInternal, "Couldn't find a free note name for %s", name)
}

// writeAtomic writes data to path through a temp file in the same folder.
func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create %s: %w", dir, err)
	}
	f, err := os.CreateTemp(dir, ".wb-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp note: %w", err)
	}
	tmp := f.Name()
	_, werr := f.Write(data)
	cerr := f.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("write note: %w", errors.Join(werr, cerr))
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("replace note: %w", err)
	}
	return nil
}

func readNote(path string) (string, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if fi.Size() > maxNoteBytes {
		return "", core.ValidationError("This project's note is too large to add to", nil).
			WithHint("Start a new note for the older entries in Notebook")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return strings.ToValidUTF8(string(b), ""), nil
}

// escapeHeadings stops user text from starting a new entry: a line beginning
// with "# " or "## " gets a backslash.
func escapeHeadings(s string) string {
	lines := strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n")
	for i, l := range lines {
		if strings.HasPrefix(l, "# ") || strings.HasPrefix(l, "## ") || l == "#" || l == "##" {
			lines[i] = `\` + l
		}
	}
	return strings.Join(lines, "\n")
}

// formatEntry is the Markdown of one log entry.
func formatEntry(at time.Time, text string, files []string) string {
	var b strings.Builder
	b.WriteString("## " + at.Format(logTimeForm) + "\n\n")
	if t := strings.TrimSpace(text); t != "" {
		b.WriteString(escapeHeadings(t) + "\n\n")
	}
	if len(files) > 0 {
		b.WriteString("Files:\n\n")
		for _, f := range files {
			b.WriteString("- " + filepath.Base(f) + " (" + f + ")\n")
		}
		b.WriteString("\n")
	}
	return b.String()
}

// appendEntry adds an entry to the note at path, creating it with a title.
func appendEntry(path, title string, at time.Time, text string, files []string) error {
	cur, err := readNote(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		cur = "# " + title + "\n\n"
	case err != nil:
		return err
	}
	if cur != "" && !strings.HasSuffix(cur, "\n") {
		cur += "\n"
	}
	if cur != "" && !strings.HasSuffix(cur, "\n\n") {
		cur += "\n"
	}
	return writeAtomic(path, []byte(cur+formatEntry(at, text, files)))
}

// parseLog reads the "## <date>" sections of a note, in file order.
func parseLog(text string) []LogEntry {
	out := []LogEntry{}
	var cur *LogEntry
	var body []string
	flush := func() {
		if cur != nil {
			cur.Body = strings.TrimSpace(strings.Join(body, "\n"))
			out = append(out, *cur)
		}
		cur, body = nil, nil
	}
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, "## ") {
			flush()
			h := strings.TrimSpace(strings.TrimPrefix(line, "## "))
			e := LogEntry{Heading: h}
			if t, err := time.ParseInLocation(logTimeForm, h, time.Local); err == nil {
				e.At = t.UnixMilli()
			}
			cur = &e
			continue
		}
		if cur != nil {
			body = append(body, line)
		}
	}
	flush()
	return out
}
