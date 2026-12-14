package notes

import (
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"toolbox/core"
)

// MaxNoteBytes caps what Notebook reads and writes for one note.
const MaxNoteBytes = 4 << 20

var (
	badNameChars = regexp.MustCompile(`[\\/:*?"<>|\x00-\x1f]`)
	windowsBad   = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])$`)
	dailyRe      = regexp.MustCompile(`^Daily/(\d{4}-\d{2}-\d{2})\.md$`)
	driveRe      = regexp.MustCompile(`^[A-Za-z]:`)
)

// CleanPath turns a note path as typed into the form the index keeps:
// relative to Notes/, forward slashes, ending in .md. It refuses absolute
// paths, "..", hidden segments, characters Windows can't store, and any
// extension other than .md.
func CleanPath(rel string) (string, error) {
	p := strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if p == "" {
		return "", core.ValidationError("Give the note a name", nil)
	}
	if strings.HasPrefix(p, "/") || driveRe.MatchString(p) {
		return "", core.ValidationError("A note's path is inside the Notes folder", nil)
	}
	segs := strings.Split(p, "/")
	for i, s := range segs {
		s = strings.TrimSpace(s)
		switch {
		case s == "" || s == "." || s == "..":
			return "", core.ValidationError("That note path isn't valid", nil)
		case strings.HasPrefix(s, "."):
			return "", core.ValidationError("Notes can't start with a dot", nil)
		case badNameChars.MatchString(s):
			return "", core.ValidationError("A note name can't contain \\ / : * ? \" < > |", nil)
		case strings.HasSuffix(s, "."):
			return "", core.ValidationError("A name can't end with a dot", nil)
		case windowsBad.MatchString(strings.TrimSuffix(s, path.Ext(s))):
			return "", core.ValidationError("That name is reserved by Windows", nil)
		}
		segs[i] = s
	}
	p = strings.Join(segs, "/")
	if strings.ToLower(path.Ext(p)) == ".md" {
		p = p[:len(p)-3] + ".md"
	} else {
		p += ".md" // "Mixer v2.1" is a name, not an extension
	}
	if len(p) > 240 {
		return "", core.ValidationError("That note path is too long", nil)
	}
	return p, nil
}

// SafeName makes a note's file name (without .md) from a title.
func SafeName(title string) string {
	n := badNameChars.ReplaceAllString(strings.TrimSpace(title), " ")
	n = strings.Join(strings.Fields(n), " ")
	n = strings.Trim(n, ". ")
	if r := []rune(n); len(r) > 80 {
		n = strings.TrimSpace(string(r[:80]))
	}
	if n == "" {
		return "Untitled"
	}
	if windowsBad.MatchString(n) {
		n = "_" + n
	}
	return n
}

// Stem is a note path's file name without folders or .md.
func Stem(rel string) string {
	return strings.TrimSuffix(path.Base(rel), path.Ext(rel))
}

// LinkTargets are the NormTarget forms a [[link]] to the note may take: its
// bare name and its path.
func LinkTargets(rel string) []string {
	byPath := NormTarget(rel)
	byName := NormTarget(Stem(rel))
	if byPath == byName {
		return []string{byName}
	}
	return []string{byName, byPath}
}

// DailyDate returns the date of a Daily/YYYY-MM-DD.md note, else "".
func DailyDate(rel string) string {
	if m := dailyRe.FindStringSubmatch(rel); m != nil {
		return m[1]
	}
	return ""
}

// toSlash is filepath.ToSlash on a relative path.
func toSlash(p string) string { return filepath.ToSlash(p) }
