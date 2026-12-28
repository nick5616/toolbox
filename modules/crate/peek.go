package crate

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"github.com/oklog/ulid/v2"

	"toolbox/core"
	"toolbox/core/motw"
)

// maxPeek is the biggest file Peek unpacks.
const maxPeek = 2 << 30

// pruned remembers which tmp folders were cleaned already (Module's fields
// are fixed, so the state lives here).
var pruned sync.Map

// pruneOld removes Peek folders older than a day, once per tmp dir.
func pruneOld(base string) {
	if _, done := pruned.LoadOrStore(base, true); done {
		return
	}
	ents, err := os.ReadDir(base)
	if err != nil {
		return
	}
	for _, e := range ents {
		if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) > 24*time.Hour {
			_ = os.RemoveAll(filepath.Join(base, e.Name()))
		}
	}
}

func (m *Module) peek(ctx context.Context, archivePath, entry, passwordRef string) (string, error) {
	if m.cfg.TmpDir == "" {
		return "", core.Errorf(core.CodeInternal, "Crate has no scratch folder")
	}
	pw, err := m.password(passwordRef)
	if err != nil {
		return "", err
	}
	want, unsafe := cleanEntryPath(entry)
	if unsafe || want == "" {
		return "", core.ValidationError("That isn't a file in the archive", nil)
	}
	a, err := openArchive(archivePath, pw)
	if err != nil {
		return "", err
	}
	base := filepath.Join(m.cfg.TmpDir, "crate")
	if err := os.MkdirAll(base, 0o755); err != nil {
		return "", writeErr(err)
	}
	pruneOld(base)
	if a.format == "rar" { // learn whether it is solid before skipping entries
		if err := a.walk(ctx, false, func(*rawEntry, func() (io.Reader, error)) error { return nil }); err != nil {
			return "", err
		}
	}
	var out string
	found := false
	walkErr := a.walk(ctx, true, func(e *rawEntry, body func() (io.Reader, error)) error {
		if e.Path != want {
			return nil
		}
		found = true
		switch {
		case e.Dir:
			return core.ValidationError("That is a folder", nil)
		case e.Skip != "":
			return core.ValidationError("Crate doesn't unpack this one ("+e.Skip+")", nil)
		case e.Program:
			return core.ValidationError("Unpack it first: Crate never opens programs", nil)
		case e.Size > maxPeek || e.declared > maxPeek:
			return core.ValidationError("That file is too big to open from the archive", nil).
				WithHint("Unpack it instead")
		}
		r, err := body()
		if err != nil {
			return err
		}
		dir := filepath.Join(base, ulid.MustNew(ulid.Now(), rand.Reader).String())
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return writeErr(err)
		}
		name := sanitizeSegment(filepath.Base(filepath.FromSlash(e.Path)), runtime.GOOS == "windows")
		p := filepath.Join(dir, name)
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			_ = os.RemoveAll(dir)
			return writeErr(err)
		}
		x := &extractor{ctx: ctx}
		n, err := x.copyBody(f, io.LimitReader(r, maxPeek+1), e.declared, nil)
		if cerr := f.Close(); err == nil && cerr != nil {
			err = writeErr(cerr)
		}
		if err == nil && n > maxPeek {
			err = core.ValidationError("That file is too big to open from the archive", nil)
		}
		if err != nil {
			_ = os.RemoveAll(dir)
			return err
		}
		if !e.mtime.IsZero() && e.mtime.Year() > 1980 && e.mtime.Year() < 2100 {
			_ = os.Chtimes(p, time.Now(), e.mtime)
		}
		if mk, ok := motw.Read(a.volumes[0]); ok {
			_ = motw.Write(p, mk)
		}
		out = p
		return errStopWalk
	})
	if walkErr != nil {
		return "", walkErr
	}
	if !found {
		return "", core.ValidationError("That file isn't in the archive", nil)
	}
	if out == "" {
		return "", fmt.Errorf("peek: %w", errors.New("nothing written"))
	}
	return out, nil
}
