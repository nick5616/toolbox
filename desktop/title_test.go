package desktop

import "testing"

func TestMainTitle(t *testing.T) {
	cases := []struct{ app, ws, want string }{
		{"", "", "Toolbox"},
		{"Paint+", "", "Paint+ — Toolbox"},
		{"", "Client work", "Toolbox — Client work"},
		{"Picks", "Client work", "Picks — Toolbox — Client work"},
	}
	for _, c := range cases {
		if got := MainTitle(c.app, c.ws); got != c.want {
			t.Errorf("MainTitle(%q, %q) = %q, want %q", c.app, c.ws, got, c.want)
		}
	}
}
