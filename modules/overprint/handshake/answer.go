package handshake

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange/tracks"
)

// Line is one sung line.
type Line struct {
	Text  string
	Words []string
	Bar   float64 // the song's bar it starts in
	Bars  float64
	Asks  bool
}

// lineGap ends a line.
const lineGap = 450.0

// Lines splits a song's words into sung lines.
func Lines(s Song) []Line {
	if s.WordsGrid.BPM <= 0 || len(s.Words) == 0 {
		return nil
	}
	var out []Line
	var text []string
	var clean []string
	from, to := 0.0, 0.0
	flush := func() {
		if len(clean) == 0 {
			return
		}
		a, b := tracks.MsBar(s.WordsGrid, from), tracks.MsBar(s.WordsGrid, to)
		l := Line{Text: strings.Join(text, " "), Words: clean, Bar: math.Max(0, math.Floor(a)), Bars: math.Max(1, math.Ceil(b-math.Floor(a)))}
		l.Asks = asks(l)
		out = append(out, l)
		text, clean = nil, nil
	}
	for _, w := range s.Words {
		if len(clean) > 0 && (w.StartMs-to > lineGap || strings.ContainsAny(text[len(text)-1], ".?!")) {
			flush()
		}
		if len(clean) == 0 {
			from = w.StartMs
		}
		to = w.EndMs
		text = append(text, strings.TrimSpace(w.Text))
		if c := Word(w.Text); c != "" {
			clean = append(clean, c)
		}
	}
	flush()
	return out
}

var openers = []string{"who", "what", "what's", "where", "when", "why", "how", "do", "does", "did", "are", "is", "can", "will", "would", "could", "have", "don't", "won't", "isn't", "am"}

func asks(l Line) bool {
	if strings.HasSuffix(strings.TrimRight(l.Text, " \"'”"), "?") {
		return true
	}
	if len(l.Words) < 2 {
		return false
	}
	if !slices.Contains(openers, l.Words[0]) {
		return false
	}
	// "when i was young" is not a question; "when will you" is.
	second := l.Words[1]
	return slices.Contains([]string{"you", "we", "i", "they", "it", "do", "did", "are", "is", "will", "can", "would", "should", "your", "the"}, second) && l.Words[0] != "when"
}

var replies = map[string][]string{
	"why":   {"because", "cause", "'cause"},
	"where": {"home", "here", "there", "in", "at", "under", "over"},
	"when":  {"tonight", "tomorrow", "yesterday", "never", "always", "soon", "now", "morning"},
	"who":   {"me", "you", "i", "she", "he", "nobody", "somebody"},
	"how":   {"like", "slowly", "easy"},
}

// reply scores how well a line replies to a question.
func reply(q, r Line) (score float64, echo string) {
	if r.Asks || len(r.Words) == 0 {
		return 0, ""
	}
	first := r.Words[0]
	if slices.Contains([]string{"yes", "yeah", "no", "because", "cause", "maybe", "never", "always", "i", "i'm", "you", "cuz"}, first) {
		score += 0.3
	}
	for _, w := range r.Words {
		if !stop[w] && len(w) > 2 && slices.Contains(q.Words, w) {
			score += 0.45
			echo = w
			break
		}
	}
	for _, w := range q.Words {
		if set, ok := replies[w]; ok {
			if slices.ContainsFunc(r.Words, func(x string) bool { return slices.Contains(set, x) }) {
				score += 0.3
			}
			break
		}
	}
	if slices.Contains(q.Words, "you") && slices.Contains([]string{"i", "i'm", "yes", "no"}, first) {
		score += 0.15
	}
	return score, echo
}

// answers: a line in one song replies to a question in the other.
func answers(a, b *song) []Found {
	la, lb := Lines(a.Song), Lines(b.Song)
	var out []Found
	ask := func(q, r []Line, from, to *song) {
		for _, x := range q {
			if !x.Asks {
				continue
			}
			best, score := Line{}, 0.0
			for _, y := range r {
				if s, _ := reply(x, y); s > score {
					best, score = y, s
				}
			}
			if score < 0.45 {
				continue
			}
			f := Found{Kind: Answer, A: from.ID, B: to.ID, ABar: x.Bar, BBar: best.Bar, Bars: math.Max(x.Bars, best.Bars), Rarity: 0.45 + 0.45*math.Min(1, score),
				Why: fmt.Sprintf("“%s” asks “%s” “%s” answers “%s”", from.Name, quote(x.Text), to.Name, quote(best.Text))}
			// A is always the first song of the pair.
			if from != a {
				f.A, f.B, f.ABar, f.BBar = f.B, f.A, f.BBar, f.ABar
			}
			out = append(out, f)
		}
	}
	ask(la, lb, a, b)
	ask(lb, la, b, a)
	return out
}

func quote(s string) string {
	r := []rune(strings.Trim(s, " ,."))
	if len(r) > 48 {
		return string(r[:46]) + "…"
	}
	return string(r)
}
