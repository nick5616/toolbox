// Package names turns a file name into what a person would call it: a song's
// title and, for a stem, its part. frontend/src/lib/songName.ts is the same
// rules in the window; vectors.json holds both to them.
package names

import (
	"regexp"
	"strings"
	"unicode"
)

const partWords = `lead[ _\-]?vocals?|backing[ _\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano|no vocals|no reverb|reverb|karaoke`

var (
	modelTag = regexp.MustCompile(`(?i)[ _\-]+(htdemucs(_ft|_6s)?|uvr[\w\-]*|mel_band_roformer[\w\-]*)$`)
	paren    = regexp.MustCompile(`(?i)[ _.\-]*[\[(](` + partWords + `)[\])]`)
	suffix   = regexp.MustCompile(`(?i)(?:^|[ _\-.]+)(lead[ _\-]?vocals?|backing[ _\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano)$`)
	// what a downloaded file carries that isn't the song's name
	videoTag = regexp.MustCompile(`(?i)\s*[\[(][^\[\]()]*\b(official|video|audio|visuali[sz]er|lyrics?|remaster(ed)?|hd|4k|mv)\b[^\[\]()]*[\])]`)
	bracket  = regexp.MustCompile(`\s*\[([A-Za-z0-9_\-]{11})\]`)
	spaces   = regexp.MustCompile(`[ _]+`)
)

// Name is a file as a person would say it. Part is "" for a whole song.
type Name struct {
	Title string `json:"title"`
	Part  string `json:"part"`
}

func base(path string) (dir, stem string) {
	i := strings.LastIndexAny(path, `/\`)
	if i >= 0 {
		dir, path = path[:i], path[i+1:]
	}
	if j := strings.LastIndexByte(path, '.'); j > 0 {
		path = path[:j]
	}
	return dir, path
}

// label is a part's word, written one way.
func label(word string) string {
	w := strings.ToLower(strings.Join(strings.FieldsFunc(word, func(r rune) bool { return r == ' ' || r == '_' || r == '-' }), " "))
	switch w {
	case "vocal", "acapella":
		w = "vocals"
	case "inst":
		w = "instrumental"
	case "leadvocals", "leadvocal", "lead vocal":
		w = "lead vocals"
	case "backingvocals", "backingvocal", "backing vocal":
		w = "backing vocals"
	}
	if w == "" {
		return ""
	}
	return strings.ToUpper(w[:1]) + w[1:]
}

// title cleans a song's name of tags, ids and file-name punctuation.
func title(s string) string {
	s = modelTag.ReplaceAllString(s, "")
	s = videoTag.ReplaceAllString(s, "")
	// a video's id: eleven characters that aren't a word
	s = bracket.ReplaceAllStringFunc(s, func(m string) string {
		id := bracket.FindStringSubmatch(m)[1]
		if strings.ContainsFunc(id, unicode.IsDigit) || strings.ContainsFunc(id[1:], unicode.IsUpper) {
			return ""
		}
		return m
	})
	s = strings.Trim(spaces.ReplaceAllString(s, " "), " -_.")
	// "Artist-Title" and "Artist - Title" read "Artist – Title"
	if a, b, ok := strings.Cut(s, " - "); ok {
		return a + " – " + b
	}
	if a, b, ok := strings.Cut(s, "-"); ok && capital(a) && capital(b) && !strings.Contains(b, "-") {
		return strings.TrimSpace(a) + " – " + strings.TrimSpace(b)
	}
	return s
}

func capital(s string) bool {
	for _, r := range strings.TrimSpace(s) {
		return unicode.IsUpper(r)
	}
	return false
}

// Split reads a file's path. A bare "vocals.wav" takes its folder's name.
func Split(path string) Name {
	dir, stem := base(path)
	stem = modelTag.ReplaceAllString(stem, "")
	part := ""
	if m := paren.FindStringSubmatch(stem); m != nil {
		part, stem = m[1], paren.ReplaceAllString(stem, "")
	} else if m := suffix.FindStringSubmatch(stem); m != nil {
		part, stem = m[1], suffix.ReplaceAllString(stem, "")
	}
	t := title(stem)
	if t == "" {
		if i := strings.LastIndexAny(dir, `/\`); i >= 0 {
			dir = dir[i+1:]
		}
		t = title(dir)
	}
	if t == "" {
		t = "Untitled"
	}
	return Name{Title: t, Part: label(part)}
}
