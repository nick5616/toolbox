package outsidefiles

import (
	"testing"

	"toolbox/core/outside"
)

// The catalogue ships with Toolbox, so every entry must be a valid manifest.
func TestCatalogManifestsAreValid(t *testing.T) {
	entries := Catalog()
	if len(entries) == 0 {
		t.Fatal("empty catalogue")
	}
	for _, e := range entries {
		m, err := outside.Parse(e.Manifest)
		if err != nil {
			t.Errorf("%s: %v", e.Name, err)
			continue
		}
		if m.ID != e.Name {
			t.Errorf("%s: manifest id %q differs from its folder", e.Name, m.ID)
		}
		if len(m.Detect) == 0 {
			t.Errorf("%s: a catalogue entry needs detect", e.Name)
		}
		if len(e.Adapter) == 0 || e.Hash == "" {
			t.Errorf("%s: no adapter files", e.Name)
		}
	}
}
