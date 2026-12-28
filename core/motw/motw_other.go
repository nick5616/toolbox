//go:build !windows && !darwin

package motw

func forURL(_, _ string) Mark  { return Mark{} }
func read(string) (Mark, bool) { return Mark{}, false }
func write(string, Mark) error { return nil }
