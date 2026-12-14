package recall

import (
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	mi "toolbox/core/mediaindex"
)

// The notes corpus: every .md file under <library>/Notes, cut into passages
// and scored with BM25 in memory. Recall reads the files itself (not
// Notebook's index or Smart search), so a question about your notes works
// even when neither is ready; unchanged files are cached by mtime and size.

const (
	maxNoteBytes   = 512 << 10
	maxNoteFiles   = 20000
	passageTarget  = 500  // start a new passage after this many characters
	passageMax     = 1100 // never longer than this
	maxPassageText = 1200
)

// passage is one piece of text with where it came from.
type passage struct {
	kind    SourceKind
	path    string // absolute file path ("" for an Inbox text)
	title   string
	heading string
	line    int
	itemID  string
	project string // Inbox: the project it belongs to
	mtime   int64  // Unix ms: when the note changed / the item was made
	text    string
	toks    []string // stemmed tokens
}

type noteDoc struct {
	path     string
	mtime    int64
	size     int64
	title    string
	passages []*passage
}

type corpus struct {
	mu   sync.Mutex
	docs map[string]*noteDoc
}

func newCorpus() *corpus { return &corpus{docs: map[string]*noteDoc{}} }

// load returns every note under dir, reading only what changed.
func (c *corpus) load(dir string) []*noteDoc {
	c.mu.Lock()
	defer c.mu.Unlock()
	seen := map[string]bool{}
	var out []*noteDoc
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != dir && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if len(out) >= maxNoteFiles || !strings.EqualFold(filepath.Ext(p), ".md") || strings.HasPrefix(d.Name(), ".") {
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return nil // never follow links out of the notes folder
		}
		info, err := d.Info()
		if err != nil || info.Size() > maxNoteBytes {
			return nil
		}
		seen[p] = true
		if cached, ok := c.docs[p]; ok && cached.mtime == info.ModTime().UnixMilli() && cached.size == info.Size() {
			out = append(out, cached)
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		doc := parseNote(p, string(b), info.ModTime().UnixMilli(), info.Size())
		c.docs[p] = doc
		out = append(out, doc)
		return nil
	})
	for p := range c.docs {
		if !seen[p] {
			delete(c.docs, p)
		}
	}
	return out
}

// parseNote cuts a Markdown note into passages at headings, blank lines and
// size limits.
func parseNote(path, text string, mtime, size int64) *noteDoc {
	doc := &noteDoc{path: path, mtime: mtime, size: size}
	stem := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	doc.title = stem
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	start := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" { // front matter
		for i := 1; i < len(lines) && i < 200; i++ {
			if strings.TrimSpace(lines[i]) == "---" {
				start = i + 1
				break
			}
		}
	}
	heading := ""
	var buf strings.Builder
	bufLine := 0
	titleSet := false
	flush := func() {
		t := strings.TrimSpace(buf.String())
		buf.Reset()
		if len([]rune(t)) < 12 { // a stray line is not worth a passage
			return
		}
		doc.passages = append(doc.passages, &passage{
			kind: SourceNote, path: path, title: doc.title, heading: heading, line: bufLine,
			mtime: mtime, text: clip(t, maxPassageText), toks: stems(mi.Tokens(heading + " " + t)),
		})
	}
	for i := start; i < len(lines); i++ {
		ln := lines[i]
		trim := strings.TrimSpace(ln)
		if h, ok := headingOf(trim); ok {
			flush()
			if !titleSet && strings.HasPrefix(trim, "# ") {
				doc.title, titleSet = h, true
			}
			heading = h
			continue
		}
		if trim == "" {
			if buf.Len() >= passageTarget {
				flush()
			}
			continue
		}
		if buf.Len() == 0 {
			bufLine = i + 1
		}
		buf.WriteString(ln)
		buf.WriteByte('\n')
		if buf.Len() >= passageMax {
			flush()
		}
	}
	flush()
	for _, p := range doc.passages {
		p.title = doc.title
	}
	return doc
}

func headingOf(trim string) (string, bool) {
	if !strings.HasPrefix(trim, "#") {
		return "", false
	}
	n := 0
	for n < len(trim) && trim[n] == '#' {
		n++
	}
	if n > 6 || n >= len(trim) || trim[n] != ' ' {
		return "", false
	}
	return strings.TrimSpace(trim[n:]), true
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// stem is a light suffix stripper, enough to match "projects" with "project"
// and "filtering" with "filter".
func stem(t string) string {
	for _, suf := range []string{"ing", "ed", "es", "s"} {
		if strings.HasSuffix(t, suf) && len(t)-len(suf) >= 4 {
			return t[:len(t)-len(suf)]
		}
	}
	return t
}

func stems(toks []string) []string {
	out := make([]string, len(toks))
	for i, t := range toks {
		out[i] = stem(t)
	}
	return out
}

var stopwords = func() map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(`a about after again all also am an and any are as at be been before being but by can could did do does doing done
		for from get got had has have having he her here him his how i if in into is it its just last me more most my of on or other our out over
		she should so some than that the their them then there these they this those to too up us very was we were what when where which who whom
		why will with would you your yours tell show find give list notes note wrote write written say said remember recall`) {
		m[w] = true
	}
	return m
}()

// Keywords picks the content words of a question (folded, deduplicated,
// longest first so the rare words lead, at most 8).
func Keywords(question string) []string {
	var out []string
	seen := map[string]bool{}
	for _, t := range mi.Tokens(question) {
		if len([]rune(t)) < 2 || stopwords[t] || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	sort.SliceStable(out, func(i, j int) bool { return len(out[i]) > len(out[j]) })
	if len(out) > 8 {
		out = out[:8]
	}
	return out
}

type scoredPassage struct {
	p     *passage
	score float64
}

// bm25 scores passages against the question's keywords. A passage must hold
// at least half of the keywords (one when there are one or two).
func bm25(passages []*passage, keywords []string) []scoredPassage {
	if len(passages) == 0 || len(keywords) == 0 {
		return nil
	}
	terms := stems(keywords)
	df := make([]int, len(terms))
	total := 0
	counts := make([][]int, len(passages))
	for i, p := range passages {
		total += len(p.toks)
		c := make([]int, len(terms))
		for _, tok := range p.toks {
			for ti, t := range terms {
				if tok == t || (len(t) >= 4 && strings.HasPrefix(tok, t)) {
					c[ti]++
				}
			}
		}
		for ti, n := range c {
			if n > 0 {
				df[ti]++
			}
		}
		counts[i] = c
	}
	avg := float64(total) / float64(len(passages))
	if avg == 0 {
		avg = 1
	}
	need := 1
	if len(terms) > 2 {
		need = (len(terms) + 1) / 2
	}
	const k1, b = 1.2, 0.75
	n := float64(len(passages))
	var out []scoredPassage
	for i, p := range passages {
		matched, score := 0, 0.0
		for ti, c := range counts[i] {
			if c == 0 {
				continue
			}
			matched++
			idf := math.Log(1 + (n-float64(df[ti])+0.5)/(float64(df[ti])+0.5))
			f := float64(c)
			score += idf * f * (k1 + 1) / (f + k1*(1-b+b*float64(len(p.toks))/avg))
		}
		if matched >= need {
			out = append(out, scoredPassage{p, score})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].score > out[j].score })
	return out
}
