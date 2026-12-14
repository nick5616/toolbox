package inbox

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"toolbox/core"
	"toolbox/core/store"
)

// Route sorts the open items among ids to dest. Items already sorted are left
// alone. Notes are plain Markdown files in <library>/Notes/ (Notebook indexes
// them); Later and boards pick up the "later"/"board" marks.
func (m *Module) Route(ctx context.Context, ids []string, dest Destination) (RouteResult, error) {
	var res RouteResult
	if m.d.Store == nil {
		return res, core.Errorf(core.CodeInternal, "The Inbox isn't ready yet")
	}
	items, err := m.openItems(ctx, ids)
	if err != nil {
		return res, err
	}
	if len(items) == 0 {
		return res, nil
	}
	now := m.now()
	routedTo, project := "", ""
	switch dest.Kind {
	case DestNote:
		rel, err := m.writeNote(items, dest.NewNote, now)
		if err != nil {
			return res, err
		}
		res.Note = rel
		routedTo = "note:" + rel
	case DestProject:
		project = strings.TrimSpace(dest.Project)
		if project == "" {
			return res, core.ValidationError("Name the project", map[string]string{"project": "Name the project"})
		}
		routedTo = "project:" + project
	case DestLater:
		if m.d.Later == nil {
			return res, core.Errorf(core.CodeInternal, "Later isn't available")
		}
		if err := m.d.Later(ctx, items); err != nil {
			return res, err
		}
		routedTo = "later"
	case DestBoard:
		if m.d.Board == nil {
			return res, core.Errorf(core.CodeInternal, "Boards isn't available")
		}
		name, err := m.d.Board(ctx, strings.TrimSpace(dest.Board), items)
		if err != nil {
			return res, err
		}
		res.Board = name
		routedTo = "board"
	default:
		return res, core.ValidationError("Pick where these go", nil)
	}
	got := make([]string, len(items))
	for i, it := range items {
		got[i] = it.ID
	}
	n, err := m.d.Store.RouteInboxItems(ctx, got, routedTo, project, now.UnixMilli())
	if err != nil {
		return res, err
	}
	res.Routed = n
	m.emitChanged(ctx)
	return res, nil
}

// Discard sets items aside. Files they point at stay where they are.
func (m *Module) Discard(ctx context.Context, ids []string) error {
	if m.d.Store == nil {
		return core.Errorf(core.CodeInternal, "The Inbox isn't ready yet")
	}
	items, err := m.openItems(ctx, ids)
	if err != nil {
		return err
	}
	got := make([]string, len(items))
	for i, it := range items {
		got[i] = it.ID
	}
	if _, err := m.d.Store.RouteInboxItems(ctx, got, "discard", "", m.now().UnixMilli()); err != nil {
		return err
	}
	m.emitChanged(ctx)
	return nil
}

// openItems loads the open items for ids, oldest first (a note reads in the
// order things were captured).
func (m *Module) openItems(ctx context.Context, ids []string) ([]Item, error) {
	items, err := m.d.Store.InboxItemsByID(ctx, ids)
	if err != nil {
		return nil, err
	}
	open := items[:0:0]
	for _, it := range items {
		if it.DoneAt == 0 {
			open = append(open, it)
		}
	}
	sort.SliceStable(open, func(i, j int) bool { return open[i].CreatedAt < open[j].CreatedAt })
	return open, nil
}

// ── notes ───────────────────────────────────────────────────────────────────

// itemBlock renders one item as a Markdown list entry (continuation lines
// indented), timestamped with its capture time.
func itemBlock(it Item, library string) string {
	at := time.UnixMilli(it.CreatedAt).Format("15:04")
	body := ""
	switch it.Kind {
	case store.InboxLink:
		if t := strings.TrimSpace(it.Text); t != "" && t != it.URL {
			body = "[" + strings.ReplaceAll(firstLine(t), "]", "\\]") + "](" + it.URL + ")"
		} else {
			body = "<" + it.URL + ">"
		}
	case store.InboxFile:
		body = embedOf(it.Path, library)
	case store.InboxVoice:
		body = strings.TrimSpace(it.Text)
		if e := embedOf(it.Path, library); body == "" {
			body = e
		} else {
			body += "\n" + e
		}
	default:
		body = strings.TrimSpace(it.Text)
	}
	if body == "" {
		body = "(empty)"
	}
	if tag := projectTag(it.Project); tag != "" {
		lines := strings.Split(body, "\n")
		lines[0] += " " + tag
		body = strings.Join(lines, "\n")
	}
	lines := strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n")
	var b strings.Builder
	fmt.Fprintf(&b, "- %s %s\n", at, lines[0])
	for _, l := range lines[1:] {
		if strings.TrimSpace(l) == "" {
			b.WriteString("\n")
		} else {
			b.WriteString("  " + l + "\n")
		}
	}
	return b.String()
}

// embedOf is a Notebook embed of a file: its library-relative path when it is
// in the library.
func embedOf(path, library string) string {
	if path == "" {
		return ""
	}
	target := filepath.ToSlash(path)
	if library != "" && inside(library, path) {
		if rel, err := filepath.Rel(library, path); err == nil {
			target = filepath.ToSlash(rel)
		}
	}
	return "![[" + target + "]]"
}

// projectTag turns a project name into a #tag ("Amp build" -> "#amp-build").
func projectTag(p string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(strings.TrimSpace(p)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	s := strings.Trim(b.String(), "-")
	if s == "" {
		return ""
	}
	return "#" + s
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return s
}

// noteFileName makes a safe file stem from a title.
func noteFileName(title string) string {
	var b strings.Builder
	for _, r := range title {
		switch {
		case r < 32 || strings.ContainsRune(`<>:"/\|?*#[]^`, r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	s := strings.Join(strings.Fields(b.String()), " ")
	s = strings.Trim(s, ". ")
	for utf8.RuneCountInString(s) > 60 {
		_, n := utf8.DecodeLastRuneInString(s)
		s = strings.TrimSpace(s[:len(s)-n])
	}
	if s == "" {
		return "Inbox"
	}
	switch strings.ToUpper(s) { // reserved Windows names
	case "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "LPT1", "LPT2", "LPT3":
		s += " note"
	}
	return s
}

// newNoteTitle names a note made from items.
func newNoteTitle(items []Item, now time.Time) string {
	if len(items) == 1 {
		it := items[0]
		switch {
		case strings.TrimSpace(it.Text) != "":
			return firstLine(it.Text)
		case it.Path != "":
			return core.StemName(it.Path)
		case it.URL != "":
			if u := strings.TrimPrefix(strings.TrimPrefix(it.URL, "https://"), "http://"); u != "" {
				return u
			}
		}
	}
	return "Inbox " + now.Format("2006-01-02 1504")
}

// writeNote appends the items to today's daily note, or writes one new note,
// and returns the note's path relative to <library>/Notes.
func (m *Module) writeNote(items []Item, newNote bool, now time.Time) (string, error) {
	lib, err := m.library()
	if err != nil {
		return "", err
	}
	notes, err := m.notesDir()
	if err != nil {
		return "", err
	}
	var blocks strings.Builder
	for _, it := range items {
		blocks.WriteString(itemBlock(it, lib))
	}

	m.noteMu.Lock()
	defer m.noteMu.Unlock()

	if !newNote && m.d.AppendDaily != nil {
		return m.d.AppendDaily(strings.TrimRight(blocks.String(), "\n"))
	}
	if !newNote {
		day := now.Format("2006-01-02")
		path := filepath.Join(notes, "Daily", day+".md")
		if err := appendNote(path, "# "+day+"\n\n", blocks.String()); err != nil {
			return "", err
		}
		return "Daily/" + day + ".md", nil
	}
	title := newNoteTitle(items, now)
	stem := noteFileName(title)
	if err := os.MkdirAll(notes, 0o755); err != nil {
		return "", fmt.Errorf("create Notes folder: %w", err)
	}
	var content string
	if len(items) == 1 && items[0].Kind == store.InboxText || len(items) == 1 && items[0].Kind == store.InboxClip {
		text := strings.TrimSpace(items[0].Text)
		content = "# " + title + "\n"
		if text != title {
			content += "\n" + text + "\n"
		}
		if tag := projectTag(items[0].Project); tag != "" {
			content += "\n" + tag + "\n"
		}
	} else {
		content = "# " + title + "\n\n" + blocks.String()
	}
	for try := 0; try < 8; try++ {
		path := core.UniquePath(notes, stem, ".md")
		if err := writeNew(path, content); err != nil {
			if os.IsExist(err) {
				continue
			}
			return "", err
		}
		return filepath.ToSlash(filepath.Base(path)), nil
	}
	return "", fmt.Errorf("write note %q: name kept clashing", stem)
}

// appendNote adds text to the end of a note, making it (with header) if it
// doesn't exist. The write is atomic: a temp file in the same folder, then a rename.
func appendNote(path, header, text string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("create %s: %w", filepath.Dir(path), err)
	}
	cur, err := os.ReadFile(path)
	var out string
	switch {
	case err == nil:
		out = string(cur)
		if out != "" && !strings.HasSuffix(out, "\n") {
			out += "\n"
		}
		out += text
	case os.IsNotExist(err):
		out = header + text
	default:
		return fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	return writeAtomic(path, out)
}

func writeAtomic(path, content string) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".inbox-*.tmp")
	if err != nil {
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	tmp := f.Name()
	_, werr := f.WriteString(content)
	cerr := f.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(tmp)
		if werr == nil {
			werr = cerr
		}
		return fmt.Errorf("write %s: %w", filepath.Base(path), werr)
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	return nil
}

// writeNew creates path with content, failing if it exists.
func writeNew(path, content string) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(content); err != nil {
		f.Close()
		_ = os.Remove(path)
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	return f.Close()
}
