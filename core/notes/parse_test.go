package notes

import (
	"reflect"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	src := "# Synth build\n\nSee [[Filter Design]] and [[Projects/Synth#Plan|the plan]].\n" +
		"Embed ![[Music/loop.wav]] and ![[pics/a b.png|300]].\n\n" +
		"Tags: #synth, #build-log and #a/b (not #123, not C#). \n" +
		"```\n[[ignored]] #nottag\n```\n" +
		"Inline `[[nope]] #nada` stays code. Same [[filter design]] again.\n" +
		"## Plan ##\n"
	p := Parse("synth.md", src)
	if p.Title != "Synth build" {
		t.Errorf("title = %q", p.Title)
	}
	wantLinks := []Link{
		{Target: "filter design", Kind: KindLink},
		{Target: "projects/synth", Heading: "Plan", Kind: KindLink},
		{Target: "Music/loop.wav", Kind: KindEmbed},
		{Target: "pics/a b.png", Kind: KindEmbed},
	}
	if !reflect.DeepEqual(p.Links, wantLinks) {
		t.Errorf("links = %+v", p.Links)
	}
	if want := []string{"synth", "build-log", "a/b"}; !reflect.DeepEqual(p.Tags, want) {
		t.Errorf("tags = %v, want %v", p.Tags, want)
	}
	if want := []string{"Synth build", "Plan"}; !reflect.DeepEqual(p.Headings, want) {
		t.Errorf("headings = %v", p.Headings)
	}
}

func TestParseTitleFallback(t *testing.T) {
	if p := Parse("Daily/2026-12-13.md", "no heading\n#tag"); p.Title != "2026-12-13" {
		t.Errorf("title = %q", p.Title)
	}
	if p := Parse("x.md", "## only h2"); p.Title != "x" {
		t.Errorf("title = %q", p.Title)
	}
}

func TestRewriteLinks(t *testing.T) {
	src := "[[Old]] and [[Old#Part|alias]] and ![[Old]] and `[[Old]]`\n```\n[[Old]]\n```\n[[Other]]"
	out, n := RewriteLinks(src, func(target string) (string, bool) {
		if NormTarget(target) == "old" {
			return "New name", true
		}
		return "", false
	})
	want := "[[New name]] and [[New name#Part|alias]] and ![[Old]] and `[[Old]]`\n```\n[[Old]]\n```\n[[Other]]"
	if n != 2 || out != want {
		t.Errorf("n=%d out=%q", n, out)
	}
	if out2, n2 := RewriteLinks("nothing", func(string) (string, bool) { return "", true }); n2 != 0 || out2 != "nothing" {
		t.Error("no links should be a no-op")
	}
}

func TestMentions(t *testing.T) {
	cases := []struct {
		text, name string
		want       bool
	}{
		{"I built the Moog clone today", "moog", true},
		{"Moogfest was fun", "moog", false},
		{"already [[Moog]] linked", "moog", false},
		{"in `code Moog`", "moog", false},
		{"```\nMoog\n```", "moog", false},
		{"Moog.", "moog", true},
	}
	for _, c := range cases {
		if got := Mentions(c.text, c.name); got != c.want {
			t.Errorf("Mentions(%q, %q) = %v", c.text, c.name, got)
		}
	}
}

func TestCleanPath(t *testing.T) {
	good := map[string]string{
		"idea":                "idea.md",
		"Projects/Synth.md":   "Projects/Synth.md",
		"A\\B\\c":             "A/B/c.md",
		"Mixer v2.1":          "Mixer v2.1.md",
		"  spaced  ":          "spaced.md",
		"Daily/2026-12-13.MD": "Daily/2026-12-13.md",
		"Ünïcode/ノート":         "Ünïcode/ノート.md",
	}
	for in, want := range good {
		if got, err := CleanPath(in); err != nil || got != want {
			t.Errorf("CleanPath(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "../x", "a/../../x", "/etc/passwd", "C:/x", "C:\\x", ".hidden", "a/.git/b", "a|b", "con", "x/nul.md", "trail.", "a//b", strings.Repeat("a", 300)} {
		if got, err := CleanPath(bad); err == nil {
			t.Errorf("CleanPath(%q) = %q, want an error", bad, got)
		}
	}
}

func TestSafeNameAndTargets(t *testing.T) {
	if got := SafeName(`  What: "is" this?  `); got != "What is this" {
		t.Errorf("SafeName = %q", got)
	}
	if SafeName("") != "Untitled" || SafeName("CON") != "_CON" || SafeName("...") != "Untitled" {
		t.Error("SafeName edge cases")
	}
	if got := LinkTargets("Projects/Synth Build.md"); !reflect.DeepEqual(got, []string{"synth build", "projects/synth build"}) {
		t.Errorf("targets = %v", got)
	}
	if DailyDate("Daily/2026-12-13.md") != "2026-12-13" || DailyDate("Other/2026-12-13.md") != "" {
		t.Error("DailyDate")
	}
}
