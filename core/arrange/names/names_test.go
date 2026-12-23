package names

import (
	"encoding/json"
	"os"
	"testing"
)

func TestVectors(t *testing.T) {
	b, err := os.ReadFile("vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var all []struct{ Path, Title, Part string }
	if err := json.Unmarshal(b, &all); err != nil {
		t.Fatal(err)
	}
	for _, v := range all {
		if got := Split(v.Path); got.Title != v.Title || got.Part != v.Part {
			t.Errorf("%s: %q %q, want %q %q", v.Path, got.Title, got.Part, v.Title, v.Part)
		}
	}
}
