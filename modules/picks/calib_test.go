package picks

import (
	"context"
	"testing"
)

// TestSetupThreshold documents how setupMaxLayout was calibrated: on
// fixture photos (a setup shares its palette), the colour-layout distance
// between bursts of one setup stays well under it and between bursts of
// different setups well over it.
func TestSetupThreshold(t *testing.T) {
	s := writeShoot(t, t.TempDir(), 5, 4, 1)
	layouts := make([][]float32, len(s.paths))
	for i, p := range s.paths {
		f, err := measure(context.Background(), Deps{}, p, false, false)
		if err != nil {
			t.Fatal(err)
		}
		layouts[i] = f.layout
	}
	within, across := 0.0, 1.0
	for i := range layouts {
		for j := i + 1; j < len(layouts); j++ {
			d := layoutDistance(layouts[i], layouts[j])
			if s.truthSetup[i] == s.truthSetup[j] {
				within = max(within, d)
			} else if s.truthSetup[j]-s.truthSetup[i] == 1 { // only neighbouring setups meet in a shoot
				across = min(across, d)
			}
		}
	}
	t.Logf("max within-setup %.4f, min across-setup %.4f, threshold %.4f", within, across, setupMaxLayout)
	if within >= setupMaxLayout || across <= setupMaxLayout {
		t.Fatalf("threshold %.3f doesn't separate %.3f from %.3f", setupMaxLayout, within, across)
	}
}
