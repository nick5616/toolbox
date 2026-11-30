package editstudio

import (
	"testing"

	"toolbox/core"
)

func TestOrderClips(t *testing.T) {
	files := []core.RunFile{{Path: "/c/1_9.5_kill_match.mp4"}, {Path: "/c/2_4.0_funny_match.mp4"}, {Path: "/c/3_7.0_kill_other.mp4"}}
	names := func(fs []core.RunFile) string {
		s := ""
		for _, f := range fs {
			s += f.Path[3:4]
		}
		return s
	}
	cases := map[string]string{
		"": "123",
		"3_7.0_kill_other.mp4, 1_9.5_kill_match.mp4":                             "31",
		"1. 2_4.0_funny_match\n2) 3_7.0_kill_other.MP4\n- 2_4.0_funny_match.mp4": "23",
		"\"1_9.5_kill_match.mp4\"; nothing.mp4":                                  "1",
		"none of these":                                                          "123",
	}
	for order, want := range cases {
		if got := names(orderClips(files, order)); got != want {
			t.Errorf("%q: got %s, want %s", order, got, want)
		}
	}
}
