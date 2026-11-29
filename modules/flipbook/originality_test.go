package flipbook

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Originality (SPEC §0.3): nothing in Flipbook's code or strings may name or
// suggest the product it takes ideas from. The pattern is assembled from
// pieces so this file doesn't contain the names it forbids.
var forbidden = regexp.MustCompile(`(?i)` + strings.Join([]string{"flip" + "note", "hat" + "ena", "nin" + "tendo", "ugo" + "memo", `\bds` + `i?\b`}, "|"))

func TestOriginality(t *testing.T) {
	root := "."
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if filepath.Base(path) == "originality_test.go" {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if loc := forbidden.FindIndex(b); loc != nil {
			t.Errorf("%s mentions %q", path, b[loc[0]:loc[1]])
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
