package unwatermark

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core/proc"
)

// Metadata is copied unchanged (SPEC §0.2): EXIF, XMP, ICC and IPTC, credits
// included. Nothing is added, edited or stripped. The one exception is the
// orientation tag, reset to 1 when the pixels were turned upright.
//
// JPEG to JPEG and PNG to PNG are pure-Go segment/chunk splices, byte for
// byte. WebP and converted formats go through ExifTool when it's installed.

var (
	exifPrefix  = []byte("Exif\x00\x00")
	xmpPrefix   = []byte("http://ns.adobe.com/xap/1.0/\x00")
	xmpExtPre   = []byte("http://ns.adobe.com/xmp/extension/\x00")
	iccPrefix   = []byte("ICC_PROFILE\x00")
	photoshopPr = []byte("Photoshop 3.0\x00")
)

const maxMetaScan = 8 << 20

// jpegMetaSegments returns the complete segments (marker, length and
// payload) of src that carry metadata, in file order.
func jpegMetaSegments(src []byte) [][]byte {
	if len(src) < 4 || src[0] != 0xFF || src[1] != 0xD8 {
		return nil
	}
	var out [][]byte
	i := 2
	for i+4 <= len(src) {
		if src[i] != 0xFF {
			break
		}
		m := src[i+1]
		if m == 0xFF {
			i++
			continue
		}
		if m == 0xDA || m == 0xD9 {
			break
		}
		if m >= 0xD0 && m <= 0xD7 || m == 0x01 {
			i += 2
			continue
		}
		n := int(binary.BigEndian.Uint16(src[i+2 : i+4]))
		if n < 2 || i+2+n > len(src) {
			break
		}
		payload := src[i+4 : i+2+n]
		keep := false
		switch m {
		case 0xE1:
			keep = bytes.HasPrefix(payload, exifPrefix) || bytes.HasPrefix(payload, xmpPrefix) || bytes.HasPrefix(payload, xmpExtPre)
		case 0xE2:
			keep = bytes.HasPrefix(payload, iccPrefix)
		case 0xED:
			keep = bytes.HasPrefix(payload, photoshopPr)
		}
		if keep {
			out = append(out, append([]byte(nil), src[i:i+2+n]...))
		}
		i += 2 + n
	}
	return out
}

// spliceJPEG inserts segments into jpg after SOI (and after a JFIF APP0). If
// orientationReset, the Exif segment's orientation tag is set to 1.
func spliceJPEG(jpg []byte, segs [][]byte, orientationReset bool) []byte {
	if len(segs) == 0 || len(jpg) < 4 || jpg[0] != 0xFF || jpg[1] != 0xD8 {
		return jpg
	}
	at := 2
	if jpg[2] == 0xFF && jpg[3] == 0xE0 && len(jpg) >= 6 {
		if end := 2 + 2 + int(binary.BigEndian.Uint16(jpg[4:6])); end <= len(jpg) {
			at = end
		}
	}
	out := make([]byte, 0, len(jpg)+4096)
	out = append(out, jpg[:at]...)
	for _, s := range segs {
		s = append([]byte(nil), s...)
		if orientationReset && s[1] == 0xE1 && bytes.HasPrefix(s[4:], exifPrefix) {
			patchOrientation(s[4+len(exifPrefix):])
		}
		out = append(out, s...)
	}
	return append(out, jpg[at:]...)
}

// copyJPEGMetadata returns jpg with srcPath's metadata segments inserted.
// Any problem leaves jpg as it was (the picture matters more).
func copyJPEGMetadata(jpg []byte, srcPath string, orientationReset bool) []byte {
	src := readHead(srcPath)
	return spliceJPEG(jpg, jpegMetaSegments(src), orientationReset)
}

func readHead(path string) []byte {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	buf := make([]byte, maxMetaScan)
	n, _ := readFull(f, buf)
	return buf[:n]
}

func readFull(f *os.File, buf []byte) (int, error) {
	total := 0
	for total < len(buf) {
		n, err := f.Read(buf[total:])
		total += n
		if err != nil {
			return total, err
		}
	}
	return total, nil
}

// patchOrientation sets IFD0's orientation tag (0x0112) to 1 in a TIFF block,
// in place. It reports whether anything was patched.
func patchOrientation(tiff []byte) bool {
	if len(tiff) < 8 {
		return false
	}
	var bo binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return false
	}
	off := int(bo.Uint32(tiff[4:8]))
	if off < 8 || off+2 > len(tiff) {
		return false
	}
	n := int(bo.Uint16(tiff[off : off+2]))
	for i := 0; i < n; i++ {
		e := off + 2 + i*12
		if e+12 > len(tiff) {
			return false
		}
		if bo.Uint16(tiff[e:e+2]) == 0x0112 {
			bo.PutUint16(tiff[e+8:e+10], 1)
			return true
		}
	}
	return false
}

func crc32IEEE(b []byte) uint32 { return crc32.ChecksumIEEE(b) }

// pngMetaChunks are the ancillary chunk types carried over.
var pngMetaChunks = map[string]bool{
	"eXIf": true, "iCCP": true, "sRGB": true, "gAMA": true, "cHRM": true,
	"iTXt": true, "tEXt": true, "zTXt": true, "pHYs": true,
}

var pngSig = []byte("\x89PNG\r\n\x1a\n")

// pngChunks splits a PNG into chunks (type, whole bytes).
func pngChunks(b []byte) (types []string, raw [][]byte, ok bool) {
	if !bytes.HasPrefix(b, pngSig) {
		return nil, nil, false
	}
	i := len(pngSig)
	for i+12 <= len(b) {
		n := int(binary.BigEndian.Uint32(b[i : i+4]))
		if n < 0 || i+12+n > len(b) {
			return types, raw, false
		}
		types = append(types, string(b[i+4:i+8]))
		raw = append(raw, b[i:i+12+n])
		i += 12 + n
	}
	return types, raw, true
}

// copyPNGMetadata inserts the source PNG's metadata chunks into png right
// after IHDR (dropping any of the same types png already has).
func copyPNGMetadata(png []byte, srcPath string, orientationReset bool) []byte {
	src := readHead(srcPath)
	st, sr, ok := pngChunks(src)
	if !ok && len(sr) == 0 {
		return png
	}
	var keep [][]byte
	have := map[string]bool{}
	for i, t := range st {
		if pngMetaChunks[t] {
			c := append([]byte(nil), sr[i]...)
			if t == "eXIf" && orientationReset && patchOrientation(c[8:len(c)-4]) {
				crc := crc32IEEE(c[4 : len(c)-4])
				binary.BigEndian.PutUint32(c[len(c)-4:], crc)
			}
			keep = append(keep, c)
			have[t] = true
		}
	}
	if len(keep) == 0 {
		return png
	}
	dt, dr, ok := pngChunks(png)
	if !ok || len(dt) == 0 || dt[0] != "IHDR" {
		return png
	}
	out := make([]byte, 0, len(png)+4096)
	out = append(out, pngSig...)
	out = append(out, dr[0]...)
	for _, c := range keep {
		out = append(out, c...)
	}
	for i := 1; i < len(dt); i++ {
		if have[dt[i]] && pngMetaChunks[dt[i]] {
			continue
		}
		out = append(out, dr[i]...)
	}
	return out
}

// copyWithExifTool copies every tag of src into out with ExifTool (WebP and
// converted formats). It returns an error only for the caller to log.
func copyWithExifTool(ctx context.Context, resolve func(string) (string, error), src, out string, orientationReset bool) error {
	if resolve == nil {
		return nil
	}
	tool, err := resolve("exiftool")
	if err != nil || tool == "" {
		return nil
	}
	args := []string{"-overwrite_original", "-m", "-TagsFromFile", src, "-all:all"}
	if orientationReset {
		args = append(args, "-Orientation#=1")
	}
	args = append(args, filepath.Base(out))
	var last string
	if _, err := proc.Run(ctx, proc.Spec{Path: tool, Args: args, Dir: filepath.Dir(out), OnStderr: func(l string) { last = l }}); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("exiftool: %w (%s)", err, strings.TrimSpace(last))
	}
	return nil
}
