package fixture

import (
	"math"
	"testing"
)

func TestSoundsAreRepeatableAndSafe(t *testing.T) {
	a, b := Song(100, 0, 180, 3), Song(100, 0, 180, 3)
	for n, s := range a {
		peak := 0.0
		for i, v := range s.L {
			if v != b[n].L[i] {
				t.Fatalf("%s differs between runs at %d", n, i)
			}
			peak = math.Max(peak, math.Abs(v))
		}
		if peak < .05 || peak > 1.2 {
			t.Errorf("%s peaks at %.2f", n, peak)
		}
	}
	if n := len(Kit(120, 1)["drums"].L); n != 8*SR {
		t.Errorf("a 4-bar loop at 120 is %d samples, want %d", n, 8*SR)
	}
}
