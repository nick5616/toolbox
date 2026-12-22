package render

import (
	_ "embed"
	"encoding/json"
	"math"
	"strings"
	"sync"

	"toolbox/core/arrange"
)

// Device parameter ranges, generated from blocks/dsp by
// frontend/scripts/dsp-params.mjs (a test fails when they're stale).
//
//go:embed params.json
var paramsJSON []byte

// ParamDef is a device knob's range.
type ParamDef struct {
	ID      string   `json:"id"`
	Min     float64  `json:"min"`
	Max     float64  `json:"max"`
	Def     float64  `json:"def"`
	Scale   string   `json:"scale"`
	Choices []string `json:"choices,omitempty"`
}

// DeviceDef is what Go knows about a device.
type DeviceDef struct {
	Params []ParamDef `json:"params"`
}

type deviceTable struct {
	// Source is a hash of the dsp.ts files the table was made from.
	Source  string               `json:"source"`
	Devices map[string]DeviceDef `json:"devices"`
}

var devices = sync.OnceValue(func() deviceTable {
	var t deviceTable
	if err := json.Unmarshal(paramsJSON, &t); err != nil {
		panic("render: params.json: " + err.Error())
	}
	return t
})

// Device returns a device's knobs.
func Device(id string) (DeviceDef, bool) {
	d, ok := devices().Devices[id]
	return d, ok
}

func (d DeviceDef) param(id string) (ParamDef, bool) {
	for _, p := range d.Params {
		if p.ID == id {
			return p, true
		}
	}
	return ParamDef{}, false
}

// Real turns 0..1 of a knob's range into its value.
func (p ParamDef) Real(v float64) float64 {
	v = math.Max(0, math.Min(1, v))
	switch p.Scale {
	case "log":
		if p.Min > 0 && p.Max > p.Min {
			return p.Min * math.Pow(p.Max/p.Min, v)
		}
	case "int", "choice":
		return math.Round(p.Min + v*(p.Max-p.Min))
	case "toggle":
		if v >= 0.5 {
			return p.Max
		}
		return p.Min
	}
	return p.Min + v*(p.Max-p.Min)
}

// insert builds an insert, keeping only the parameters the device has.
func (b *builder) insert(id, device string, fromSec, toSec float64, params map[string]float64, curves map[string][]arrange.SoundPoint) (arrange.SoundInsert, bool) {
	def, ok := Device(device)
	if !ok {
		b.note("The %s effect isn't built yet, so it was left out.", strings.ReplaceAll(device, "-", " "))
		return arrange.SoundInsert{}, false
	}
	in := arrange.SoundInsert{ID: id, Device: device, Params: map[string]float64{}, Curves: map[string][]arrange.SoundPoint{}, Aux: []string{}, FromSec: math.Max(0, fromSec), ToSec: toSec, Seed: b.score.Seed}
	for k, v := range params {
		if p, ok := def.param(k); ok {
			in.Params[k] = math.Max(p.Min, math.Min(p.Max, v))
		}
	}
	for k, c := range curves {
		if p, ok := def.param(k); ok {
			for i := range c {
				c[i].V = math.Max(p.Min, math.Min(p.Max, c[i].V))
			}
			in.Curves[k] = c
		}
	}
	return in, true
}

// The filter device's "type" choices.
const (
	filterLowPass  = 0
	filterHighPass = 1
)
