package outside

import (
	"encoding/json"
	"strings"
	"testing"
)

const goodManifest = `{
  "v": 1, "id": "thing", "name": "Thing", "kind": "command", "category": "audio",
  "accepts": {"extensions": ["WAV", ".flac"], "perFile": true},
  "run": ["{tool_dir}/bin/thing.exe", "--in", "{input}", "--q", "{opt_quality}"],
  "options": [
    {"id": "quality", "label": "Quality", "type": "number", "default": 5, "min": 1, "max": 10},
    {"id": "mode", "label": "Mode", "type": "choice", "default": "fast", "choices": [["fast", "Fast"], ["best", "Best"]]},
    {"id": "loud", "label": "Loud", "type": "bool"}
  ],
  "checks": [{"exists": "{tool_dir}/bin/thing.exe", "message": "Thing isn't installed"}],
  "progress": {"regex": "(\\d+)%"}
}`

func TestParseNormalizes(t *testing.T) {
	m, err := Parse([]byte(goodManifest))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(m.Accepts.Extensions, ",") != ".wav,.flac" || m.Accepts.MaxInputs != 500 || m.Concurrency != 1 {
		t.Fatalf("not normalized: %+v", m.Accepts)
	}
	if m.Outputs == nil || m.Outputs.Glob != "*" || len(m.OK) != 1 || m.OK[0] != 0 || m.Progress.Scale != 100 || m.Icon != "box" {
		t.Fatalf("command defaults missing: %+v", m)
	}
	d := m.Descriptor(`C:\tools\thing`)
	if d.ID != "ext-thing" || d.Outside == nil || !d.SplitInputs || d.Outside.Options[0].DefaultNum != 5 || d.Outside.Options[1].DefaultText != "fast" {
		t.Fatalf("descriptor: %+v", d)
	}
	if ToolID("ext-thing") != "thing" || ToolID("picks") != "" {
		t.Fatal("ToolID")
	}
}

func TestValidateRefuses(t *testing.T) {
	cases := map[string]func(m map[string]any){
		"version":     func(m map[string]any) { m["v"] = 2 },
		"id":          func(m map[string]any) { m["id"] = "Thing" },
		"kind":        func(m map[string]any) { m["kind"] = "web" },
		"no run":      func(m map[string]any) { delete(m, "run") },
		"category":    func(m map[string]any) { m["category"] = "games" },
		"extension":   func(m map[string]any) { m["accepts"] = map[string]any{"extensions": []string{".w a v"}} },
		"concurrency": func(m map[string]any) { m["concurrency"] = 9 },
		"subdir":      func(m map[string]any) { m["outputSubdir"] = "a/b" },
		"option type": func(m map[string]any) { m["options"] = []any{map[string]any{"id": "x", "label": "X", "type": "date"}} },
		"option default": func(m map[string]any) {
			m["options"] = []any{map[string]any{"id": "x", "label": "X", "type": "number", "default": 20, "max": 10}}
		},
		"choice default": func(m map[string]any) {
			m["options"] = []any{map[string]any{"id": "x", "label": "X", "type": "choice", "default": "z", "choices": [][]string{{"a", "A"}}}}
		},
		"duplicate opt": func(m map[string]any) {
			m["options"] = []any{map[string]any{"id": "x", "label": "X", "type": "bool"}, map[string]any{"id": "x", "label": "Y", "type": "bool"}}
		},
		"check two kinds": func(m map[string]any) {
			m["checks"] = []any{map[string]any{"exists": "a", "runs": []string{"b"}, "message": "m"}}
		},
		"check message":   func(m map[string]any) { m["checks"] = []any{map[string]any{"exists": "a"}} },
		"progress groups": func(m map[string]any) { m["progress"] = map[string]any{"regex": `\d+`} },
		"unknown field":   func(m map[string]any) { m["shell"] = "cmd" },
		"inputs program":  func(m map[string]any) { m["run"] = []string{"{inputs}"} },
		"detect escape":   func(m map[string]any) { m["detect"] = []string{"../x"} },
	}
	for name, mut := range cases {
		var m map[string]any
		if err := json.Unmarshal([]byte(goodManifest), &m); err != nil {
			t.Fatal(err)
		}
		mut(m)
		b, _ := json.Marshal(m)
		if _, err := Parse(b); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestDecodeOptions(t *testing.T) {
	m, err := Parse([]byte(goodManifest))
	if err != nil {
		t.Fatal(err)
	}
	got, err := m.DecodeOptions(nil)
	if err != nil || got["quality"] != 5.0 || got["mode"] != "fast" || got["loud"] != false {
		t.Fatalf("defaults: %v %v", got, err)
	}
	got, err = m.DecodeOptions(json.RawMessage(`{"quality": 7, "loud": true}`))
	if err != nil || got["quality"] != 7.0 || got["loud"] != true || got["mode"] != "fast" {
		t.Fatalf("values: %v %v", got, err)
	}
	for _, bad := range []string{`{"quality": 11}`, `{"mode": "slow"}`, `{"nope": 1}`, `{"loud": "yes"}`, `[1]`} {
		if _, err := m.DecodeOptions(json.RawMessage(bad)); err == nil {
			t.Errorf("%s: no error", bad)
		}
	}
}
