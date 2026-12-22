package cabinet

// The effects' knobs and presets, exported from the window's TypeScript so jobs
// and pipelines can use them without it:
//
//	cd frontend && UPDATE_CABINET_PRESETS=1 npx vitest run src/blocks/cabinet/presets.export.test.ts
//
// The same test fails when presets.json is stale.

import (
	_ "embed"
	"encoding/json"
	"math"
	"sync"
)

//go:embed presets.json
var presetsJSON []byte

// ParamInfo is one knob's range.
type ParamInfo struct {
	ID    string  `json:"id"`
	Label string  `json:"label"`
	Min   float64 `json:"min"`
	Max   float64 `json:"max"`
	Def   float64 `json:"def"`
	Scale string  `json:"scale"`
}

// PresetInfo is one preset.
type PresetInfo struct {
	ID     string             `json:"id"`
	Name   string             `json:"name"`
	Params map[string]float64 `json:"params"`
	Seed   int64              `json:"seed"`
}

// EffectInfo is an effect as jobs know it.
type EffectInfo struct {
	ID      string       `json:"id"`
	Name    string       `json:"name"`
	Params  []ParamInfo  `json:"params"`
	Presets []PresetInfo `json:"presets"`
}

var catalog = sync.OnceValue(func() []EffectInfo {
	var out []EffectInfo
	if err := json.Unmarshal(presetsJSON, &out); err != nil {
		panic("cabinet: presets.json: " + err.Error())
	}
	return out
})

func effectInfo(id string) (EffectInfo, bool) {
	for _, e := range catalog() {
		if e.ID == id {
			return e, true
		}
	}
	return EffectInfo{}, false
}

func (p ParamInfo) stepped() bool {
	return p.Scale == "int" || p.Scale == "choice" || p.Scale == "toggle"
}

func (p ParamInfo) clamp(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return p.Def
	}
	v = math.Max(p.Min, math.Min(p.Max, v))
	if p.stepped() {
		v = math.Round(v)
	}
	return v
}

// fromNorm turns a drawn 0..1 into the knob's real value.
func (p ParamInfo) fromNorm(n float64) float64 {
	n = math.Max(0, math.Min(1, n))
	if p.Scale == "log" && p.Min > 0 {
		return p.Min * math.Pow(p.Max/p.Min, n)
	}
	return p.clamp(p.Min + (p.Max-p.Min)*n)
}
