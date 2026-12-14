package boards

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"toolbox/core"
)

// NotesSubdir is Notebook's folder in the library.
const NotesSubdir = "Notes"

// NotePreview is what a note tile shows: its title and first lines.
type NotePreview struct {
	Title   string `json:"title"`
	Excerpt string `json:"excerpt"` // up to 4 lines, plain text
	Exists  bool   `json:"exists"`
}

const (
	noteReadBytes  = 8 << 10
	noteExcerptMax = 4
)

// insideDir reports whether path is dir or lies beneath it (both cleaned; no
// symlink is followed, a link inside the folder that points out is refused).
func insideDir(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return false
	}
	return true
}

// ReadNotePreview reads the head of a Markdown note inside notesDir. Anything
// else (another folder, another file type, a link out) is refused: Boards
// reads notes only where Notebook keeps them and never writes them.
func ReadNotePreview(notesDir, path string) (NotePreview, error) {
	if notesDir == "" || path == "" || !filepath.IsAbs(path) {
		return NotePreview{}, core.ValidationError("That isn't a note in your Notes folder", nil)
	}
	path = filepath.Clean(path)
	if ext := strings.ToLower(filepath.Ext(path)); ext != ".md" && ext != ".markdown" {
		return NotePreview{}, core.ValidationError("That isn't a note in your Notes folder", nil)
	}
	notesDir = filepath.Clean(notesDir)
	if !insideDir(notesDir, path) {
		return NotePreview{}, core.ValidationError("That isn't a note in your Notes folder", nil)
	}
	fi, err := os.Lstat(path)
	if err != nil {
		return NotePreview{Title: titleFromName(path)}, nil
	}
	if !fi.Mode().IsRegular() { // a symlink or a folder
		return NotePreview{}, core.ValidationError("That isn't a note in your Notes folder", nil)
	}
	// A folder inside Notes that links elsewhere must not lead out of it.
	realDir, err1 := filepath.EvalSymlinks(notesDir)
	realPath, err2 := filepath.EvalSymlinks(path)
	if err1 != nil || err2 != nil || !insideDir(realDir, realPath) {
		return NotePreview{}, core.ValidationError("That isn't a note in your Notes folder", nil)
	}
	f, err := os.Open(realPath)
	if err != nil {
		return NotePreview{Title: titleFromName(path)}, nil
	}
	defer f.Close()
	buf, _ := io.ReadAll(io.LimitReader(f, noteReadBytes))
	title, excerpt := noteHead(string(buf))
	if title == "" {
		title = titleFromName(path)
	}
	return NotePreview{Title: title, Excerpt: excerpt, Exists: true}, nil
}

func titleFromName(path string) string {
	return strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
}

// noteHead finds a note's title (front matter title:, else the first # heading)
// and its first plain lines.
func noteHead(text string) (title, excerpt string) {
	text = strings.ReplaceAll(strings.TrimPrefix(text, "\xef\xbb\xbf"), "\r\n", "\n")
	lines := strings.Split(text, "\n")
	i := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		for j := 1; j < len(lines); j++ {
			l := strings.TrimSpace(lines[j])
			if l == "---" || l == "..." {
				i = j + 1
				break
			}
			if k, v, ok := strings.Cut(l, ":"); ok && strings.EqualFold(strings.TrimSpace(k), "title") {
				title = strings.Trim(strings.TrimSpace(v), `"'`)
			}
		}
	}
	var keep []string
	for ; i < len(lines) && len(keep) < noteExcerptMax; i++ {
		l := strings.TrimSpace(lines[i])
		if l == "" {
			continue
		}
		if strings.HasPrefix(l, "#") {
			h := strings.TrimSpace(strings.TrimLeft(l, "#"))
			if title == "" {
				title = h
				continue
			}
			l = h
		}
		keep = append(keep, clip(l, 160))
	}
	return clip(title, 120), strings.Join(keep, "\n")
}

func clip(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n]) + "…"
}
