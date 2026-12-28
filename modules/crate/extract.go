package crate

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/disk"
	"toolbox/core/motw"
)

func fileSize(p string) int64 {
	if fi, err := os.Stat(p); err == nil {
		return fi.Size()
	}
	return 0
}

const (
	copyBuf        = 128 << 10
	progressEvery  = 1 << 20
	freeCheckEvery = 64 << 20
	freeMargin     = 32 << 20
	maxListed      = 100 // Skipped/Renamed lines kept in a result (64 KB cap)
)

func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for v := n / unit; v >= unit; v /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}

// extractor unpacks one archive into root.
type extractor struct {
	ctx     context.Context
	job     *core.JobContext
	a       *archive
	root    string
	windows bool
	sel     []string
	dirs    map[string]string // archive dir path → real dir
	res     ExtractResult
	renamed map[string]bool
	mark    motw.Mark
	hasMark bool

	totalBytes, doneBytes int64
	totalFiles            int
	sinceProgress         int64
	sinceFree             int64
	buf                   []byte
}

func normSelection(entries []string) []string {
	var out []string
	for _, e := range entries {
		c, unsafe := cleanEntryPath(e)
		if unsafe || c == "" {
			continue
		}
		out = append(out, c)
	}
	return out
}

func (x *extractor) selected(p string) bool {
	if len(x.sel) == 0 {
		return true
	}
	for _, s := range x.sel {
		if p == s || strings.HasPrefix(p, s+"/") {
			return true
		}
	}
	return false
}

func (x *extractor) note(list *[]string, line string) {
	if len(*list) == maxListed {
		*list = append(*list, "…and more")
		return
	}
	if len(*list) > maxListed {
		return
	}
	if len(line) > 240 {
		line = line[:240] + "…"
	}
	*list = append(*list, line)
}

func (x *extractor) noteRename(from, to string) {
	if from == to || x.renamed[from+"\x00"+to] {
		return
	}
	x.renamed[from+"\x00"+to] = true
	x.note(&x.res.Renamed, from+" → "+to)
}

// within is true when p is root or below it.
func within(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// ensureDir makes (or finds) the real directory for a clean archive dir
// path, never reusing a link and never overwriting a file.
func (x *extractor) ensureDir(clean string) (string, error) {
	if clean == "" {
		return x.root, nil
	}
	if d, ok := x.dirs[clean]; ok {
		return d, nil
	}
	parentClean, seg := "", clean
	if i := strings.LastIndexByte(clean, '/'); i >= 0 {
		parentClean, seg = clean[:i], clean[i+1:]
	}
	parent, err := x.ensureDir(parentClean)
	if err != nil {
		return "", err
	}
	want := sanitizeSegment(seg, x.windows)
	name := want
	for n := 2; ; n++ {
		p := filepath.Join(parent, name)
		if plainDir(p) {
			x.dirs[clean] = p
			break
		}
		if !exists(p) {
			if err := os.Mkdir(p, 0o755); err != nil && !plainDir(p) {
				return "", writeErr(err)
			}
			if !plainDir(p) {
				return "", errDamaged(errors.New("not a folder"))
			}
			x.dirs[clean] = p
			break
		}
		if n > 10000 {
			return "", errDamaged(errors.New("too many name clashes"))
		}
		name = withNumber(want, n)
	}
	if !within(x.root, x.dirs[clean]) {
		delete(x.dirs, clean)
		return "", errDamaged(errors.New("path leaves the destination"))
	}
	if name != seg {
		x.noteRename(clean, strings.TrimSuffix(clean, seg)+name)
	}
	return x.dirs[clean], nil
}

func writeErr(err error) error {
	return core.Errorf(core.CodeToolFailed, "Couldn't write the files").WithHint(err.Error()).WithCause(err)
}

// create opens a new file for entry e in dir, never over an existing one.
func (x *extractor) create(dir, base string, exec bool) (*os.File, string, error) {
	want := sanitizeSegment(base, x.windows)
	perm := fs.FileMode(0o666)
	if runtime.GOOS != "windows" {
		perm = 0o644
		if exec {
			perm = 0o755
		}
	}
	name := want
	for n := 2; n < 10000; n++ {
		p := filepath.Join(dir, name)
		if !within(x.root, p) {
			return nil, "", errDamaged(errors.New("path leaves the destination"))
		}
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm)
		if err == nil {
			return f, p, nil
		}
		if !errors.Is(err, fs.ErrExist) && !exists(p) {
			return nil, "", writeErr(err)
		}
		name = withNumber(want, n)
	}
	return nil, "", writeErr(errors.New("too many files with the same name"))
}

// copyBody writes r to w, enforcing declared (-1 = unknown), checking ctx
// at every buffer and the free space now and then.
func (x *extractor) copyBody(w io.Writer, r io.Reader, declared int64, progress func(n int)) (int64, error) {
	if x.buf == nil {
		x.buf = make([]byte, copyBuf)
	}
	var written int64
	for {
		if err := x.ctx.Err(); err != nil {
			return written, err
		}
		n, err := r.Read(x.buf)
		if n > 0 {
			written += int64(n)
			if declared >= 0 && written > declared {
				return written, errDamaged(errors.New("entry is larger than its header says"))
			}
			if _, werr := w.Write(x.buf[:n]); werr != nil {
				return written, writeErr(werr)
			}
			if progress != nil {
				progress(n)
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return written, err
		}
	}
	if declared >= 0 && written != declared {
		return written, errDamaged(errors.New("entry is shorter than its header says"))
	}
	return written, nil
}

func (x *extractor) report(force bool) {
	if !force && x.sinceProgress < progressEvery {
		return
	}
	x.sinceProgress = 0
	pct := core.IndeterminateProgress
	if x.totalBytes > 0 {
		pct = float64(x.doneBytes) / float64(x.totalBytes)
		if pct > 1 {
			pct = 1
		}
	}
	msg := fmt.Sprintf("Unpacking %d files · %s", x.res.Files, humanBytes(x.doneBytes))
	if x.totalFiles > 0 {
		msg = fmt.Sprintf("Unpacking %s of %s files", commas(x.res.Files), commas(x.totalFiles))
	}
	x.job.Progress(pct, msg)
}

func commas(n int) string {
	s := fmt.Sprint(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

// visit handles one entry while extracting.
func (x *extractor) visit(e *rawEntry, body func() (io.Reader, error)) error {
	if !x.selected(e.Path) {
		return nil
	}
	if e.Skip != "" {
		x.note(&x.res.Skipped, e.Path+": "+e.Skip)
		return nil
	}
	if e.Dir {
		_, err := x.ensureDir(e.Path)
		return err
	}
	parentClean, base := "", e.Path
	if i := strings.LastIndexByte(e.Path, '/'); i >= 0 {
		parentClean, base = e.Path[:i], e.Path[i+1:]
	}
	r, err := body()
	if err != nil {
		return err
	}
	dir, err := x.ensureDir(parentClean)
	if err != nil {
		return err
	}
	f, final, err := x.create(dir, base, e.exec)
	if err != nil {
		return err
	}
	if realName := filepath.Base(final); realName != base {
		x.noteRename(e.Path, strings.TrimSuffix(e.Path, base)+realName)
	}
	n, err := x.copyBody(f, r, e.declared, func(n int) {
		x.doneBytes += int64(n)
		x.sinceProgress += int64(n)
		x.sinceFree += int64(n)
		x.report(false)
	})
	if cerr := f.Close(); err == nil && cerr != nil {
		err = writeErr(cerr)
	}
	if err == nil && x.sinceFree >= freeCheckEvery {
		x.sinceFree = 0
		if free, _, ferr := disk.Free(x.root); ferr == nil && free < freeMargin {
			err = core.Errorf(core.CodeToolFailed, "The disk is full").WithHint("Free some space and try again")
		}
	}
	if err != nil {
		_ = os.Remove(final) // Crate's own half-written file
		return err
	}
	if !e.mtime.IsZero() && e.mtime.Year() > 1980 && e.mtime.Year() < 2100 {
		if err := os.Chtimes(final, time.Now(), e.mtime); err != nil {
			x.job.Logf("couldn't set the time of %s: %v", filepath.Base(final), err)
		}
	}
	if x.hasMark {
		if err := motw.Write(final, x.mark); err != nil {
			x.job.Logf("couldn't mark %s as from the internet: %v", filepath.Base(final), err)
		}
	}
	x.res.Files++
	x.res.Bytes += n
	if _, err := x.job.OutputFrom(final, x.a.path); err != nil {
		return fmt.Errorf("registering %s: %w", filepath.Base(final), err)
	}
	x.report(true)
	return nil
}

// destination is where archive's files go for these options.
func destination(job *core.JobContext, archive string, o Options) (string, error) {
	var dest string
	switch o.Dest {
	case DestBeside:
		dest = filepath.Dir(archive)
	case DestFolder:
		dest = o.Folder
	default:
		dest = job.OutputDir
	}
	if dest == "" {
		return "", core.ValidationError("Choose where to unpack", map[string]string{"folder": "Choose a folder"})
	}
	if fi, err := os.Stat(dest); err != nil || !fi.IsDir() {
		return "", core.ValidationError("That folder isn't there", map[string]string{"folder": "Choose an existing folder"})
	}
	return dest, nil
}

// extractOne unpacks one archive; it returns the result even on error.
func (m *Module) extractOne(ctx context.Context, job *core.JobContext, archivePath string, o Options, pw string) (ExtractResult, error) {
	res := ExtractResult{Archive: archivePath, Skipped: []string{}, Renamed: []string{}}
	a, err := openArchive(archivePath, pw)
	if err != nil {
		return res, err
	}
	dest, err := destination(job, archivePath, o)
	if err != nil {
		return res, err
	}
	x := &extractor{
		ctx: ctx, job: job, a: a, windows: runtime.GOOS == "windows",
		sel: normSelection(o.Entries), dirs: map[string]string{}, renamed: map[string]bool{}, res: res,
	}
	x.res.Archive = archivePath
	if mk, ok := motw.Read(a.volumes[0]); ok {
		x.mark, x.hasMark = mk, true
	} else if mk, ok := motw.Read(archivePath); ok {
		x.mark, x.hasMark = mk, true
	}
	job.Progress(core.IndeterminateProgress, "Reading "+filepath.Base(archivePath))

	// Pass 1: what is going to be unpacked (not for streams, which would
	// have to be decompressed twice).
	matched := false
	if !a.streamed {
		var sizesKnown = true
		err := a.walk(ctx, false, func(e *rawEntry, _ func() (io.Reader, error)) error {
			if !x.selected(e.Path) {
				return nil
			}
			matched = true
			if e.Skip == "" && !e.Dir {
				x.totalFiles++
				if e.declared >= 0 {
					x.totalBytes += e.declared
				} else {
					sizesKnown = false
				}
			}
			return nil
		})
		if err != nil {
			return x.res, err
		}
		if !sizesKnown {
			x.totalBytes = 0
		}
		if len(x.sel) > 0 && !matched {
			return x.res, core.ValidationError("Nothing in the archive matches what you picked", nil)
		}
		if x.totalBytes > 0 {
			free, _, ferr := disk.Free(dest)
			if ferr == nil && uint64(x.totalBytes) > free {
				return x.res, core.Errorf(core.CodeToolFailed, "Not enough room to unpack").
					WithHint(fmt.Sprintf("It needs %s and the disk has %s free", humanBytes(x.totalBytes), humanBytes(int64(free))))
			}
		}
	}

	x.root = dest
	if o.OwnFolder {
		root, err := makeOwnFolder(dest, archiveBase(archivePath), x.windows)
		if err != nil {
			return x.res, err
		}
		x.root = root
	}
	x.res.Folder = x.root
	err = a.walk(ctx, true, x.visit)
	return x.res, err
}

// makeOwnFolder creates dest/<name> with a unique name ("Name (2)").
func makeOwnFolder(dest, name string, windows bool) (string, error) {
	want := sanitizeSegment(name, windows)
	n := want
	for i := 2; i < 10000; i++ {
		p := filepath.Join(dest, n)
		err := os.Mkdir(p, 0o755)
		if err == nil {
			return p, nil
		}
		if !errors.Is(err, fs.ErrExist) && !exists(p) {
			return "", writeErr(err)
		}
		n = fmt.Sprintf("%s (%d)", want, i)
	}
	return "", writeErr(errors.New("too many folders with the same name"))
}

// extract runs ActionExtract for every input.
func (m *Module) extract(ctx context.Context, job *core.JobContext, o Options) error {
	pw, err := m.password(o.PasswordRef)
	if err != nil {
		return err
	}
	var total ExtractResult
	total.Skipped, total.Renamed = []string{}, []string{}
	for i, in := range job.Inputs {
		sub := job
		if len(job.Inputs) > 1 {
			sub = job.Scoped(float64(i)/float64(len(job.Inputs)), float64(i+1)/float64(len(job.Inputs)))
		}
		res, err := m.extractOne(ctx, sub, in, o, pw)
		if len(job.Inputs) == 1 {
			total = res
		} else {
			total.Archive = ""
			total.Folder = res.Folder
			total.Files += res.Files
			total.Bytes += res.Bytes
			total.Skipped = append(total.Skipped, res.Skipped...)
			total.Renamed = append(total.Renamed, res.Renamed...)
		}
		if err != nil {
			_ = job.SetResult(total)
			return err
		}
	}
	if len(job.Inputs) > 1 {
		if o.OwnFolder {
			total.Folder = filepath.Dir(total.Folder)
		}
		total.Skipped, total.Renamed = capList(total.Skipped), capList(total.Renamed)
	}
	job.Progress(1, fmt.Sprintf("Unpacked %s files", commas(total.Files)))
	return job.SetResult(total)
}

func capList(l []string) []string {
	if len(l) > maxListed+1 {
		l = append(l[:maxListed:maxListed], "…and more")
	}
	return l
}
