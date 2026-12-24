package horizon

import "toolbox/core/arrange/render"

// Each sound's own effect chain, on the whole way through the song. The window
// hangs the same chain on the plan it plays (tools/horizon/chains.ts): change
// both.

// withChains gives a render each part's chain of devices.
func withChains(in render.Input, d *Document) render.Input {
	for _, p := range d.Parts {
		for _, e := range p.Effects {
			if in.Chains == nil {
				in.Chains = map[string][]render.Chain{}
			}
			in.Chains[p.ID] = append(in.Chains[p.ID], render.Chain{ID: e.ID, Device: e.Device, Off: e.Off, Params: e.Params})
		}
	}
	return in
}
