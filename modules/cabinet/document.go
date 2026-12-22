// Package cabinet is Cabinet (Phase 29): playable effects, each one a small
// strange world you touch to change a sound. SPEC.md "Cabinet".
package cabinet

// Rack is a stack of effects in order, as the tool remembers it
// (<support>/arrange/racks.json). Frozen.
type Rack struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Slots   []Slot `json:"slots"`
	SavedAt int64  `json:"savedAt"`
}

// Slot is one effect in a rack.
type Slot struct {
	ID     string             `json:"id"`
	Effect string             `json:"effect"`
	Preset string             `json:"preset"`
	Params map[string]float64 `json:"params"` // real values
	Seed   int64              `json:"seed"`
	Off    bool               `json:"off"`
}

// Effects are the effect IDs, in cabinet order. Each has a DSP device of the
// same ID in frontend/src/blocks/dsp and a scene in frontend/src/blocks/cabinet.
var Effects = []string{"geode", "black-hole", "weather", "misprint", "laser-box", "thing", "no-far-side"}

// EffectNames are their names.
var EffectNames = map[string]string{
	"geode": "Geode", "black-hole": "Black Hole", "weather": "Weather", "misprint": "Misprint",
	"laser-box": "Laser Box", "thing": "The Thing in the Well", "no-far-side": "No Far Side",
}
