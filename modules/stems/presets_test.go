package stems

import "testing"

// Every preset is listed once in the UI order, names a model and its stems, and
// sits in a card group.
func TestPresetsComplete(t *testing.T) {
	seen := map[Preset]bool{}
	for _, id := range presetOrder {
		if seen[id] {
			t.Fatalf("%s listed twice", id)
		}
		seen[id] = true
		p, ok := presets[id]
		if !ok {
			t.Fatalf("%s has no spec", id)
		}
		if p.Model == "" || p.Short == "" || p.Group == "" || len(p.Stems) < 2 || p.DownloadBytes <= 0 {
			t.Errorf("%s: incomplete spec %+v", id, p)
		}
		if p.Speed != "" && p.Speed != "fast" && p.Speed != "best" {
			t.Errorf("%s: speed %q", id, p.Speed)
		}
	}
	if len(seen) != len(presets) {
		t.Fatalf("presetOrder lists %d of %d presets", len(seen), len(presets))
	}
	infos := PresetInfos()
	if len(infos) != len(presetOrder) || infos[len(infos)-1].Group != groupCleanUp || infos[0].Group != groupSplit {
		t.Fatalf("PresetInfos = %+v", infos)
	}
}
