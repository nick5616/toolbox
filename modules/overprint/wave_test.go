package overprint

import "testing"

func TestPeaksOf(t *testing.T) {
	quiet, loud := byte(3), int8(-128)
	got := peaksOf([]byte{0, quiet, 0, 0, byte(loud), 0, 0}, 4)
	if len(got) != 2 || got[0] != 6 || got[1] != 255 {
		t.Errorf("%v", got)
	}
}
