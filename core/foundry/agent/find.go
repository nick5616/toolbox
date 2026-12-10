package agent

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

// Find locates the claude executable: the configured path when it exists, else
// a PATH lookup (claude, claude.exe, claude.cmd; lookPath is exec.LookPath in
// production), else the CLI's usual install folders. It returns an absolute
// path or ErrNotFound.
func Find(configured string, lookPath func(string) (string, error)) (string, error) {
	if configured != "" {
		if isFile(configured) {
			return absPath(configured), nil
		}
		return "", fmt.Errorf("%w: %s does not exist", ErrNotFound, configured)
	}
	if lookPath != nil {
		for _, name := range []string{"claude", "claude.exe", "claude.cmd"} {
			if p, err := lookPath(name); err == nil && p != "" && isFile(p) {
				return absPath(p), nil
			}
		}
	}
	for _, p := range fallbackPaths() {
		if isFile(p) {
			return absPath(p), nil
		}
	}
	return "", ErrNotFound
}

// fallbackPaths are the places the installers put the CLI when PATH misses
// it (a GUI app often has a shorter PATH than a terminal).
func fallbackPaths() []string {
	var out []string
	if runtime.GOOS == "windows" {
		if up := os.Getenv("USERPROFILE"); up != "" {
			out = append(out, filepath.Join(up, ".local", "bin", "claude.exe"))
		}
		if ad := os.Getenv("APPDATA"); ad != "" {
			out = append(out, filepath.Join(ad, "npm", "claude.cmd"))
		}
		return out
	}
	if h := os.Getenv("HOME"); h != "" {
		out = append(out, filepath.Join(h, ".local", "bin", "claude"), filepath.Join(h, ".claude", "local", "claude"))
	}
	return append(out, "/opt/homebrew/bin/claude", "/usr/local/bin/claude")
}

func isFile(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

func absPath(p string) string {
	if a, err := filepath.Abs(p); err == nil {
		return a
	}
	return p
}
