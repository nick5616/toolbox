package jam

// Sessions on disk. Each is a folder under <support>/arrange/jam/sessions/:
// recording.wav (its header right after every piece), log.jsonl (every control
// change), plan.json (the sound it started from) and session.json. That file
// is the truth about a session; the project's document only mirrors it.

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
)

const (
	// UnkeptFor is how long a session nobody kept stays.
	UnkeptFor  = 7 * 24 * time.Hour
	maxChunk   = 8 << 20 // base64 bytes per call
	maxSeconds = 3 * 60 * 60
	peakCount  = 600
)

// sessionFile is session.json.
type sessionFile struct {
	Session    Session   `json:"session"`
	Project    string    `json:"project"`
	SampleRate int       `json:"sampleRate"`
	TempoBPM   float64   `json:"tempoBpm"`
	Controls   []Control `json:"controls"`
	Open       bool      `json:"open"`
	Recovered  bool      `json:"recovered"`
	Peaks      []float32 `json:"peaks"`
	// Sketch is the performance in brief, for the little exposure in the list.
	Sketch []Gesture `json:"sketch"`
}

// SessionInfo is a session as the list shows it.
type SessionInfo struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Project   string    `json:"project"`
	Recording string    `json:"recording"`
	RawLog    string    `json:"rawLog"`
	LengthMs  float64   `json:"lengthMs"`
	StartedAt int64     `json:"startedAt"`
	Kept      bool      `json:"kept"`
	Open      bool      `json:"open"`
	Recovered bool      `json:"recovered"`
	Versions  int       `json:"versions"`
	Peaks     []float32 `json:"peaks"`
	Sketch    []Gesture `json:"sketch"`
}

func (f sessionFile) info() SessionInfo {
	i := SessionInfo{
		ID: f.Session.ID, Name: f.Session.Name, Project: f.Project, Recording: f.Session.Recording, RawLog: f.Session.RawLog,
		LengthMs: f.Session.LengthMs, StartedAt: f.Session.StartedAt, Kept: f.Session.Kept, Open: f.Open, Recovered: f.Recovered,
		Versions: len(f.Session.Versions), Peaks: f.Peaks, Sketch: f.Sketch,
	}
	if i.Peaks == nil {
		i.Peaks = []float32{}
	}
	if i.Sketch == nil {
		i.Sketch = []Gesture{}
	}
	return i
}

// BeginSpec starts a session.
type BeginSpec struct {
	Project    string            `json:"project"`
	Name       string            `json:"name"`
	SampleRate int               `json:"sampleRate"`
	TempoBPM   float64           `json:"tempoBpm"`
	Plan       arrange.SoundPlan `json:"plan"`
	Controls   []Control         `json:"controls"`
}

// Take is a session being written: the token orders its pieces.
type Take struct {
	ID    string `json:"id"`
	Token string `json:"token"`
}

type liveTake struct {
	id               string
	audio, log       *os.File
	rate, frames     int
	audioSeq, logSeq int
}

type recorder struct {
	mu     sync.Mutex
	takes  map[string]*liveTake // by token
	pruned bool
}

func (m *Module) sessionsDir() string { return filepath.Join(m.cfg.StateDir, "jam", "sessions") }

func (m *Module) sessionDir(id string) (string, error) {
	if id == "" || strings.ContainsAny(id, `/\.`) {
		return "", core.Errorf(core.CodeValidation, "No such session")
	}
	return filepath.Join(m.sessionsDir(), id), nil
}

func internal(err error, what string) error {
	return core.Errorf(core.CodeInternal, "%s", what).WithCause(err)
}

// writeJSON replaces a file atomically.
func writeJSON(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func readJSON(path string, v any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func (m *Module) load(id string) (sessionFile, string, error) {
	var f sessionFile
	dir, err := m.sessionDir(id)
	if err != nil {
		return f, "", err
	}
	if err := readJSON(filepath.Join(dir, "session.json"), &f); err != nil {
		return f, "", core.Errorf(core.CodeNotFound, "That session is gone").WithCause(err)
	}
	return f, dir, nil
}

func save(dir string, f sessionFile) error {
	if err := writeJSON(filepath.Join(dir, "session.json"), f); err != nil {
		return internal(err, "Couldn't save the session")
	}
	return nil
}

func (m *Module) begin(spec BeginSpec) (Take, error) {
	if spec.SampleRate < 8000 || spec.SampleRate > 192000 {
		return Take{}, core.Errorf(core.CodeValidation, "That sample rate isn't supported")
	}
	m.pruneOnce()
	id := core.NewID()
	dir, err := m.sessionDir(id)
	if err != nil {
		return Take{}, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Take{}, internal(err, "Couldn't start recording")
	}
	name := strings.TrimSpace(spec.Name)
	if name == "" {
		name = "Take " + time.Now().Format("2 Jan 15.04")
	}
	f := sessionFile{
		Session: Session{
			ID: id, Name: name, Recording: filepath.Join(dir, "recording.wav"), RawLog: filepath.Join(dir, "log.jsonl"),
			StartedAt: time.Now().UnixMilli(), Versions: []Version{},
		},
		Project: spec.Project, SampleRate: spec.SampleRate, TempoBPM: spec.TempoBPM, Controls: spec.Controls, Open: true,
	}
	audio, err := os.Create(f.Session.Recording)
	if err != nil {
		return Take{}, internal(err, "Couldn't start recording")
	}
	logFile, err := os.Create(f.Session.RawLog)
	if err == nil {
		_, err = audio.Write(wavHeader(spec.SampleRate, 0))
	}
	if err == nil {
		err = writeJSON(filepath.Join(dir, "plan.json"), spec.Plan)
	}
	if err == nil {
		err = save(dir, f)
	}
	if err != nil {
		_ = audio.Close()
		if logFile != nil {
			_ = logFile.Close()
		}
		_ = os.RemoveAll(dir)
		return Take{}, internal(err, "Couldn't start recording")
	}
	token := core.NewID()
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	if m.rec.takes == nil {
		m.rec.takes = map[string]*liveTake{}
	}
	m.rec.takes[token] = &liveTake{id: id, audio: audio, log: logFile, rate: spec.SampleRate}
	return Take{ID: id, Token: token}, nil
}

// next returns the take if seq is the piece it expects; done means the piece
// already arrived (a retry).
func (m *Module) next(token string, seq int, expect func(*liveTake) *int) (t *liveTake, done bool, err error) {
	t = m.rec.takes[token]
	if t == nil {
		return nil, false, core.Errorf(core.CodeNotFound, "That recording isn't running")
	}
	want := *expect(t)
	if seq < want {
		return t, true, nil
	}
	if seq > want {
		return nil, false, core.Errorf(core.CodeValidation, "A piece of the recording went missing")
	}
	return t, false, nil
}

// appendAudio adds base64 of interleaved stereo 24-bit little-endian PCM.
func (m *Module) appendAudio(token string, seq int, b64 string) error {
	if len(b64) > maxChunk {
		return core.Errorf(core.CodeValidation, "That piece of sound is too big")
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(raw)%frameBytes != 0 {
		return core.Errorf(core.CodeValidation, "That piece of sound didn't arrive whole")
	}
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	t, done, err := m.next(token, seq, func(t *liveTake) *int { return &t.audioSeq })
	if err != nil || done {
		return err
	}
	frames := len(raw) / frameBytes
	if t.frames+frames > maxSeconds*t.rate {
		return core.Errorf(core.CodeValidation, "Three hours is as long as one session gets")
	}
	at := int64(wavHeaderLen + t.frames*frameBytes)
	if _, err := t.audio.WriteAt(raw, at); err != nil {
		return internal(err, "Couldn't write the recording; is the disk full?")
	}
	if _, err := t.audio.WriteAt(wavHeader(t.rate, t.frames+frames), 0); err != nil {
		return internal(err, "Couldn't write the recording; is the disk full?")
	}
	t.frames += frames
	t.audioSeq++
	return nil
}

// appendLog adds whole JSON lines.
func (m *Module) appendLog(token string, seq int, lines string) error {
	if len(lines) > maxChunk {
		return core.Errorf(core.CodeValidation, "That piece of the log is too big")
	}
	if lines != "" && !strings.HasSuffix(lines, "\n") {
		lines += "\n"
	}
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	t, done, err := m.next(token, seq, func(t *liveTake) *int { return &t.logSeq })
	if err != nil || done {
		return err
	}
	if _, err := io.WriteString(t.log, lines); err != nil {
		return internal(err, "Couldn't write the log; is the disk full?")
	}
	t.logSeq++
	return nil
}

// updatePlan replaces the plan of a running session (an instrument was placed).
func (m *Module) updatePlan(token string, plan arrange.SoundPlan, controls []Control) error {
	m.rec.mu.Lock()
	t := m.rec.takes[token]
	m.rec.mu.Unlock()
	if t == nil {
		return core.Errorf(core.CodeNotFound, "That recording isn't running")
	}
	f, dir, err := m.load(t.id)
	if err != nil {
		return err
	}
	f.Controls = controls
	if err := writeJSON(filepath.Join(dir, "plan.json"), plan); err != nil {
		return internal(err, "Couldn't save the session")
	}
	return save(dir, f)
}

// end closes a session. An empty one (nothing was heard) is thrown away and
// comes back with no ID.
func (m *Module) end(token string) (SessionInfo, error) {
	m.rec.mu.Lock()
	t := m.rec.takes[token]
	delete(m.rec.takes, token)
	m.rec.mu.Unlock()
	if t == nil {
		return SessionInfo{}, core.Errorf(core.CodeNotFound, "That recording isn't running")
	}
	_ = t.audio.Close()
	_ = t.log.Close()
	f, dir, err := m.load(t.id)
	if err != nil {
		return SessionInfo{}, err
	}
	if t.frames < t.rate/2 {
		_ = os.RemoveAll(dir)
		return SessionInfo{}, nil
	}
	if err := m.close(dir, &f); err != nil {
		return SessionInfo{}, err
	}
	return f.info(), nil
}

// close settles a session's files: header, length, picture.
func (m *Module) close(dir string, f *sessionFile) error {
	frames, err := repairWav(f.Session.Recording, f.SampleRate)
	if err != nil {
		return internal(err, "Couldn't finish the recording")
	}
	f.Open = false
	f.Session.LengthMs = float64(frames) / float64(f.SampleRate) * 1000
	if f.Peaks, err = peaks(f.Session.Recording, peakCount); err != nil {
		return internal(err, "Couldn't read the recording")
	}
	f.Sketch = sketch(m.asPlayed(*f))
	return save(dir, *f)
}

// sketch thins moves to what a thumbnail needs.
func sketch(moves []Gesture) []Gesture {
	out := []Gesture{}
	step := max(1, len(moves)/200)
	for i := 0; i < len(moves); i += step {
		g := moves[i]
		g.Raw = []Point{}
		if len(g.Curve) > 8 {
			thin := []Point{}
			for j := 0; j < 8; j++ {
				thin = append(thin, g.Curve[j*(len(g.Curve)-1)/7])
			}
			g.Curve = thin
		}
		out = append(out, g)
	}
	return out
}

func (m *Module) asPlayed(f sessionFile) []Gesture {
	file, err := os.Open(f.Session.RawLog)
	if err != nil {
		return []Gesture{}
	}
	defer file.Close()
	return Gestures(readLog(file), f.Controls, f.SampleRate, f.Session.LengthMs)
}

// recover closes sessions a crash or a closed window left open.
func (m *Module) recover() {
	m.rec.mu.Lock()
	live := map[string]bool{}
	for _, t := range m.rec.takes {
		live[t.id] = true
	}
	m.rec.mu.Unlock()
	for _, f := range m.all() {
		if !f.Open || live[f.Session.ID] {
			continue
		}
		dir, err := m.sessionDir(f.Session.ID)
		if err != nil {
			continue
		}
		f.Recovered = true
		if err := m.close(dir, &f); err == nil && (f.Session.LengthMs < 500 || untouched(m.asPlayed(f))) {
			_ = os.RemoveAll(dir)
		}
	}
}

// untouched says nothing was done in a take but starting it: the song playing
// by itself when the window closed, which isn't worth keeping.
func untouched(moves []Gesture) bool {
	for _, g := range moves {
		if g.Control != "play" && g.StartMs > 0 {
			return false
		}
	}
	return true
}

func (m *Module) all() []sessionFile {
	entries, err := os.ReadDir(m.sessionsDir())
	if err != nil {
		return nil
	}
	out := []sessionFile{}
	for _, e := range entries {
		var f sessionFile
		if e.IsDir() && readJSON(filepath.Join(m.sessionsDir(), e.Name(), "session.json"), &f) == nil && f.Session.ID == e.Name() {
			out = append(out, f)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Session.StartedAt > out[j].Session.StartedAt })
	return out
}

func (m *Module) list(project string) []SessionInfo {
	m.pruneOnce()
	m.recover()
	out := []SessionInfo{}
	for _, f := range m.all() {
		if project == "" || f.Project == project {
			out = append(out, f.info())
		}
	}
	return out
}

// PruneSessions deletes sessions nobody kept, a week after they were played.
func (m *Module) PruneSessions(now time.Time) int {
	m.rec.mu.Lock()
	live := map[string]bool{}
	for _, t := range m.rec.takes {
		live[t.id] = true
	}
	m.rec.mu.Unlock()
	n := 0
	for _, f := range m.all() {
		ended := time.UnixMilli(f.Session.StartedAt).Add(time.Duration(math.Max(0, f.Session.LengthMs)) * time.Millisecond)
		if f.Session.Kept || live[f.Session.ID] || now.Sub(ended) < UnkeptFor {
			continue
		}
		if dir, err := m.sessionDir(f.Session.ID); err == nil && os.RemoveAll(dir) == nil {
			n++
		}
	}
	return n
}

func (m *Module) pruneOnce() {
	m.rec.mu.Lock()
	done := m.rec.pruned
	m.rec.pruned = true
	m.rec.mu.Unlock()
	if !done {
		m.PruneSessions(time.Now())
	}
}
