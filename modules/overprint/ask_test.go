package overprint

import (
	"testing"

	"toolbox/core/arrange"

	"toolbox/modules/overprint/angles"
)

func TestAskOffersEveryOtherAngle(t *testing.T) {
	p := askPiece(NewDocument(), Print{Angle: angles.All[1].ID}, func(string) *arrange.Track { return nil })
	if len(p.Angles) != len(angles.All)-1 || p.Angles[0].ID != straight {
		t.Fatal(p.Angles)
	}
}
