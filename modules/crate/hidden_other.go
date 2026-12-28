//go:build !windows

package crate

// isSystemHidden has nothing extra to check outside Windows (dot-files are
// skipped by name).
func isSystemHidden(string) bool { return false }
