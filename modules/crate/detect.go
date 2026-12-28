package crate

import (
	"bytes"
	"compress/bzip2"
	"compress/gzip"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/klauspost/compress/zstd"
	"github.com/ulikunitz/xz"
)

// Magic bytes (docs/specs/crate.md §2).
var (
	magicRar  = []byte("Rar!\x1a\x07")
	magicZip  = []byte("PK\x03\x04")
	magicZip0 = []byte("PK\x05\x06") // empty zip
	magicZip1 = []byte("PK\x07\x08") // split-zip marker
	magic7z   = []byte{'7', 'z', 0xbc, 0xaf, 0x27, 0x1c}
	magicGz   = []byte{0x1f, 0x8b}
	magicBz2  = []byte("BZh")
	magicXz   = []byte{0xfd, '7', 'z', 'X', 'Z', 0x00}
	magicZst  = []byte{0x28, 0xb5, 0x2f, 0xfd}
)

// compressionOf names the single-stream compression a header starts with.
func compressionOf(head []byte) string {
	switch {
	case bytes.HasPrefix(head, magicGz):
		return "gz"
	case bytes.HasPrefix(head, magicBz2) && len(head) > 3 && head[3] >= '1' && head[3] <= '9':
		return "bz2"
	case bytes.HasPrefix(head, magicXz):
		return "xz"
	case bytes.HasPrefix(head, magicZst):
		return "zst"
	}
	return ""
}

// validTarHeader reports whether b starts with a tar header: "ustar" at 257
// or a correct header checksum.
func validTarHeader(b []byte) bool {
	if len(b) < 512 || b[0] == 0 {
		return false
	}
	if bytes.HasPrefix(b[257:], []byte("ustar")) {
		return true
	}
	field := strings.TrimRight(strings.Trim(string(b[148:156]), " \x00"), " ")
	want, err := strconv.ParseUint(field, 8, 32)
	if err != nil {
		return false
	}
	var sum uint64
	for i, c := range b[:512] {
		if i >= 148 && i < 156 {
			c = ' '
		}
		sum += uint64(c)
	}
	return sum == want
}

// decompress wraps r in the decompressor for kind ("gz", "bz2", "xz", "zst").
// The returned func releases it.
func decompress(kind string, r io.Reader) (io.Reader, func(), error) {
	switch kind {
	case "gz":
		zr, err := gzip.NewReader(r)
		if err != nil {
			return nil, func() {}, err
		}
		return zr, func() { _ = zr.Close() }, nil
	case "bz2":
		return bzip2.NewReader(r), func() {}, nil
	case "xz":
		xr, err := xz.NewReader(r)
		if err != nil {
			return nil, func() {}, err
		}
		return xr, func() {}, nil
	case "zst":
		zr, err := zstd.NewReader(r, zstd.WithDecoderConcurrency(1))
		if err != nil {
			return nil, func() {}, err
		}
		return zr, zr.Close, nil
	}
	return nil, func() {}, fmt.Errorf("unknown compression %q", kind)
}

// sniff finds an archive's format from its first bytes. "" means not an
// archive Crate opens.
func sniff(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	if fi, err := f.Stat(); err != nil || fi.IsDir() {
		return ""
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	head = head[:n]
	switch {
	case bytes.HasPrefix(head, magicRar):
		return "rar"
	case bytes.HasPrefix(head, magicZip), bytes.HasPrefix(head, magicZip0), bytes.HasPrefix(head, magicZip1):
		return "zip"
	case bytes.HasPrefix(head, magic7z):
		return "7z"
	}
	if kind := compressionOf(head); kind != "" {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return kind
		}
		dr, closeFn, err := decompress(kind, f)
		if err != nil {
			return kind
		}
		defer closeFn()
		inner := make([]byte, 512)
		m, _ := io.ReadFull(dr, inner)
		if validTarHeader(inner[:m]) {
			return "tar." + kind
		}
		return kind
	}
	if validTarHeader(head) {
		return "tar"
	}
	return ""
}

var (
	rePartRar = regexp.MustCompile(`(?i)^(.*)\.part(\d+)\.rar$`)
	reOldRar  = regexp.MustCompile(`(?i)^(.*)\.[rs]\d\d$`)
)

// rarFirstVolume maps any part of a RAR set to its first part.
func rarFirstVolume(path string) string {
	dir, name := filepath.Split(path)
	if m := rePartRar.FindStringSubmatch(name); m != nil {
		n, _ := strconv.Atoi(m[2])
		if n != 1 {
			first := dir + m[1] + ".part" + fmt.Sprintf("%0*d", len(m[2]), 1) + ".rar"
			if exists(first) {
				return first
			}
		}
		return path
	}
	if m := reOldRar.FindStringSubmatch(name); m != nil {
		for _, ext := range []string{".rar", ".RAR"} {
			if first := dir + m[1] + ext; exists(first) {
				return first
			}
		}
	}
	return path
}

// splitVolumes finds foo.001, foo.002, … next to path (which ends in .001).
func splitVolumes(path string) []string {
	base := strings.TrimSuffix(path, filepath.Ext(path))
	vols := []string{path}
	for i := 2; i < 10000; i++ {
		p := fmt.Sprintf("%s.%03d", base, i)
		if !exists(p) {
			break
		}
		vols = append(vols, p)
	}
	return vols
}

func (m *Module) isArchive(path string) bool {
	if path == "" {
		return false
	}
	return sniff(path) != ""
}
