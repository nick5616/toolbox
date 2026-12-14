// Package notes is Notebook's engine (Phase 28 Part B §B2.2): plain Markdown
// notes in <library>/Notes/, a link/tag index in SQLite, atomic saves with
// history, and a folder watcher. It never imports Wails or modules.
package notes

import (
	"path"
	"regexp"
	"strings"
)

// Link kinds.
const (
	KindLink  = "link"  // [[note]] / [[note#heading]]
	KindEmbed = "embed" // ![[library file]]
)

// Link is one [[...]] or ![[...]] in a note.
type Link struct {
	// Target is NormTarget(as written) for links, the path as written (forward
	// slashes) for embeds.
	Target  string `json:"target"`
	Heading string `json:"heading"`
	Kind    string `json:"kind"`
}

// Parsed is what the index keeps about a note.
type Parsed struct {
	Title    string
	Links    []Link
	Tags     []string // lowercase, unique, in order of first use
	Headings []string
}

var (
	linkRe    = regexp.MustCompile(`(!?)\[\[([^\[\]\n]+?)\]\]`)
	tagRe     = regexp.MustCompile(`(?:^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)`)
	headingRe = regexp.MustCompile(`^ {0,3}(#{1,6})[ \t]+(.+?)[ \t#]*$`)
	fenceRe   = regexp.MustCompile("^ {0,3}(```|~~~)")
)

// NormTarget is how a [[link]] target is compared: trimmed, forward slashes,
// no .md, lowercase.
func NormTarget(t string) string {
	t = strings.TrimSpace(strings.ReplaceAll(t, "\\", "/"))
	t = strings.TrimSuffix(strings.TrimSuffix(t, ".md"), ".MD")
	return strings.ToLower(strings.Trim(t, "/"))
}

// maskedLine is one line with code spans blanked (same byte length).
type maskedLine struct {
	orig, masked string
	inFence      bool
}

// maskLines splits content into lines and blanks fenced blocks and `inline
// code`, so links and tags inside code are ignored (and never rewritten).
func maskLines(content string) []maskedLine {
	lines := strings.Split(content, "\n")
	out := make([]maskedLine, len(lines))
	fenced := false
	for i, l := range lines {
		ml := maskedLine{orig: l}
		switch {
		case fenceRe.MatchString(l):
			fenced = !fenced
			ml.inFence = true
			ml.masked = strings.Repeat(" ", len(l))
		case fenced:
			ml.inFence = true
			ml.masked = strings.Repeat(" ", len(l))
		default:
			ml.masked = maskInline(l)
		}
		out[i] = ml
	}
	return out
}

func maskInline(l string) string {
	if !strings.Contains(l, "`") {
		return l
	}
	b := []byte(l)
	in := false
	for i := range b {
		if b[i] == '`' {
			in = !in
			continue
		}
		if in {
			b[i] = ' '
		}
	}
	if in { // an unclosed backtick isn't code
		return l
	}
	return string(b)
}

// splitInner splits "target#heading|alias".
func splitInner(inner string) (target, heading, alias string) {
	if i := strings.Index(inner, "|"); i >= 0 {
		inner, alias = inner[:i], inner[i+1:]
	}
	if i := strings.Index(inner, "#"); i >= 0 {
		inner, heading = inner[:i], strings.TrimSpace(inner[i+1:])
	}
	return strings.TrimSpace(inner), heading, strings.TrimSpace(alias)
}

// Parse reads a note's links, tags and headings. name is the file name
// (the title when there is no # heading).
func Parse(name, content string) Parsed {
	p := Parsed{Links: []Link{}, Tags: []string{}, Headings: []string{}}
	seenLink := map[Link]bool{}
	seenTag := map[string]bool{}
	for _, ml := range maskLines(content) {
		if ml.inFence {
			continue
		}
		if m := headingRe.FindStringSubmatch(ml.masked); m != nil {
			h := strings.TrimSpace(ml.orig[strings.Index(ml.orig, m[1])+len(m[1]):])
			h = strings.TrimSpace(strings.TrimRight(h, "# \t"))
			if h != "" {
				p.Headings = append(p.Headings, h)
				if p.Title == "" && m[1] == "#" {
					p.Title = h
				}
			}
			continue // a heading's # is not a tag
		}
		for _, m := range linkRe.FindAllStringSubmatch(ml.masked, -1) {
			target, heading, _ := splitInner(m[2])
			if target == "" {
				continue
			}
			l := Link{Kind: KindLink, Heading: heading}
			if m[1] == "!" {
				l.Kind = KindEmbed
				l.Heading = ""
				l.Target = strings.Trim(strings.ReplaceAll(target, "\\", "/"), "/")
			} else {
				l.Target = NormTarget(target)
			}
			if l.Target == "" || seenLink[l] {
				continue
			}
			seenLink[l] = true
			p.Links = append(p.Links, l)
		}
		rest := linkRe.ReplaceAllString(ml.masked, " ")
		for _, m := range tagRe.FindAllStringSubmatch(rest, -1) {
			t := strings.ToLower(strings.TrimRight(m[1], "/-"))
			if t == "" || isDigits(t) || seenTag[t] {
				continue
			}
			seenTag[t] = true
			p.Tags = append(p.Tags, t)
		}
	}
	if p.Title == "" {
		p.Title = strings.TrimSuffix(path.Base(name), path.Ext(name))
	}
	return p
}

func isDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return s != ""
}

// RewriteLinks calls fn with the target of every [[note link]] outside code
// (embeds are left alone). fn returns the new target text and whether to
// change it; a link's #heading and |alias stay. It returns the new content and
// how many links changed.
func RewriteLinks(content string, fn func(target string) (string, bool)) (string, int) {
	lines := maskLines(content)
	n := 0
	for i, ml := range lines {
		if ml.inFence || !strings.Contains(ml.masked, "[[") {
			continue
		}
		idx := linkRe.FindAllStringSubmatchIndex(ml.masked, -1)
		if len(idx) == 0 {
			continue
		}
		var b strings.Builder
		last := 0
		for _, m := range idx {
			if ml.masked[m[2]:m[3]] == "!" {
				continue
			}
			inner := ml.orig[m[4]:m[5]]
			target, _, _ := splitInner(inner)
			nt, ok := fn(target)
			if !ok {
				continue
			}
			ti := strings.Index(inner, target)
			if ti < 0 {
				continue
			}
			b.WriteString(ml.orig[last : m[4]+ti])
			b.WriteString(nt)
			last = m[4] + ti + len(target)
			n++
		}
		b.WriteString(ml.orig[last:])
		lines[i].orig = b.String()
	}
	if n == 0 {
		return content, 0
	}
	out := make([]string, len(lines))
	for i, l := range lines {
		out[i] = l.orig
	}
	return strings.Join(out, "\n"), n
}

// Mentions reports whether content mentions name (case-insensitive, whole
// words) outside code and outside [[links]].
func Mentions(content, name string) bool {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "" {
		return false
	}
	for _, ml := range maskLines(content) {
		if ml.inFence {
			continue
		}
		l := strings.ToLower(linkRe.ReplaceAllString(ml.masked, " "))
		for from := 0; from < len(l); {
			i := strings.Index(l[from:], name)
			if i < 0 {
				break
			}
			s, e := from+i, from+i+len(name)
			if boundary(l, s-1) && boundary(l, e) {
				return true
			}
			from = s + 1
		}
	}
	return false
}

// boundary reports whether the byte at i is not part of a word (or is outside).
func boundary(s string, i int) bool {
	if i < 0 || i >= len(s) {
		return true
	}
	c := s[i]
	return !(c == '_' || c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 0x80)
}
