package overprint

import (
	"os"
	"testing"
)

func TestNamedTwistsComeBack(t *testing.T) {
	s := &Service{m: &Module{cfg: Config{StateDir: t.TempDir()}}}
	wall := Twist{ID: TwistWall, Amount: 0.6, Seed: 4, Set: map[string]float64{"to": 17}}
	list, err := s.Keep(Kept{Name: "  Next   door ", Kind: "twist", Twists: []Twist{wall}})
	if err != nil || len(list) != 1 || list[0].Name != "Next door" || list[0].ID == "" {
		t.Fatalf("%v %+v", err, list)
	}
	first := list[0].ID
	// the same name for another twist is another one; for the same twist it is the same one
	if list, err = s.Keep(Kept{Name: "next door", Kind: "twist", Twists: []Twist{{ID: TwistEcho, Amount: 1}}}); err != nil || len(list) != 2 {
		t.Fatalf("%v %+v", err, list)
	}
	wall.Set["to"] = 9
	if list, err = s.Keep(Kept{Name: "Next door", Kind: "twist", Twists: []Twist{wall}}); err != nil || len(list) != 2 || list[1].ID != first || list[1].Twists[0].Set["to"] != 9 {
		t.Fatalf("%v %+v", err, list)
	}
	if list, err = s.Keep(Kept{ID: first, Name: "Thick wall", Kind: "twist", Twists: []Twist{wall}}); err != nil || list[1].Name != "Thick wall" {
		t.Fatalf("not renamed: %v %+v", err, list)
	}
	if _, err := s.Keep(Kept{Name: "Dip", Kind: "sauce", Sauce: &Sauce{Amount: 1, Set: map[string]float64{"drip": 1}}}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []Kept{{Kind: "sauce", Sauce: &Sauce{}}, {Name: "x", Kind: "twists"}, {Name: "x", Kind: "twist", Twists: []Twist{{ID: "no such"}}}, {Name: "x", Kind: "?"}} {
		if _, err := s.Keep(bad); err == nil {
			t.Errorf("%+v was kept", bad)
		}
	}
	again := &Service{m: s.m}
	if list, err = again.Unkeep(first); err != nil || len(list) != 2 {
		t.Fatalf("%v %+v", err, list)
	}
	if list, _ = again.Kept(); len(list) != 2 || list[0].Name != "Dip" || list[0].Sauce.Set["drip"] != 1 {
		t.Fatalf("%+v", list)
	}
	// a damaged file is never written over
	if err := os.WriteFile(s.keptPath(), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Keep(Kept{Name: "x", Kind: "twist", Twists: []Twist{wall}}); err == nil {
		t.Error("a damaged list was replaced")
	}
}
