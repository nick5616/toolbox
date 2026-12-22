package cabinet

// Recording what you hear: the window sends the captured sound in pieces, and
// the file on disk is a valid WAV after every one of them.

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"toolbox/core"
)

const (
	maxRecordSeconds = 60 * 60
	maxChunkBytes    = 8 << 20
)

type take struct {
	file   *os.File
	rate   int
	frames int
}

type recorder struct {
	mu    sync.Mutex
	takes map[string]*take
}

func (m *Module) recordStart(rate int) (string, error) {
	if rate < 8000 || rate > 192000 {
		return "", core.Errorf(core.CodeValidation, "That sample rate isn't supported")
	}
	dir := filepath.Join(m.cfg.StateDir, "takes")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't start recording").WithCause(err)
	}
	id := core.NewID()
	f, err := os.Create(filepath.Join(dir, id+".wav"))
	if err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't start recording").WithCause(err)
	}
	if _, err := f.Write(wavHeader(rate, 0)); err != nil {
		_ = f.Close()
		return "", core.Errorf(core.CodeInternal, "Couldn't start recording").WithCause(err)
	}
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	if m.rec.takes == nil {
		m.rec.takes = map[string]*take{}
	}
	m.rec.takes[id] = &take{file: f, rate: rate}
	return id, nil
}

// recordChunk appends base64 of interleaved stereo float32.
func (m *Module) recordChunk(id, b64 string) error {
	if len(b64) > maxChunkBytes {
		return core.Errorf(core.CodeValidation, "That piece of sound is too big")
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(raw)%8 != 0 {
		return core.Errorf(core.CodeValidation, "That piece of sound didn't arrive whole")
	}
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	t := m.rec.takes[id]
	if t == nil {
		return core.Errorf(core.CodeNotFound, "That recording isn't running")
	}
	frames := len(raw) / 8
	if t.frames+frames > maxRecordSeconds*t.rate {
		return core.Errorf(core.CodeValidation, "An hour is as long as one recording gets")
	}
	out := make([]byte, frames*6)
	for i := 0; i < frames*2; i++ {
		put24(out[i*3:], math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4:])))
	}
	if _, err := t.file.Write(out); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the recording; is the disk full?").WithCause(err)
	}
	t.frames += frames
	if _, err := t.file.WriteAt(wavHeader(t.rate, t.frames), 0); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the recording").WithCause(err)
	}
	return nil
}

func (m *Module) takeOff(id string) *take {
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	t := m.rec.takes[id]
	delete(m.rec.takes, id)
	return t
}

func (m *Module) recordCancel(id string) {
	if t := m.takeOff(id); t != nil {
		_ = t.file.Close()
		_ = os.Remove(t.file.Name())
	}
}

// recordStop files the take in <library>/Cabinet/.
func (m *Module) recordStop(ctx context.Context, id, name string) (core.Output, error) {
	t := m.takeOff(id)
	if t == nil {
		return core.Output{}, core.Errorf(core.CodeNotFound, "That recording isn't running")
	}
	src := t.file.Name()
	if err := t.file.Close(); err != nil {
		return core.Output{}, core.Errorf(core.CodeInternal, "Couldn't finish the recording").WithCause(err)
	}
	if t.frames == 0 {
		_ = os.Remove(src)
		return core.Output{}, core.Errorf(core.CodeValidation, "Nothing was recorded")
	}
	lib := ""
	if m.cfg.LibraryDir != nil {
		lib = m.cfg.LibraryDir()
	}
	if lib == "" {
		return core.Output{}, core.Errorf(core.CodeInternal, "No library folder is set")
	}
	dir := filepath.Join(lib, OutputSubdir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return core.Output{}, core.Errorf(core.CodeInternal, "Couldn't create the Cabinet folder").WithCause(err)
	}
	stem := cleanName(name)
	if stem == "" {
		stem = "Take"
	}
	dest := core.UniquePath(dir, stem+" "+time.Now().Format("2006-01-02 15.04"), ".wav")
	if err := moveFile(src, dest); err != nil {
		return core.Output{}, core.Errorf(core.CodeInternal, "Couldn't save the recording").WithCause(err)
	}
	out, err := core.NewOutput(dest, "", ModuleID)
	if err != nil {
		return core.Output{}, err
	}
	if m.cfg.Outputs != nil {
		if out, err = m.cfg.Outputs.UpsertOutput(ctx, out); err != nil {
			return core.Output{}, err
		}
	}
	if m.cfg.Emitter != nil {
		m.cfg.Emitter.Emit(core.EventLibraryAdded, out)
	}
	return out, nil
}

// moveFile renames, or copies when the library is on another disk.
func moveFile(src, dst string) error {
	if os.Rename(src, dst) == nil {
		return nil
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	_ = in.Close()
	return os.Remove(src)
}

// cleanName keeps a file name legal on Windows too.
func cleanName(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		return r
	}, s)
	s = strings.Trim(strings.TrimSpace(s), ".")
	if r := []rune(s); len(r) > 100 {
		s = strings.TrimSpace(string(r[:100]))
	}
	return s
}
