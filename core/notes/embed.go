package notes

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

// Embed kinds.
const (
	EmbedImage = "image"
	EmbedVideo = "video"
	EmbedAudio = "audio"
	EmbedPDF   = "pdf"
	EmbedNote  = "note"
	EmbedFile  = "file"
)

// Embed is what a ![[target]] points at.
type Embed struct {
	Target string `json:"target"`
	Found  bool   `json:"found"`
	Kind   string `json:"kind"`
	Name   string `json:"name"`
	// Path is the file on disk (always inside the library); "" when not found.
	Path string `json:"path"`
	// Rel is Path relative to the library, forward slashes.
	Rel string `json:"rel"`
	// NotePath is set for a note (relative to Notes/).
	NotePath string `json:"notePath"`
}

// EmbedKind sorts a file name into an embed kind by extension.
func EmbedKind(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif", ".heic", ".heif", ".tif", ".tiff", ".svg":
		return EmbedImage
	case ".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi":
		return EmbedVideo
	case ".mp3", ".wav", ".flac", ".m4a", ".ogg", ".opus", ".aac":
		return EmbedAudio
	case ".pdf":
		return EmbedPDF
	case ".md":
		return EmbedNote
	}
	return EmbedFile
}

// ResolveEmbed finds the library file a ![[target]] names: a path relative to
// the library (or to Notes/), an absolute path inside the library, or a bare
// file name the library knows. Nothing outside the library resolves.
func (n *Notebook) ResolveEmbed(target string) Embed {
	t := strings.TrimSpace(target)
	if i := strings.Index(t, "|"); i >= 0 {
		t = strings.TrimSpace(t[:i])
	}
	e := Embed{Target: target, Kind: EmbedFile}
	if t == "" || n.cfg.Library == nil {
		return e
	}
	lib := n.cfg.Library()
	if lib == "" {
		return e
	}
	var cands []string
	slash := filepath.FromSlash(strings.ReplaceAll(t, "\\", "/"))
	if filepath.IsAbs(slash) {
		cands = append(cands, slash)
	} else {
		cands = append(cands, filepath.Join(lib, slash))
		if root := n.root(); root != "" {
			cands = append(cands, filepath.Join(root, slash))
		}
		if !strings.ContainsAny(t, `/\`) && n.cfg.FindByName != nil {
			if p := n.cfg.FindByName(t); p != "" {
				cands = append(cands, p)
			}
		}
	}
	for _, c := range cands {
		c = filepath.Clean(c)
		if !within(lib, c) {
			continue
		}
		info, err := os.Stat(c)
		if err != nil || info.IsDir() {
			continue
		}
		rel, _ := filepath.Rel(lib, c)
		e.Found, e.Path, e.Rel, e.Name = true, c, filepath.ToSlash(rel), filepath.Base(c)
		e.Kind = EmbedKind(c)
		if e.Kind == EmbedNote {
			if r, ok := n.noteRel(c); ok {
				e.NotePath = r
			}
		}
		return e
	}
	// A bare note name: ![[Some note]].
	if row, ok, _ := n.ResolveLink(t); ok {
		e.Found, e.Kind, e.NotePath, e.Name = true, EmbedNote, row.Path, Stem(row.Path)
	}
	return e
}

// noteRel returns an absolute path's name relative to Notes/ when inside it.
func (n *Notebook) noteRel(abs string) (string, bool) {
	root := n.root()
	if root == "" || !within(root, abs) {
		return "", false
	}
	r, err := filepath.Rel(root, abs)
	if err != nil {
		return "", false
	}
	return filepath.ToSlash(r), true
}

// RefFor writes the Markdown that refers to a file: an embed
// (![[folder/file.ext]]) for a library file, a [[link]] for a note, and a
// plain link for a file outside the library.
func (n *Notebook) RefFor(abs string) string {
	abs = filepath.Clean(abs)
	if r, ok := n.noteRel(abs); ok && strings.EqualFold(path.Ext(r), ".md") {
		return "[[" + strings.TrimSuffix(r, ".md") + "]]"
	}
	if n.cfg.Library != nil {
		if lib := n.cfg.Library(); lib != "" && within(lib, abs) {
			if r, err := filepath.Rel(lib, abs); err == nil {
				return "![[" + filepath.ToSlash(r) + "]]"
			}
		}
	}
	return fmt.Sprintf("[%s](<%s>)", filepath.Base(abs), filepath.ToSlash(abs))
}

// SendEntry formats what "Send to Notebook" adds to today's note: one line
// per file (with the time), and the text under its title.
func (n *Notebook) SendEntry(files []string, title, body string, now time.Time) string {
	var b strings.Builder
	stamp := now.Format("15:04")
	for _, f := range files {
		fmt.Fprintf(&b, "- %s %s\n", stamp, n.RefFor(f))
	}
	body = strings.TrimSpace(body)
	if body != "" {
		if b.Len() > 0 {
			b.WriteString("\n")
		}
		title = strings.TrimSpace(title)
		if title != "" {
			fmt.Fprintf(&b, "**%s** (%s)\n\n", strings.ReplaceAll(title, "\n", " "), stamp)
		}
		b.WriteString(body)
		b.WriteString("\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

// AbsPath is where a note lives on disk (for Show in folder, Open and Save a
// copy). The note needn't exist yet.
func (n *Notebook) AbsPath(rel string) (string, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return "", err
	}
	return n.abs(p)
}
