package crate

import (
	"archive/tar"
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"hash"
	"hash/crc32"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/bodgit/sevenzip"
	"github.com/nwaples/rardecode/v2"

	"toolbox/core"
)

// rawEntry is an entry as a reader found it.
type rawEntry struct {
	Entry
	// declared is how many bytes the body must hold (-1 = the archive
	// doesn't say). A body that runs longer is a bomb or damage.
	declared int64
	exec     bool
	mtime    time.Time
	// crc is checked by Crate when hasCRC (7z: the library doesn't).
	crc    uint32
	hasCRC bool
}

// visitFn sees one entry. body opens its bytes (call it at most once); an
// entry whose body isn't opened is skipped over. Return errStopWalk to stop.
type visitFn func(e *rawEntry, body func() (io.Reader, error)) error

var errStopWalk = errors.New("stop")

// archive is an opened-by-name archive; each walk reads it afresh.
type archive struct {
	path    string // as the user gave it
	format  string
	volumes []string
	size    int64
	// streamed: the entries can only be found by decompressing everything
	// (compressed tar and single compressed files).
	streamed bool
	password string
	// solid is learned by walking (RAR): entries can't be skipped unread.
	solid bool
	// filled by walks
	encrypted bool
	comment   string
}

// errors users see (docs/specs/crate.md §4).
func errNeedPassword() *core.AppError {
	return core.ValidationError("This archive needs a password.", map[string]string{"password": "needed"})
}

func errWrongPassword() *core.AppError {
	return core.ValidationError("That password didn't open it.", map[string]string{"password": "wrong"})
}

func errZipPassword() *core.AppError {
	return core.Errorf(core.CodeToolFailed, "Crate can't open password-protected zips yet").
		WithHint("Open it with the program that made it, or ask for the files without a password")
}

var errZipPasswordV = errZipPassword()

func errDamaged(cause error) *core.AppError {
	e := core.Errorf(core.CodeToolFailed, "This file is damaged").WithHint("The archive may be incomplete or corrupted")
	if cause != nil {
		e.Err = cause
	}
	return e
}

var errCRC = errors.New("crate: checksum mismatch")

// mapRead turns a library error into what the user should see. encrypted is
// whether the entry being read is known to be encrypted.
func (a *archive) mapRead(err error, encrypted bool) error {
	if err == nil {
		return nil
	}
	var ae *core.AppError
	if errors.As(err, &ae) {
		return err
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	hasPw := a.password != ""
	pw := func(wrong bool) error {
		if wrong {
			return errWrongPassword()
		}
		return errNeedPassword()
	}
	switch a.format {
	case "rar":
		switch {
		case errors.Is(err, rardecode.ErrBadPassword):
			return errWrongPassword()
		case errors.Is(err, rardecode.ErrArchiveEncrypted), errors.Is(err, rardecode.ErrArchivedFileEncrypted):
			return pw(hasPw)
		case hasPw && (a.encrypted || encrypted) && (errors.Is(err, rardecode.ErrBadFileChecksum) ||
			errors.Is(err, rardecode.ErrBadHeaderCRC) || errors.Is(err, rardecode.ErrCorruptBlockHeader) ||
			errors.Is(err, rardecode.ErrCorruptFileHeader) || errors.Is(err, rardecode.ErrDecoderOutOfData)):
			return errWrongPassword()
		}
	case "7z":
		var re *sevenzip.ReadError
		var rv sevenzip.ReadError
		if (errors.As(err, &re) && re.Encrypted) || (errors.As(err, &rv) && rv.Encrypted) {
			return pw(hasPw)
		}
		if errors.Is(err, errCRC) && hasPw {
			return errWrongPassword()
		}
	case "zip":
		if errors.Is(err, zip.ErrAlgorithm) {
			return errZipPasswordV
		}
	}
	return errDamaged(err)
}

// classify builds a rawEntry; keep is false for the archive's own root.
type entryKind int

const (
	kindFile entryKind = iota
	kindDir
	kindLink
	kindSpecial
)

func newRaw(name string, k entryKind, size, packed int64, mtime time.Time, exec, enc bool) (rawEntry, bool) {
	clean, unsafe := cleanEntryPath(name)
	if clean == "" && !unsafe {
		return rawEntry{}, false
	}
	e := rawEntry{declared: -1, exec: exec, mtime: mtime}
	e.Path = clean
	e.Name = path.Base(clean)
	if clean == "" || e.Name == "." || e.Name == "/" {
		e.Name = clean
	}
	e.Dir = k == kindDir
	e.Size, e.Packed, e.Encrypted = size, packed, enc
	if !mtime.IsZero() && mtime.Year() > 1601 {
		e.Modified = mtime.UnixMilli()
	}
	switch {
	case unsafe:
		e.Skip = "unsafe path"
	case k == kindLink:
		e.Skip = "link"
	case k == kindSpecial:
		e.Skip = "special"
	}
	e.Program = !e.Dir && isProgram(clean)
	if k == kindFile && size >= 0 {
		e.declared = size
	}
	return e, true
}

// openArchive resolves path (any part of a set) and sniffs its format.
func openArchive(p string, password string) (*archive, error) {
	st, err := os.Stat(p)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "That file isn't there any more").WithCause(err)
	}
	if st.IsDir() {
		return nil, core.ValidationError("That is a folder, not an archive", nil)
	}
	format := sniff(p)
	if format == "" {
		return nil, core.ValidationError("Crate can't open this kind of file", nil).
			WithHint("It opens RAR, ZIP, 7z and tar archives")
	}
	a := &archive{path: p, format: format, password: password, volumes: []string{p}, size: st.Size()}
	switch format {
	case "rar":
		first := rarFirstVolume(p)
		a.volumes = []string{first}
	case "zip", "7z":
		if strings.HasSuffix(strings.ToLower(p), ".001") {
			a.volumes = splitVolumes(p)
		}
	}
	if strings.Contains(format, ".") || format == "gz" || format == "bz2" || format == "xz" || format == "zst" {
		a.streamed = true
	}
	a.size = 0
	for _, v := range a.volumes {
		if fi, err := os.Stat(v); err == nil {
			a.size += fi.Size()
		}
	}
	return a, nil
}

// walk visits every entry. With bodies set, a RAR entry the visitor didn't
// open is still decoded when the archive is solid, so later entries decode.
func (a *archive) walk(ctx context.Context, bodies bool, visit visitFn) error {
	var err error
	switch a.format {
	case "rar":
		err = a.walkRar(ctx, bodies, visit)
	case "zip":
		err = a.walkZip(ctx, visit)
	case "7z":
		err = a.walk7z(ctx, visit)
	case "tar":
		err = a.walkTar(ctx, "", visit)
	case "tar.gz", "tar.bz2", "tar.xz", "tar.zst":
		err = a.walkTar(ctx, strings.TrimPrefix(a.format, "tar."), visit)
	default:
		err = a.walkSingle(ctx, visit)
	}
	if errors.Is(err, errStopWalk) {
		return nil
	}
	return err
}

func (a *archive) walkRar(ctx context.Context, bodies bool, visit visitFn) error {
	var opts []rardecode.Option
	if a.password != "" {
		opts = append(opts, rardecode.Password(a.password))
	}
	rc, err := rardecode.OpenReader(a.volumes[0], opts...)
	if err != nil {
		return a.mapRead(err, false)
	}
	defer rc.Close()
	defer func() {
		a.volumes = a.volumes[:1]
		for _, v := range rc.Volumes()[min(1, len(rc.Volumes())):] {
			a.volumes = append(a.volumes, filepath.Join(filepath.Dir(a.volumes[0]), v))
		}
	}()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		h, err := rc.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return a.mapRead(err, false)
		}
		if h.Solid {
			a.solid = true
		}
		if h.Encrypted || h.HeaderEncrypted {
			a.encrypted = true
		}
		k := kindFile
		switch {
		case h.IsDir:
			k = kindDir
		case h.LinkType != rardecode.LinkTypeNone || h.Mode()&fs.ModeSymlink != 0:
			k = kindLink
		case h.Mode().Type() != 0:
			k = kindSpecial
		}
		size := h.UnPackedSize
		if h.UnKnownSize {
			size = -1
		}
		e, keep := newRaw(h.Name, k, size, h.PackedSize, h.ModificationTime,
			h.HostOS == rardecode.HostOSUnix && h.Attributes&0o111 != 0, h.Encrypted)
		if !keep {
			continue
		}
		opened := false
		encrypted := h.Encrypted
		body := func() (io.Reader, error) {
			opened = true
			return &mapReader{a: a, r: rc, enc: encrypted}, nil
		}
		if err := visit(&e, body); err != nil {
			return err
		}
		if !opened && bodies && a.solid && k == kindFile {
			if _, err := io.Copy(io.Discard, &ctxReader{ctx: ctx, r: rc}); err != nil {
				return a.mapRead(err, encrypted)
			}
		}
	}
}

// mapReader turns a body's read errors into what the user should see.
type mapReader struct {
	a   *archive
	r   io.Reader
	enc bool
}

func (m *mapReader) Read(p []byte) (int, error) {
	n, err := m.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		err = m.a.mapRead(err, m.enc)
	}
	return n, err
}

// ctxReader stops reading when ctx is done.
type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c *ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// multiReaderAt joins files end to end.
type multiReaderAt struct {
	files []*os.File
	offs  []int64 // start offset of each file
	size  int64
}

func openMulti(paths []string) (*multiReaderAt, error) {
	m := &multiReaderAt{}
	for _, p := range paths {
		f, err := os.Open(p)
		if err != nil {
			m.Close()
			return nil, err
		}
		fi, err := f.Stat()
		if err != nil {
			f.Close()
			m.Close()
			return nil, err
		}
		m.files = append(m.files, f)
		m.offs = append(m.offs, m.size)
		m.size += fi.Size()
	}
	return m, nil
}

func (m *multiReaderAt) Close() {
	for _, f := range m.files {
		f.Close()
	}
}

func (m *multiReaderAt) ReadAt(p []byte, off int64) (int, error) {
	n := 0
	for len(p) > 0 {
		if off >= m.size {
			return n, io.EOF
		}
		i := len(m.offs) - 1
		for i > 0 && m.offs[i] > off {
			i--
		}
		c, err := m.files[i].ReadAt(p, off-m.offs[i])
		n += c
		p = p[c:]
		off += int64(c)
		if err != nil && !(errors.Is(err, io.EOF) && len(p) > 0) {
			if errors.Is(err, io.EOF) && len(p) == 0 {
				return n, nil
			}
			return n, err
		}
		if c == 0 {
			return n, io.ErrNoProgress
		}
	}
	return n, nil
}

func (a *archive) walkZip(ctx context.Context, visit visitFn) error {
	var zr *zip.Reader
	if len(a.volumes) > 1 || strings.HasSuffix(strings.ToLower(a.path), ".001") {
		m, err := openMulti(a.volumes)
		if err != nil {
			return fmt.Errorf("opening zip volumes: %w", err)
		}
		defer m.Close()
		zr, err = zip.NewReader(m, m.size)
		if err != nil && !errors.Is(err, zip.ErrInsecurePath) {
			return a.mapRead(err, false)
		}
	} else {
		rc, err := zip.OpenReader(a.path)
		if err != nil && !errors.Is(err, zip.ErrInsecurePath) {
			return a.mapRead(err, false)
		}
		defer rc.Close()
		zr = &rc.Reader
	}
	a.comment = zr.Comment
	for _, f := range zr.File {
		if err := ctx.Err(); err != nil {
			return err
		}
		mode := f.Mode()
		k := kindFile
		switch {
		case mode.IsDir() || strings.HasSuffix(f.Name, "/"):
			k = kindDir
		case mode&fs.ModeSymlink != 0:
			k = kindLink
		case mode.Type() != 0:
			k = kindSpecial
		}
		enc := f.Flags&0x1 != 0
		if enc {
			a.encrypted = true
		}
		size := int64(-1)
		if f.UncompressedSize64 <= 1<<62 {
			size = int64(f.UncompressedSize64)
		}
		e, keep := newRaw(f.Name, k, size, int64(f.CompressedSize64), zipTime(f.Modified), mode&0o111 != 0, enc)
		if !keep {
			continue
		}
		body := func() (io.Reader, error) {
			if enc {
				return nil, errZipPasswordV
			}
			r, err := f.Open()
			if err != nil {
				return nil, a.mapRead(err, enc)
			}
			return &mapReader{a: a, r: &closeAtEOF{Reader: r, c: r}, enc: enc}, nil
		}
		if err := visit(&e, body); err != nil {
			return err
		}
	}
	return nil
}

// closeAtEOF closes its source when it ends or fails.
type closeAtEOF struct {
	io.Reader
	c      io.Closer
	closed bool
}

func (c *closeAtEOF) Read(p []byte) (int, error) {
	n, err := c.Reader.Read(p)
	if err != nil && !c.closed {
		c.closed = true
		_ = c.c.Close()
	}
	return n, err
}

// crcReader checks a CRC-32 at EOF.
type crcReader struct {
	r    io.Reader
	h    hash.Hash32
	want uint32
}

func (c *crcReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.h.Write(p[:n])
	if errors.Is(err, io.EOF) && c.h.Sum32() != c.want {
		return n, errCRC
	}
	return n, err
}

func (a *archive) walk7z(ctx context.Context, visit visitFn) error {
	rc, err := sevenzip.OpenReaderWithPassword(a.volumes[0], a.password)
	if err != nil {
		return a.mapRead(err, true)
	}
	defer rc.Close()
	if vols := rc.Volumes(); len(vols) > 0 {
		a.volumes = vols
	}
	for _, f := range rc.File {
		if err := ctx.Err(); err != nil {
			return err
		}
		mode := f.Mode()
		k := kindFile
		switch {
		case mode.IsDir():
			k = kindDir
		case mode&fs.ModeSymlink != 0:
			k = kindLink
		case mode.Type() != 0:
			k = kindSpecial
		}
		size := int64(-1)
		if f.UncompressedSize <= 1<<62 {
			size = int64(f.UncompressedSize)
		}
		e, keep := newRaw(f.Name, k, size, -1, f.Modified, mode&0o111 != 0, false)
		if !keep {
			continue
		}
		if f.CRC32 != 0 && k == kindFile {
			e.crc, e.hasCRC = f.CRC32, true
		}
		f := f
		body := func() (io.Reader, error) {
			r, err := f.Open()
			if err != nil {
				return nil, a.mapRead(err, true)
			}
			var src io.Reader = &closeAtEOF{Reader: r, c: r}
			if e.hasCRC {
				src = &crcReader{r: src, h: crc32.NewIEEE(), want: e.crc}
			}
			return &mapReader{a: a, r: src, enc: true}, nil
		}
		if err := visit(&e, body); err != nil {
			return err
		}
	}
	return nil
}

// tarSource opens the (possibly compressed) tar stream of a.
func (a *archive) stream(kind string) (io.Reader, func(), error) {
	f, err := os.Open(a.path)
	if err != nil {
		return nil, func() {}, fmt.Errorf("opening archive: %w", err)
	}
	if kind == "" {
		return f, func() { f.Close() }, nil
	}
	dr, closeFn, err := decompress(kind, f)
	if err != nil {
		f.Close()
		return nil, func() {}, a.mapRead(err, false)
	}
	return dr, func() { closeFn(); f.Close() }, nil
}

func (a *archive) walkTar(ctx context.Context, kind string, visit visitFn) error {
	src, closeFn, err := a.stream(kind)
	if err != nil {
		return err
	}
	defer closeFn()
	tr := tar.NewReader(src)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil && !errors.Is(err, tar.ErrInsecurePath) {
			return a.mapRead(err, false)
		}
		k := kindFile
		switch h.Typeflag {
		case tar.TypeReg, tar.TypeGNUSparse, tar.TypeCont:
		case tar.TypeDir:
			k = kindDir
		case tar.TypeSymlink, tar.TypeLink:
			k = kindLink
		case tar.TypeXGlobalHeader:
			continue
		default:
			k = kindSpecial
		}
		e, keep := newRaw(h.Name, k, h.Size, -1, h.ModTime, h.Mode&0o111 != 0, false)
		if !keep {
			continue
		}
		body := func() (io.Reader, error) { return &mapReader{a: a, r: tr}, nil }
		if err := visit(&e, body); err != nil {
			return err
		}
	}
}

// walkSingle is a lone compressed file: one entry named like the archive.
func (a *archive) walkSingle(ctx context.Context, visit visitFn) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	name := strings.TrimSuffix(filepath.Base(a.path), filepath.Ext(a.path))
	if name == "" {
		name = "file"
	}
	size := int64(-1)
	var mtime time.Time
	if fi, err := os.Stat(a.path); err == nil {
		mtime = fi.ModTime()
		if a.format == "gz" && fi.Size() > 4 && fi.Size() < 1<<30 {
			if f, err := os.Open(a.path); err == nil {
				var tail [4]byte
				if _, err := f.ReadAt(tail[:], fi.Size()-4); err == nil {
					size = int64(uint32(tail[0]) | uint32(tail[1])<<8 | uint32(tail[2])<<16 | uint32(tail[3])<<24)
				}
				f.Close()
			}
		}
	}
	e, keep := newRaw(name, kindFile, size, a.size, mtime, false, false)
	if !keep {
		return nil
	}
	e.declared = -1 // gzip's size field wraps at 4 GiB; only for display
	body := func() (io.Reader, error) {
		src, closeFn, err := a.stream(a.format)
		if err != nil {
			return nil, err
		}
		return &mapReader{a: a, r: &closeAtEOF{Reader: src, c: closerFunc(closeFn)}}, nil
	}
	return visit(&e, body)
}

type closerFunc func()

func (f closerFunc) Close() error { f(); return nil }

// zipTime: a zip with only the MS-DOS date holds local wall-clock time, which
// archive/zip returns as if it were UTC (its Location is exactly time.UTC).
// An extended timestamp comes back in a fixed zone and is kept as it is.
func zipTime(t time.Time) time.Time {
	if t.IsZero() || t.Location() != time.UTC {
		return t
	}
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.Local)
}
