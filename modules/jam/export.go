package jam

// What leaves Jam, into <library>/Jams/<session>/: the untouched recording,
// versions and stems the window rendered (with the same mixer as live), the
// map as .json and .txt, moves as MIDI and the drawing.

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"toolbox/core"
	"toolbox/core/proc"
)

// File is one thing written to the Library.
type File struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	OutputID string `json:"outputId"`
}

const maxUpload = 3 << 30

type upload struct {
	file *os.File
	seq  int
	size int64
}

type uploads struct {
	mu   sync.Mutex
	open map[string]*upload
}

// cleanName keeps a file name legal on Windows too.
func cleanName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`<>:"/\|?*`, r) {
			return ' '
		}
		return r
	}, s)
	s = strings.Trim(strings.Join(strings.Fields(s), " "), " .")
	if r := []rune(s); len(r) > 80 {
		s = strings.TrimSpace(string(r[:80]))
	}
	return s
}

func (m *Module) exportDir(name string) (string, error) {
	lib := ""
	if m.cfg.LibraryDir != nil {
		lib = m.cfg.LibraryDir()
	}
	if lib == "" {
		return "", core.Errorf(core.CodeInternal, "No library folder is set")
	}
	if name = cleanName(name); name == "" {
		name = "Jam"
	}
	dir := filepath.Join(lib, OutputSubdir, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", internal(err, "Couldn't create the Jams folder")
	}
	return dir, nil
}

// register files a written file in the Library.
func (m *Module) register(ctx context.Context, path string) (File, error) {
	out := File{Path: path, Name: filepath.Base(path)}
	o, err := core.NewOutput(path, "", ModuleID)
	if err != nil {
		return out, err
	}
	if m.cfg.Outputs != nil {
		if o, err = m.cfg.Outputs.UpsertOutput(ctx, o); err != nil {
			return out, err
		}
	}
	if m.cfg.Emitter != nil {
		m.cfg.Emitter.Emit(core.EventLibraryAdded, o)
	}
	out.OutputID = o.ID
	return out, nil
}

func copyFile(src, dst string) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			_ = os.Remove(dst)
		}
	}()
	_, err = io.Copy(out, in)
	return err
}

func moveFile(src, dst string) error {
	if os.Rename(src, dst) == nil {
		return nil
	}
	if err := copyFile(src, dst); err != nil {
		return err
	}
	return os.Remove(src)
}

// keep moves a session's recording and log into the Library for good.
func (m *Module) keep(ctx context.Context, id string) (SessionInfo, File, error) {
	f, dir, err := m.load(id)
	if err != nil {
		return SessionInfo{}, File{}, err
	}
	if f.Open {
		return SessionInfo{}, File{}, core.Errorf(core.CodeValidation, "Stop the session first")
	}
	if f.Session.Kept {
		file, err := m.register(ctx, f.Session.Recording)
		return f.info(), file, err
	}
	dest, err := m.exportDir(f.Session.Name)
	if err != nil {
		return SessionInfo{}, File{}, err
	}
	stem := cleanName(f.Session.Name)
	wav := core.UniquePath(dest, stem, ".wav")
	log := core.UniquePath(dest, stem+" moves", ".jsonl")
	if err := moveFile(f.Session.Recording, wav); err != nil {
		return SessionInfo{}, File{}, internal(err, "Couldn't keep the recording")
	}
	f.Session.Recording = wav
	if err := moveFile(f.Session.RawLog, log); err == nil {
		f.Session.RawLog = log
	}
	f.Session.Kept = true
	if err := save(dir, f); err != nil {
		return SessionInfo{}, File{}, err
	}
	file, err := m.register(ctx, wav)
	return f.info(), file, err
}

// KeepResult is a kept session and its recording in the Library.
type KeepResult struct {
	Session SessionInfo `json:"session"`
	File    File        `json:"file"`
}

// KeepSession moves a session into <library>/Jams/ so it is never pruned.
func (s *Service) KeepSession(id string) (KeepResult, error) {
	info, file, err := s.m.keep(context.Background(), id)
	return KeepResult{info, file}, err
}

// ExportRecording puts the untouched recording in the Library (once).
func (s *Service) ExportRecording(id string) (File, error) {
	f, _, err := s.m.load(id)
	if err != nil {
		return File{}, err
	}
	// A kept take's recording is already that file in the Library.
	if f.Session.Kept {
		return s.m.register(context.Background(), f.Session.Recording)
	}
	dir, err := s.m.exportDir(f.Session.Name)
	if err != nil {
		return File{}, err
	}
	dest := core.UniquePath(dir, cleanName(f.Session.Name)+" recording", ".wav")
	if err := copyFile(f.Session.Recording, dest); err != nil {
		return File{}, internal(err, "Couldn't copy the recording")
	}
	return s.m.register(context.Background(), dest)
}

// UploadBegin opens a place for the window to send a render or a picture.
func (s *Service) UploadBegin() (string, error) {
	f, err := os.CreateTemp("", "jam-upload-*")
	if err != nil {
		return "", internal(err, "Couldn't start the export")
	}
	token := core.NewID()
	s.m.exports.mu.Lock()
	defer s.m.exports.mu.Unlock()
	if s.m.exports.open == nil {
		s.m.exports.open = map[string]*upload{}
	}
	s.m.exports.open[token] = &upload{file: f}
	return token, nil
}

// UploadChunk appends piece seq (from 0) as base64.
func (s *Service) UploadChunk(token string, seq int, b64 string) error {
	if len(b64) > maxChunk {
		return core.Errorf(core.CodeValidation, "That piece is too big")
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return core.Errorf(core.CodeValidation, "That piece didn't arrive whole")
	}
	s.m.exports.mu.Lock()
	defer s.m.exports.mu.Unlock()
	u := s.m.exports.open[token]
	if u == nil {
		return core.Errorf(core.CodeNotFound, "That export isn't running")
	}
	if seq < u.seq {
		return nil
	}
	if seq > u.seq || u.size+int64(len(raw)) > maxUpload {
		return core.Errorf(core.CodeValidation, "That export went wrong on the way")
	}
	if _, err := u.file.Write(raw); err != nil {
		return internal(err, "Couldn't write the export; is the disk full?")
	}
	u.seq++
	u.size += int64(len(raw))
	return nil
}

// UploadCancel throws an upload away.
func (s *Service) UploadCancel(token string) {
	if u := s.m.takeUpload(token); u != nil {
		_ = u.file.Close()
		_ = os.Remove(u.file.Name())
	}
}

func (m *Module) takeUpload(token string) *upload {
	m.exports.mu.Lock()
	defer m.exports.mu.Unlock()
	u := m.exports.open[token]
	delete(m.exports.open, token)
	return u
}

// AudioExport says what an uploaded render is.
type AudioExport struct {
	Session string `json:"session"`
	// Label follows the session's name: "version 2", "drums".
	Label      string `json:"label"`
	Format     string `json:"format"` // wav | flac | mp3
	Stem       bool   `json:"stem"`
	SampleRate int    `json:"sampleRate"`
}

// ExportAudio writes an uploaded render (24-bit stereo PCM) into the Library.
func (s *Service) ExportAudio(token string, spec AudioExport) (File, error) {
	u := s.m.takeUpload(token)
	if u == nil {
		return File{}, core.Errorf(core.CodeNotFound, "That export isn't running")
	}
	defer os.Remove(u.file.Name())
	defer u.file.Close()
	if spec.SampleRate < 8000 || u.size == 0 || u.size%frameBytes != 0 || !slices.Contains([]string{"wav", "flac", "mp3"}, spec.Format) {
		return File{}, core.Errorf(core.CodeValidation, "That render didn't arrive whole")
	}
	f, _, err := s.m.load(spec.Session)
	if err != nil {
		return File{}, err
	}
	dir, err := s.m.exportDir(f.Session.Name)
	if err != nil {
		return File{}, err
	}
	if spec.Stem {
		dir = filepath.Join(dir, "Stems")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return File{}, internal(err, "Couldn't create the Stems folder")
		}
	}
	// Stems carry their one tempo in the name.
	name := cleanName(f.Session.Name + " " + spec.Label)
	if spec.Stem {
		name = cleanName(fmt.Sprintf("%s %s %gbpm", f.Session.Name, spec.Label, math.Round(f.TempoBPM*100)/100))
	}
	wavPath := core.UniquePath(dir, name, ".wav")
	if _, err := u.file.Seek(0, io.SeekStart); err != nil {
		return File{}, internal(err, "Couldn't write the export")
	}
	if err := writeWav(wavPath, spec.SampleRate, int(u.size/frameBytes), u.file); err != nil {
		return File{}, internal(err, "Couldn't write the export; is the disk full?")
	}
	if spec.Format == "wav" {
		return s.m.register(context.Background(), wavPath)
	}
	defer os.Remove(wavPath)
	if s.m.cfg.Resolve == nil {
		return File{}, core.Errorf(core.CodeDependencyMissing, "FFmpeg is needed for %s", strings.ToUpper(spec.Format))
	}
	ffmpeg, err := s.m.cfg.Resolve(context.Background(), "ffmpeg")
	if err != nil {
		return File{}, err
	}
	out := core.UniquePath(dir, name, "."+spec.Format)
	args := []string{"-hide_banner", "-nostdin", "-v", "error", "-n", "-i", wavPath}
	if spec.Format == "flac" {
		args = append(args, "-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24", out)
	} else {
		args = append(args, "-c:a", "libmp3lame", "-b:a", "320k", out)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	if _, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: args}); err != nil {
		_ = os.Remove(out)
		return File{}, internal(err, "FFmpeg couldn't write the file")
	}
	return s.m.register(context.Background(), out)
}

func writeWav(path string, rate, frames int, pcm io.Reader) (err error) {
	out, err := os.Create(path)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			_ = os.Remove(path)
		}
	}()
	if _, err := out.Write(wavHeader(rate, frames)); err != nil {
		return err
	}
	_, err = io.Copy(out, pcm)
	return err
}

// ExportPicture writes the uploaded PNG of the performance as a drawing.
func (s *Service) ExportPicture(token, session string) (File, error) {
	u := s.m.takeUpload(token)
	if u == nil {
		return File{}, core.Errorf(core.CodeNotFound, "That export isn't running")
	}
	defer os.Remove(u.file.Name())
	defer u.file.Close()
	var head [8]byte
	if _, err := u.file.ReadAt(head[:], 0); err != nil || string(head[:]) != "\x89PNG\r\n\x1a\n" {
		return File{}, core.Errorf(core.CodeValidation, "The picture didn't arrive whole")
	}
	f, _, err := s.m.load(session)
	if err != nil {
		return File{}, err
	}
	dir, err := s.m.exportDir(f.Session.Name)
	if err != nil {
		return File{}, err
	}
	dest := core.UniquePath(dir, cleanName(f.Session.Name)+" drawing", ".png")
	if _, err := u.file.Seek(0, io.SeekStart); err != nil {
		return File{}, internal(err, "Couldn't write the picture")
	}
	out, err := os.Create(dest)
	if err != nil {
		return File{}, internal(err, "Couldn't write the picture")
	}
	_, err = io.Copy(out, u.file)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return File{}, internal(err, "Couldn't write the picture; is the disk full?")
	}
	return s.m.register(context.Background(), dest)
}

// MapFile is the performance map as a .json file.
type MapFile struct {
	Kind     string       `json:"kind"` // "toolbox.jam.map"
	Version  int          `json:"version"`
	Name     string       `json:"name"`
	BPM      float64      `json:"bpm"`
	LengthMs float64      `json:"lengthMs"`
	Controls []Control    `json:"controls"`
	Tempo    []TempoPoint `json:"tempo"`
	Edit     Version      `json:"edit"`
}

// ExportMap writes the map as .json and, from the window's sentences, .txt.
func (s *Service) ExportMap(id string, v Version, text string) ([]File, error) {
	r, f, err := s.m.rendering(id, &v)
	if err != nil {
		return nil, err
	}
	dir, err := s.m.exportDir(f.Session.Name)
	if err != nil {
		return nil, err
	}
	name := cleanName(f.Session.Name + " map " + v.Name)
	jsonPath := core.UniquePath(dir, name, ".json")
	m := MapFile{Kind: "toolbox.jam.map", Version: 1, Name: f.Session.Name, BPM: f.TempoBPM, LengthMs: r.LengthMs, Controls: f.Controls, Tempo: r.Tempo, Edit: v}
	if err := writeJSON(jsonPath, m); err != nil {
		return nil, internal(err, "Couldn't write the map")
	}
	txtPath := core.UniquePath(dir, name, ".txt")
	if err := os.WriteFile(txtPath, []byte(text), 0o644); err != nil {
		return nil, internal(err, "Couldn't write the map")
	}
	out := []File{}
	for _, p := range []string{jsonPath, txtPath} {
		file, err := s.m.register(context.Background(), p)
		if err != nil {
			return out, err
		}
		out = append(out, file)
	}
	return out, nil
}

// ExportMIDI writes a version's moves as MIDI control changes, one track each.
// names gives each "target/control" its track name.
func (s *Service) ExportMIDI(id string, v Version, names map[string]string) (File, error) {
	r, f, err := s.m.rendering(id, &v)
	if err != nil {
		return File{}, err
	}
	events := make([]timed, 0, len(r.Plan.Events))
	for _, e := range r.Plan.Events {
		events = append(events, timed{ms: e.Sec * 1000, target: e.Target, control: e.Control, value: e.Value})
	}
	lanes := controlLanes(events, f.Controls, r.Tempo, func(c Control) string {
		if n := names[c.Target+"/"+c.ID]; n != "" {
			return n
		}
		return c.Target + " " + c.ID
	})
	if len(lanes) == 0 {
		return File{}, core.Errorf(core.CodeValidation, "There are no knob moves to write yet")
	}
	dir, err := s.m.exportDir(f.Session.Name)
	if err != nil {
		return File{}, err
	}
	dest := core.UniquePath(dir, cleanName(f.Session.Name+" moves "+v.Name), ".mid")
	if err := os.WriteFile(dest, midiFile(f.TempoBPM, lanes), 0o644); err != nil {
		return File{}, internal(err, "Couldn't write the MIDI file")
	}
	return s.m.register(context.Background(), dest)
}

// SavedMoves lists the personal library.
func (s *Service) SavedMoves() ([]SavedMove, error) { return s.m.SavedMoves() }

// SaveMove keeps a move in the library.
func (s *Service) SaveMove(move SavedMove) (SavedMove, error) { return s.m.SaveMove(move) }

// DeleteMove forgets one.
func (s *Service) DeleteMove(id string) error { return s.m.DeleteMove(id) }
