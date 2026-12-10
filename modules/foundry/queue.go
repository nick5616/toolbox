package foundry

import (
	"fmt"
	"strings"
	"unicode"
)

// Limits for "Queue features".
const (
	maxRequestFileBytes = 1 << 20 // 1 MiB per request file
	maxQueuedPerStep    = 100     // items one step may queue
)

// splitRequests turns a request text into one request per item.
//
//   - SplitFile: the whole text (trimmed) is one request.
//   - SplitList: each top-level list item ("- ", "* ", "+ ", "1. ", "1) ") is
//     one request, with its indented continuation lines and fenced code;
//     checked task items ("[x]") are skipped. A text with no list items is
//     split on blank lines instead (paragraphs that are only a heading are
//     skipped).
func splitRequests(text string, mode Split) []string {
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	if mode != SplitList {
		if t := strings.TrimSpace(text); t != "" {
			return []string{t}
		}
		return []string{}
	}
	if items := listItems(text); len(items) > 0 {
		return items
	}
	return paragraphs(text)
}

// listMarker returns the text after a top-level list marker, if line starts one.
func listMarker(line string) (string, bool) {
	if len(line) >= 2 && (line[0] == '-' || line[0] == '*' || line[0] == '+') && (line[1] == ' ' || line[1] == '\t') {
		return strings.TrimLeft(line[2:], " \t"), true
	}
	i := 0
	for i < len(line) && i < 9 && line[i] >= '0' && line[i] <= '9' {
		i++
	}
	if i > 0 && i+1 < len(line) && (line[i] == '.' || line[i] == ')') && (line[i+1] == ' ' || line[i+1] == '\t') {
		return strings.TrimLeft(line[i+2:], " \t"), true
	}
	return "", false
}

func isFence(line string) bool {
	t := strings.TrimLeft(line, " ")
	return strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~")
}

func listItems(text string) []string {
	var out []string
	var cur []string
	have, inFence := false, false
	flush := func() {
		if !have {
			return
		}
		body := strings.TrimSpace(strings.Join(dedent(cur), "\n"))
		have, cur = false, nil
		switch {
		case strings.HasPrefix(body, "[x] "), strings.HasPrefix(body, "[X] "):
			return // already done
		case strings.HasPrefix(body, "[ ] "):
			body = strings.TrimSpace(body[4:])
		}
		if body != "" {
			out = append(out, body)
		}
	}
	for _, line := range strings.Split(text, "\n") {
		if inFence {
			if have {
				cur = append(cur, line)
			}
			if isFence(line) {
				inFence = false
			}
			continue
		}
		if first, ok := listMarker(line); ok {
			flush()
			have, cur = true, []string{first}
			continue
		}
		if isFence(line) {
			inFence = true
			if line[0] != ' ' && line[0] != '\t' {
				flush() // an unindented fence ends the list item; its contents aren't items
			} else if have {
				cur = append(cur, line)
			}
			continue
		}
		if !have {
			continue // headings and intro text before the first item
		}
		if strings.TrimSpace(line) == "" {
			cur = append(cur, "")
			continue
		}
		if line[0] == ' ' || line[0] == '\t' {
			cur = append(cur, line)
			continue
		}
		flush() // an unindented non-list line ends the list item
	}
	flush()
	return out
}

// dedent removes the common leading whitespace of the continuation lines.
func dedent(lines []string) []string {
	if len(lines) < 2 {
		return lines
	}
	min := -1
	for _, l := range lines[1:] {
		if strings.TrimSpace(l) == "" {
			continue
		}
		n := len(l) - len(strings.TrimLeftFunc(l, unicode.IsSpace))
		if min < 0 || n < min {
			min = n
		}
	}
	out := []string{lines[0]}
	for _, l := range lines[1:] {
		if min > 0 && len(l) >= min && strings.TrimSpace(l[:min]) == "" {
			l = l[min:]
		}
		out = append(out, l)
	}
	return out
}

func paragraphs(text string) []string {
	var out []string
	for _, p := range strings.Split(text, "\n\n") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if strings.HasPrefix(p, "#") && !strings.Contains(p, "\n") {
			continue
		}
		out = append(out, p)
	}
	return out
}

// ── cell links ──
//
// A pipeline cell must never queue its items twice (PrepareStep is retried
// every 5 s while it waits, and after a restart). Each queued request ends
// with an HTML comment naming the cell; the next call finds the items again
// by that comment. Nothing is kept in memory.

const markerPrefix = "<!-- toolbox-pipeline:"

func cellKey(runID, stepID string, index int) string {
	return fmt.Sprintf("%s%s:%s:%d:", markerPrefix, runID, stepID, index)
}

func withMarker(request, key string, n int) string {
	if key == "" {
		return request
	}
	return fmt.Sprintf("%s\n\n%s%d -->", request, key, n)
}

// markerOrder returns n if request carries key's marker.
func markerOrder(request, key string) (int, bool) {
	i := strings.LastIndex(request, key)
	if key == "" || i < 0 {
		return 0, false
	}
	var n int
	if _, err := fmt.Sscanf(request[i+len(key):], "%d -->", &n); err != nil {
		return 0, false
	}
	return n, true
}

// joinIDs is "F-12, F-13".
func joinIDs(ids []string) string { return strings.Join(ids, ", ") }
