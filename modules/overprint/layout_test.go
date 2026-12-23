package overprint

import "testing"

// The values are what blocks/looks layoutFor gives (wall.test.ts holds the
// other end).
func TestLayoutOfMatchesThePress(t *testing.T) {
	for seed, want := range layoutCases {
		if got := layoutOf(seed); got != want {
			t.Errorf("seed %d: %s, the press says %s", seed, got, want)
		}
	}
}

var layoutCases = map[int64]string{1: "nested", 2: "nested", 3: "rays", 7: "bands", 42: "round", 1000: "mirror", 7920: "split", 99999: "spiral", 123456789: "scattered", 1073741823: "nested"}
