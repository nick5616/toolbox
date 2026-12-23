package jam

import "testing"

func TestUntouched(t *testing.T) {
	for name, c := range map[string]struct {
		moves []Gesture
		want  bool
	}{
		"nothing":                  {nil, true},
		"only started":             {[]Gesture{{Control: "jump"}, {Control: "play"}}, true},
		"a touch at the start":     {[]Gesture{{Control: "play"}, {Control: "filter", StartMs: 20}}, false},
		"a jump while it plays":    {[]Gesture{{Control: "play"}, {Control: "jump", StartMs: 4000}}, false},
		"stopped and nothing more": {[]Gesture{{Control: "play"}, {Control: "play", StartMs: 4000}}, true},
	} {
		if got := untouched(c.moves); got != c.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}
