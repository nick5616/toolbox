package foundry

import (
	"regexp"
	"strings"
	"unicode"
)

const maxTitle = 80

var mdPrefix = regexp.MustCompile("^(\\s*(#{1,6}|[-*+]|>|\\d+[.)]|- \\[[ xX]\\])\\s+)+")

// firstLineTitle makes an item title from a request: its first non-empty
// line, markdown markers stripped, at most 80 characters.
func firstLineTitle(request string) string {
	for _, line := range strings.Split(request, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		line = mdPrefix.ReplaceAllString(line, "")
		line = strings.NewReplacer("**", "", "__", "", "`", "", "*", "", "~~", "").Replace(line)
		line = strings.TrimSpace(strings.Join(strings.Fields(line), " "))
		if line == "" {
			continue
		}
		return trimRunes(line, maxTitle)
	}
	return ""
}

func trimRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return strings.TrimSpace(string(r[:n]))
}

// slugify makes a lower-case ASCII slug (letters, digits, single dashes).
func slugify(s string, max int) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(s) {
		switch {
		case r < unicode.MaxASCII && (unicode.IsLetter(r) || unicode.IsDigit(r)):
			b.WriteRune(r)
			dash = false
		default:
			if b.Len() > 0 && !dash {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	out := strings.Trim(b.String(), "-")
	if max > 0 && len(out) > max {
		out = strings.Trim(out[:max], "-")
	}
	return out
}

var failLineRe = regexp.MustCompile(`(?i)(fail|error|panic|exception|assert|not ok|✗|✖|traceback|expected|cannot|undefined)`)

// failingExcerpt trims test output to the lines around failures (±ctx lines)
// and at most maxBytes (SPEC §5.7).
func failingExcerpt(out string, ctx, maxBytes int) string {
	out = strings.ReplaceAll(out, "\r\n", "\n")
	lines := strings.Split(strings.TrimRight(out, "\n"), "\n")
	keep := make([]bool, len(lines))
	any := false
	for i, l := range lines {
		if failLineRe.MatchString(l) {
			any = true
			for j := i - ctx; j <= i+ctx; j++ {
				if j >= 0 && j < len(lines) {
					keep[j] = true
				}
			}
		}
	}
	if !any {
		for j := len(lines) - 2*ctx; j < len(lines); j++ {
			if j >= 0 {
				keep[j] = true
			}
		}
	}
	var b strings.Builder
	gap := false
	for i, l := range lines {
		if !keep[i] {
			gap = true
			continue
		}
		if gap && b.Len() > 0 {
			b.WriteString("…\n")
		}
		gap = false
		b.WriteString(l)
		b.WriteByte('\n')
		if b.Len() > maxBytes {
			break
		}
	}
	s := b.String()
	if len(s) > maxBytes {
		s = s[:maxBytes]
	}
	return strings.TrimRight(s, "\n")
}

// tailBytes keeps the last n bytes of b.
func tailBytes(b []byte, n int) []byte {
	if len(b) <= n {
		return b
	}
	return append([]byte(nil), b[len(b)-n:]...)
}
