package overprint

import (
	"testing"

	"toolbox/core/arrange"
)

func TestAskOffersTheTwistsThatAreOff(t *testing.T) {
	p := askPiece(NewDocument(), Print{Twists: []Twist{{ID: TwistWall}}}, func(string) *arrange.Track { return nil })
	if len(p.Angles) != len(TwistKinds)-1 {
		t.Fatal(p.Angles)
	}
}
