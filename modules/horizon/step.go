package horizon

import (

	"toolbox/core/arrange"
	"toolbox/modules/arrangework"
)

// Ready-made horizons for the "Grow a path" step (pipeline_grow.go).

func arrangeItem(path string, role arrange.Role) arrangework.BloomItem {
	return arrangework.BloomItem{Path: path, Role: role}
}

// ShapePoints is a ready-made horizon.
func ShapePoints(shape string, bars float64) []arrange.Point {
	heights := map[string][]float64{
		"wave":   {0.35, 0.75, 0.4, 0.9, 0.3},
		"flat":   {0.6, 0.6},
		"valley": {0.8, 0.45, 0.2, 0.55, 0.85},
		"cliff":  {0.4, 0.65, 0.95, 0.2, 0.2},
		"rise":   {0.2, 0.4, 0.6, 0.9, 0.5},
	}
	h, ok := heights[shape]
	if !ok {
		h = heights["rise"]
	}
	out := make([]arrange.Point, len(h))
	for i, v := range h {
		out[i] = arrange.Point{Bar: bars * float64(i) / float64(len(h)-1), Height: v, Density: v}
	}
	return out
}

