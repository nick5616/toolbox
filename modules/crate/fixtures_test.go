package crate

// Synthetic archives for the tests: everything is built here from scratch
// (no third-party archive files).

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/binary"
	"hash/crc32"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/klauspost/compress/zstd"
	"github.com/ulikunitz/xz"
)

// fe is a file-like entry for the builders.
type fe struct {
	name string
	data string
	dir  bool
	link string // symlink target (zip/tar/rar/7z)
	hard string // tar hard link target
	exec bool
	mod  time.Time
}

func write(t testing.TB, p string, b []byte) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, b, 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

// ---- zip

func zipBytes(t testing.TB, entries []fe, stored bool) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if stored {
			h.Method = zip.Store
		}
		if !e.mod.IsZero() {
			h.Modified = e.mod
		}
		switch {
		case e.dir:
			h.Name = e.name + "/"
			h.Method = zip.Store
		case e.link != "":
			h.SetMode(fs.ModeSymlink | 0o777)
			h.Method = zip.Store
		case e.exec:
			h.SetMode(0o755)
		}
		fw, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if e.link != "" {
			fw.Write([]byte(e.link))
		} else {
			fw.Write([]byte(e.data))
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// ---- tar

func tarBytes(t testing.TB, entries []fe) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := tar.NewWriter(&buf)
	for _, e := range entries {
		h := &tar.Header{Name: e.name, Mode: 0o644, ModTime: e.mod}
		if e.exec {
			h.Mode = 0o755
		}
		switch {
		case e.dir:
			h.Typeflag, h.Mode = tar.TypeDir, 0o755
		case e.link != "":
			h.Typeflag, h.Linkname = tar.TypeSymlink, e.link
		case e.hard != "":
			h.Typeflag, h.Linkname = tar.TypeLink, e.hard
		default:
			h.Typeflag, h.Size = tar.TypeReg, int64(len(e.data))
		}
		if err := w.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if h.Size > 0 {
			w.Write([]byte(e.data))
		}
	}
	w.Close()
	return buf.Bytes()
}

func gzBytes(b []byte) []byte {
	var buf bytes.Buffer
	w := gzip.NewWriter(&buf)
	w.Write(b)
	w.Close()
	return buf.Bytes()
}

func xzBytes(t testing.TB, b []byte) []byte {
	var buf bytes.Buffer
	w, err := xz.NewWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	w.Write(b)
	w.Close()
	return buf.Bytes()
}

func zstBytes(t testing.TB, b []byte) []byte {
	var buf bytes.Buffer
	w, err := zstd.NewWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	w.Write(b)
	w.Close()
	return buf.Bytes()
}

// ---- RAR 5 (store only)

func vint(v uint64) []byte {
	var out []byte
	for v >= 0x80 {
		out = append(out, byte(v)|0x80)
		v >>= 7
	}
	return append(out, byte(v))
}

func rarBlock(typ, flags uint64, extra, specific []byte, dataSize uint64) []byte {
	var body []byte
	body = append(body, vint(typ)...)
	if len(extra) > 0 {
		flags |= 1
	}
	if dataSize > 0 {
		flags |= 2
	}
	body = append(body, vint(flags)...)
	if len(extra) > 0 {
		body = append(body, vint(uint64(len(extra)))...)
	}
	if dataSize > 0 {
		body = append(body, vint(dataSize)...)
	}
	body = append(body, specific...)
	body = append(body, extra...)
	hs := vint(uint64(len(body)))
	crc := crc32.NewIEEE()
	crc.Write(hs)
	crc.Write(body)
	out := binary.LittleEndian.AppendUint32(nil, crc.Sum32())
	out = append(out, hs...)
	return append(out, body...)
}

var rar5Sig = []byte{'R', 'a', 'r', '!', 0x1a, 0x07, 0x01, 0x00}

// rarFile is one file block of a volume.
type rarPart struct {
	fe
	piece      []byte // the bytes stored in this volume
	whole      []byte // the whole file (for the CRC)
	notFirst   bool
	notLast    bool
	corruptCRC bool
}

func rarFileBlock(p rarPart) []byte {
	var spec []byte
	ff := uint64(0x02 | 0x04) // mtime + crc
	if p.dir {
		ff |= 1
	}
	spec = append(spec, vint(ff)...)
	spec = append(spec, vint(uint64(len(p.whole)))...)
	attr := uint64(0x20)
	host := uint64(0)
	if p.link != "" {
		host, attr = 1, 0o120777
	} else if p.exec {
		host, attr = 1, 0o100755
	}
	spec = append(spec, vint(attr)...)
	mt := uint32(1700000000)
	if !p.mod.IsZero() {
		mt = uint32(p.mod.Unix())
	}
	spec = binary.LittleEndian.AppendUint32(spec, mt)
	crc := crc32.ChecksumIEEE(p.whole)
	if p.corruptCRC {
		crc ^= 0xdeadbeef
	}
	spec = binary.LittleEndian.AppendUint32(spec, crc)
	spec = append(spec, vint(0)...)    // compression: store, version 0
	spec = append(spec, vint(host)...) // host OS
	spec = append(spec, vint(uint64(len(p.name)))...)
	spec = append(spec, p.name...)
	var extra []byte
	if p.link != "" { // redirection record: unix symlink
		rec := append(vint(5), vint(1)...) // type 5, redirection type 1
		rec = append(rec, vint(0)...)
		rec = append(rec, vint(uint64(len(p.link)))...)
		rec = append(rec, p.link...)
		extra = append(vint(uint64(len(rec))), rec...)
	}
	var flags uint64
	if p.notFirst {
		flags |= 0x08
	}
	if p.notLast {
		flags |= 0x10
	}
	out := rarBlock(2, flags, extra, spec, uint64(len(p.piece)))
	return append(out, p.piece...)
}

// rarVolume builds one RAR5 volume. vol is 0 for a single archive.
func rarVolume(parts []rarPart, multi bool, vol int, last bool) []byte {
	out := append([]byte{}, rar5Sig...)
	var af uint64
	var spec []byte
	if multi {
		af |= 1
		if vol > 0 {
			af |= 2
		}
	}
	spec = append(spec, vint(af)...)
	if multi && vol > 0 {
		spec = append(spec, vint(uint64(vol))...)
	}
	out = append(out, rarBlock(1, 0, nil, spec, 0)...)
	for _, p := range parts {
		out = append(out, rarFileBlock(p)...)
	}
	var endFlags uint64
	if multi && !last {
		endFlags = 1
	}
	return append(out, rarBlock(5, 0, nil, vint(endFlags), 0)...)
}

func rarSingle(entries []fe) []byte {
	var parts []rarPart
	for _, e := range entries {
		data := []byte(e.data)
		if e.link != "" {
			data = nil
		}
		parts = append(parts, rarPart{fe: e, piece: data, whole: data})
	}
	return rarVolume(parts, false, 0, true)
}

// ---- 7z (copy method, optionally AES)

func num7z(v uint64) []byte {
	for n := 0; n < 8; n++ {
		if v < 1<<(7*(n+1)) {
			out := []byte{byte(0xFF<<(8-n)) | byte(v>>(8*n))}
			for i := 0; i < n; i++ {
				out = append(out, byte(v>>(8*i)))
			}
			return out
		}
	}
	return append([]byte{0xFF}, binary.LittleEndian.AppendUint64(nil, v)...)
}

func bits7z(flags []bool) []byte {
	out := make([]byte, (len(flags)+7)/8)
	for i, f := range flags {
		if f {
			out[i/8] |= 0x80 >> (i % 8)
		}
	}
	return out
}

func sevenKey(password string, cycles int) []byte {
	var pw []byte
	for _, u := range utf16.Encode([]rune(password)) {
		pw = binary.LittleEndian.AppendUint16(pw, u)
	}
	h := sha256.New()
	for i := uint64(0); i < 1<<cycles; i++ {
		h.Write(pw)
		h.Write(binary.LittleEndian.AppendUint64(nil, i))
	}
	return h.Sum(nil)
}

// sevenZip builds a 7z with one solid folder using the copy method; with a
// password the folder is AES-256 encrypted (7-Zip's scheme).
func sevenZip(t testing.TB, entries []fe, password string) []byte {
	t.Helper()
	var stream []byte
	var sizes []uint64
	var crcs []uint32
	var empty, emptyFile []bool
	var attrs []uint32
	for _, e := range entries {
		data := []byte(e.data)
		if e.link != "" {
			data = []byte(e.link)
		}
		isEmpty := e.dir || len(data) == 0
		empty = append(empty, isEmpty)
		emptyFile = append(emptyFile, isEmpty && !e.dir)
		attr := uint32(0x20)
		switch {
		case e.dir:
			attr = 0x10
		case e.link != "":
			attr = 0x8000 | uint32(0o120777)<<16
		case e.exec:
			attr = 0x8000 | uint32(0o100755)<<16
		}
		attrs = append(attrs, attr)
		if !isEmpty {
			stream = append(stream, data...)
			sizes = append(sizes, uint64(len(data)))
			crcs = append(crcs, crc32.ChecksumIEEE(data))
		}
	}
	packed := stream
	var coder []byte
	if password != "" {
		const cycles = 6
		iv := bytes.Repeat([]byte{7}, 16)
		pad := (16 - len(stream)%16) % 16
		padded := append(append([]byte{}, stream...), make([]byte, pad)...)
		blk, _ := aes.NewCipher(sevenKey(password, cycles))
		packed = make([]byte, len(padded))
		cipher.NewCBCEncrypter(blk, iv).CryptBlocks(packed, padded)
		props := append([]byte{0x40 | cycles, 0x0f}, iv...)
		coder = append([]byte{0x24, 0x06, 0xf1, 0x07, 0x01, byte(len(props))}, props...)
	} else {
		coder = []byte{0x01, 0x00}
	}
	var h []byte
	h = append(h, 0x01) // Header
	if len(sizes) > 0 {
		h = append(h, 0x04)                          // MainStreamsInfo
		h = append(h, 0x06, 0x00, 0x01, 0x09)        // PackInfo: pos 0, 1 stream, sizes
		h = append(h, num7z(uint64(len(packed)))...) //
		h = append(h, 0x00)                          // end PackInfo
		h = append(h, 0x07, 0x0b, 0x01, 0x00, 0x01)  // UnpackInfo, Folder, 1 folder, not external, 1 coder
		h = append(h, coder...)                      //
		h = append(h, 0x0c)
		h = append(h, num7z(uint64(len(stream)))...)
		h = append(h, 0x00) // end UnpackInfo
		h = append(h, 0x08, 0x0d)
		h = append(h, num7z(uint64(len(sizes)))...)
		if len(sizes) > 1 {
			h = append(h, 0x09)
			for _, s := range sizes[:len(sizes)-1] {
				h = append(h, num7z(s)...)
			}
		}
		h = append(h, 0x0a, 0x01)
		for _, c := range crcs {
			h = binary.LittleEndian.AppendUint32(h, c)
		}
		h = append(h, 0x00, 0x00) // end SubStreamsInfo, end StreamsInfo
	}
	h = append(h, 0x05)
	h = append(h, num7z(uint64(len(entries)))...)
	anyEmpty := false
	for _, e := range empty {
		anyEmpty = anyEmpty || e
	}
	if anyEmpty {
		b := bits7z(empty)
		h = append(h, 0x0e)
		h = append(h, num7z(uint64(len(b)))...)
		h = append(h, b...)
		var ef []bool
		for i, e := range empty {
			if e {
				ef = append(ef, emptyFile[i])
			}
		}
		b = bits7z(ef)
		h = append(h, 0x0f)
		h = append(h, num7z(uint64(len(b)))...)
		h = append(h, b...)
	}
	var names []byte
	names = append(names, 0) // not external
	for _, e := range entries {
		for _, u := range utf16.Encode([]rune(e.name)) {
			names = binary.LittleEndian.AppendUint16(names, u)
		}
		names = append(names, 0, 0)
	}
	h = append(h, 0x11)
	h = append(h, num7z(uint64(len(names)))...)
	h = append(h, names...)
	at := []byte{0x01, 0x00} // all defined, not external
	for _, a := range attrs {
		at = binary.LittleEndian.AppendUint32(at, a)
	}
	h = append(h, 0x15)
	h = append(h, num7z(uint64(len(at)))...)
	h = append(h, at...)
	h = append(h, 0x00, 0x00) // end FilesInfo, end Header

	start := binary.LittleEndian.AppendUint64(nil, uint64(len(packed)))
	start = binary.LittleEndian.AppendUint64(start, uint64(len(h)))
	start = binary.LittleEndian.AppendUint32(start, crc32.ChecksumIEEE(h))
	out := []byte{'7', 'z', 0xbc, 0xaf, 0x27, 0x1c, 0, 4}
	out = binary.LittleEndian.AppendUint32(out, crc32.ChecksumIEEE(start))
	out = append(out, start...)
	out = append(out, packed...)
	return append(out, h...)
}
