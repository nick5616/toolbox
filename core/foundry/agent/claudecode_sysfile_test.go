package agent

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestLongSystemPromptGoesToAFile(t *testing.T) {
	dir := t.TempDir()
	s := Spec{Transcript: filepath.Join(dir, "run", "transcript.jsonl"), SystemAppend: strings.Repeat("x", 40000)}
	p, err := writeSystemFile(s)
	if err != nil || p == "" {
		t.Fatalf("file %q %v", p, err)
	}
	b, _ := os.ReadFile(p)
	if len(b) != 40000 {
		t.Fatalf("wrote %d bytes", len(b))
	}
	a := buildArgsFile(s, p)
	if !slices.Contains(a, "--append-system-prompt-file") || slices.Contains(a, "--append-system-prompt") {
		t.Fatalf("args %v", a[len(a)-8:])
	}
	if p, _ := writeSystemFile(Spec{SystemAppend: "short", Transcript: s.Transcript}); p != "" {
		t.Fatal("short prompts stay inline")
	}
}
