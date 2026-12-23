package overprint

import "toolbox/core/arrange"

// A finish is how hard a print is processed. Its planner limits are in
// angles.finish; this is its sound while playing. Exports are mastered by
// core/arrange/export, which has a chain and a loudness for each.

// masterFor are the inserts over the whole mix.
func masterFor(finish string, seed int64) []arrange.SoundInsert {
	in := func(id, device string, params map[string]float64) arrange.SoundInsert {
		return arrange.SoundInsert{ID: "finish-" + id, Device: device, Params: params, Curves: map[string][]arrange.SoundPoint{}, Aux: []string{}, Seed: seed}
	}
	switch finish {
	case "club":
		return []arrange.SoundInsert{
			in("eq", "eq3", map[string]float64{"low": 3.5, "mid": -0.5, "high": 1.5}),
			in("limit", "limiter", map[string]float64{"drive": 5, "ceiling": -1, "release": 0.12}),
		}
	case "hyperpop":
		return []arrange.SoundInsert{
			in("eq", "eq3", map[string]float64{"low": -1.5, "mid": 1, "high": 6}),
			in("wide", "width", map[string]float64{"width": 1.4}),
			in("limit", "limiter", map[string]float64{"drive": 11, "ceiling": -1, "release": 0.04}),
		}
	}
	// Clean is what you put in, held under the ceiling.
	return []arrange.SoundInsert{in("limit", "limiter", map[string]float64{"drive": 0, "ceiling": -1, "release": 0.2})}
}
