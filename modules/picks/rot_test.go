package picks

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNormRot(t *testing.T) {
	for _, c := range []struct{ in, want int }{
		{0, 0}, {90, 90}, {180, 180}, {270, 270}, {360, 0}, {450, 90},
		{-90, 270}, {-180, 180}, {-270, 90}, {-360, 0}, {80, 90}, {44, 0}, {316, 0}, {200, 180},
	} {
		if got := NormRot(c.in); got != c.want {
			t.Errorf("NormRot(%d) = %d, want %d", c.in, got, c.want)
		}
	}
}

// An unturned picture writes no "rot", so older documents and their saves are unchanged.
func TestRotOmittedWhenZero(t *testing.T) {
	d := NewDoc("Shoot", []string{"a.jpg", "b.jpg"}, 1)
	d.Items[1].Rot = 90
	d.Normalize()
	b, err := json.Marshal(d.Items)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(b), `"rot"`) != 1 || !strings.Contains(string(b), `"rot":90`) {
		t.Fatalf("items: %s", b)
	}
}
