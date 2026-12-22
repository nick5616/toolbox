package arrangework

import (
	"encoding/json"
	"strings"
	"testing"

	"toolbox/core/arrange"
)

func TestBloomOptionsAreChecked(t *testing.T) {
	m := New(Config{CacheDir: t.TempDir()})
	raw := func(items ...BloomItem) json.RawMessage {
		d, _ := json.Marshal(bloomData{Items: items})
		b, _ := json.Marshal(Options{Action: ActionBloom, Data: d})
		return b
	}
	if err := m.Validate([]string{"/a.wav"}, raw(BloomItem{Path: "/a.wav"})); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []json.RawMessage{raw(), raw(BloomItem{Path: "/b.wav"}), raw(BloomItem{Path: "/a.wav", Variants: 99})} {
		if m.Validate([]string{"/a.wav"}, bad) == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}

func TestPlanNeverHasNullLists(t *testing.T) {
	m := New(Config{CacheDir: t.TempDir()})
	res, err := m.Plan(arrange.Score{TempoBPM: 120, Bars: 4}, false)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(res)
	for _, k := range []string{`"lanes":[]`, `"notes":[]`, `"missing":[]`, `"chords":[]`} {
		if !strings.Contains(string(b), k) {
			t.Errorf("%s missing in %s", k, b)
		}
	}
}
