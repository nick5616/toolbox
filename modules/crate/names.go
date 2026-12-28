package crate

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// programExts are files that run code when opened (docs/specs/crate.md §4).
var programExts = map[string]bool{
	".exe": true, ".msi": true, ".msix": true, ".appx": true, ".bat": true, ".cmd": true, ".com": true,
	".scr": true, ".pif": true, ".ps1": true, ".psm1": true, ".vbs": true, ".vbe": true, ".js": true,
	".jse": true, ".wsf": true, ".wsh": true, ".hta": true, ".cpl": true, ".lnk": true, ".reg": true,
	".dll": true, ".sys": true, ".jar": true, ".app": true, ".command": true, ".pkg": true, ".dmg": true,
	".sh": true, ".run": true, ".bin": true, ".apk": true,
}

// isProgram reports whether an archive path names a program.
func isProgram(p string) bool {
	low := strings.ToLower(p)
	if strings.Contains(low, ".app/") {
		return true
	}
	i := strings.LastIndexByte(low, '.')
	if i < 0 || strings.ContainsRune(low[i:], '/') {
		return false
	}
	return programExts[low[i:]]
}

// cleanEntryPath turns an archive entry name into a clean slash path. unsafe
// is true for absolute paths, drive letters, UNC paths, NUL bytes and
// anything that climbs out with "..". An empty clean with unsafe false is the
// archive's own root ("./").
func cleanEntryPath(name string) (clean string, unsafe bool) {
	n := strings.ReplaceAll(name, "\\", "/")
	if strings.ContainsRune(n, 0) {
		return n, true
	}
	if strings.HasPrefix(n, "/") {
		return strings.TrimLeft(n, "/"), true
	}
	if len(n) >= 2 && n[1] == ':' && n[0]|0x20 >= 'a' && n[0]|0x20 <= 'z' {
		return n, true
	}
	var stack []string
	for _, seg := range strings.Split(n, "/") {
		switch seg {
		case "", ".":
		case "..":
			if len(stack) == 0 {
				return n, true
			}
			stack = stack[:len(stack)-1]
		default:
			stack = append(stack, seg)
		}
	}
	return strings.Join(stack, "/"), false
}

var reservedBases = map[string]bool{"CON": true, "PRN": true, "AUX": true, "NUL": true}

func reservedName(seg string) bool {
	base := seg
	if i := strings.IndexByte(base, '.'); i >= 0 {
		base = base[:i]
	}
	base = strings.ToUpper(strings.TrimRight(base, " "))
	if reservedBases[base] {
		return true
	}
	for _, p := range []string{"COM", "LPT"} {
		if strings.HasPrefix(base, p) {
			switch rest := base[len(p):]; rest {
			case "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³":
				return true
			}
		}
	}
	return false
}

// maxSegment is the longest name Crate writes (bytes).
const maxSegment = 200

// sanitizeSegment makes one path segment valid on the target OS. On Windows
// <>:"|?* and control characters become "_", trailing dots and spaces go,
// reserved names get a leading "_". Everywhere "/" and NUL become "_" and
// overlong names are shortened (keeping the extension).
func sanitizeSegment(seg string, windows bool) string {
	var b strings.Builder
	for _, r := range seg {
		switch {
		case r == 0 || r == '/':
			b.WriteByte('_')
		case windows && (strings.ContainsRune(`<>:"|?*\`, r) || r < 0x20):
			b.WriteByte('_')
		default:
			b.WriteRune(r)
		}
	}
	s := b.String()
	if windows {
		s = strings.TrimRight(s, ". ")
		if s == "" {
			s = "_"
		}
		if reservedName(s) {
			s = "_" + s
		}
	}
	if s == "" || s == "." || s == ".." {
		s = "_"
	}
	if len(s) > maxSegment {
		ext := filepath.Ext(s)
		if len(ext) > 20 {
			ext = ""
		}
		cut := []rune(s[:maxSegment-len(ext)])
		// the last rune may be split by the byte cut; drop it
		cut = cut[:len(cut)-1]
		s = string(cut) + ext
	}
	return s
}

// sanitizePath sanitizes every segment of a clean slash path.
func sanitizePath(p string, windows bool) string {
	segs := strings.Split(p, "/")
	for i, s := range segs {
		segs[i] = sanitizeSegment(s, windows)
	}
	return strings.Join(segs, "/")
}

// archiveSuffixes are stripped (longest first) to name an archive's folder.
var archiveSuffixes = []string{".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst", ".tgz", ".tbz2", ".tbz", ".txz", ".tzst", ".tar", ".zip", ".7z", ".rar", ".gz", ".bz2", ".xz", ".zst"}

// archiveBase is an archive's name without volume suffixes and extensions.
func archiveBase(path string) string {
	name := filepath.Base(path)
	low := strings.ToLower(name)
	cut := func(n int) { name = name[:len(name)-n]; low = low[:len(low)-n] }
	if strings.HasSuffix(low, ".001") { // foo.7z.001, foo.001
		cut(4)
	}
	switch n := len(low); {
	case strings.HasSuffix(low, ".rar"):
		cut(4)
		if i := strings.LastIndex(low, ".part"); i >= 0 && len(low) > i+5 && allDigits(low[i+5:]) {
			cut(len(low) - i)
		}
	case n > 4 && low[n-4] == '.' && (low[n-3] == 'r' || low[n-3] == 's') && allDigits(low[n-2:]):
		cut(4) // .r00 / .s01
	default:
		for _, s := range archiveSuffixes {
			if strings.HasSuffix(low, s) && len(low) > len(s) {
				cut(len(s))
				break
			}
		}
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "archive"
	}
	return name
}

func allDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return s != ""
}

// withNumber is "stem (n).ext" for the extension of name.
func withNumber(name string, n int) string {
	ext := filepath.Ext(name)
	if ext == name { // ".bashrc"
		ext = ""
	}
	return fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), n, ext)
}

// exists is true when anything (even a dangling link) is at p.
func exists(p string) bool {
	_, err := os.Lstat(p)
	return err == nil
}

// plainDir is true when p is a real directory (not a link or junction).
func plainDir(p string) bool {
	fi, err := os.Lstat(p)
	return err == nil && fi.Mode().Type() == os.ModeDir
}
