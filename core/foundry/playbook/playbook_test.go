package playbook

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestDefaultFiles(t *testing.T) {
	d := Defaults()
	if len(d) != len(Names) {
		t.Fatalf("got %d files, want %d", len(d), len(Names))
	}
	short := map[string]bool{"triage.md": true, "verify.md": true, "retro.md": true, "quick-spec.md": true}
	for _, n := range Names {
		c, ok := d[n]
		if !ok || strings.TrimSpace(c) == "" {
			t.Errorf("%s missing or empty", n)
			continue
		}
		if !strings.HasPrefix(c, "# ") {
			t.Errorf("%s does not start with a # heading", n)
		}
		if !utf8.ValidString(c) {
			t.Errorf("%s is not valid UTF-8", n)
		}
		if strings.Contains(c, "placeholder") {
			t.Errorf("%s is still a placeholder", n)
		}
		words := len(strings.Fields(c))
		limit := 500
		switch {
		case n == "principles.md":
			limit = 600
		case short[n]:
			limit = 220
		}
		if words > limit {
			t.Errorf("%s has %d words, limit %d", n, words, limit)
		}
		if words < 30 {
			t.Errorf("%s has only %d words", n, words)
		}
	}
}

func TestPrinciplesHasGitRule(t *testing.T) {
	p := Defaults()["principles.md"]
	for _, w := range []string{"Never commit, push, switch branches, stash", "same working tree", "Never delete, skip, loosen", "Foundry does all git"} {
		if !strings.Contains(p, w) {
			t.Errorf("principles.md lacks %q", w)
		}
	}
}

func TestFileFor(t *testing.T) {
	if FileFor("build") != "build.md" {
		t.Fatal("FileFor")
	}
}
