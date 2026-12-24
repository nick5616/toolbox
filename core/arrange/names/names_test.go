package names

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestVectors(t *testing.T) {
	b, err := os.ReadFile("vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var all []struct {
		Path, Title, Part string
		Folder            bool
	}
	if err := json.Unmarshal(b, &all); err != nil {
		t.Fatal(err)
	}
	for _, v := range all {
		if v.Folder {
			SetFolder(v.Path[:strings.LastIndexAny(v.Path, `/\`)])
		}
		if got := Split(v.Path); got.Title != v.Title || got.Part != v.Part {
			t.Errorf("%s: %q %q, want %q %q", v.Path, got.Title, got.Part, v.Title, v.Part)
		}
	}
}
