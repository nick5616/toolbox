package jam

// What the Jam window calls while it plays and afterwards.

import (
	"math"
	"os"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
)

// BeginSession starts recording a session.
func (s *Service) BeginSession(spec BeginSpec) (Take, error) { return s.m.begin(spec) }

// AppendAudio adds piece seq (from 0) of the recording: base64 of interleaved
// stereo 24-bit PCM.
func (s *Service) AppendAudio(token string, seq int, b64 string) error {
	return s.m.appendAudio(token, seq, b64)
}

// AppendLog adds piece seq (from 0) of the raw log, as JSON lines.
func (s *Service) AppendLog(token string, seq int, lines string) error {
	return s.m.appendLog(token, seq, lines)
}

// UpdateSessionPlan replaces a running session's plan.
func (s *Service) UpdateSessionPlan(token string, plan arrange.SoundPlan, controls []Control) error {
	return s.m.updatePlan(token, plan, controls)
}

// EndSession closes a session; an empty one is discarded (no ID comes back).
func (s *Service) EndSession(token string) (SessionInfo, error) { return s.m.end(token) }

// Sessions lists a project's sessions ("" = all), newest first, after closing
// any that a crash left open.
func (s *Service) Sessions(project string) []SessionInfo { return s.m.list(project) }

// RenameSession names one.
func (s *Service) RenameSession(id, name string) error {
	f, dir, err := s.m.load(id)
	if err != nil {
		return err
	}
	if name = cleanName(name); name == "" {
		return core.Errorf(core.CodeValidation, "Give it a name")
	}
	f.Session.Name = name
	return save(dir, f)
}

// DeleteSession forgets one. Files already in the Library stay there.
func (s *Service) DeleteSession(id string) error {
	_, dir, err := s.m.load(id)
	if err != nil {
		return err
	}
	if err := os.RemoveAll(dir); err != nil {
		return internal(err, "Couldn't delete the session")
	}
	return nil
}

// Performance is everything the map needs about one session.
type Performance struct {
	Info     SessionInfo  `json:"info"`
	AsPlayed []Gesture    `json:"asPlayed"`
	Versions []Version    `json:"versions"`
	Controls []Control    `json:"controls"`
	Tempo    []TempoPoint `json:"tempo"`
	BPM      float64      `json:"bpm"`
}

// Performance reads a finished session.
func (s *Service) Performance(id string) (Performance, error) {
	f, dir, err := s.m.load(id)
	if err != nil {
		return Performance{}, err
	}
	var plan arrange.SoundPlan
	if err := readJSON(filepath.Join(dir, "plan.json"), &plan); err != nil {
		return Performance{}, internal(err, "That session's sound plan is damaged")
	}
	moves := s.m.asPlayed(f)
	events, _ := VersionEvents(plan.Events, moves, nil, f.Controls, f.Session.LengthMs)
	p := Performance{Info: f.info(), AsPlayed: moves, Versions: f.Session.Versions, Controls: f.Controls, Tempo: TempoMap(events, f.TempoBPM), BPM: f.TempoBPM}
	if p.Versions == nil {
		p.Versions = []Version{}
	}
	if p.Controls == nil {
		p.Controls = []Control{}
	}
	return p, nil
}

// SaveVersions keeps a session's edited versions. The recording and the log are
// never touched.
func (s *Service) SaveVersions(id string, versions []Version) error {
	f, dir, err := s.m.load(id)
	if err != nil {
		return err
	}
	f.Session.Versions = versions
	return save(dir, f)
}

// Rendering is a version ready for the mixer.
type Rendering struct {
	Plan     arrange.SoundPlan `json:"plan"`
	LengthMs float64           `json:"lengthMs"`
	Tempo    []TempoPoint      `json:"tempo"`
}

func (m *Module) rendering(id string, v *Version) (Rendering, sessionFile, error) {
	f, dir, err := m.load(id)
	if err != nil {
		return Rendering{}, f, err
	}
	var plan arrange.SoundPlan
	if err := readJSON(filepath.Join(dir, "plan.json"), &plan); err != nil {
		return Rendering{}, f, internal(err, "That session's sound plan is damaged")
	}
	moves, cuts := []Gesture(nil), []Cut(nil)
	if v != nil {
		moves, cuts = v.Moves, v.Cuts
	} else {
		moves = m.asPlayed(f)
	}
	events, length := VersionEvents(plan.Events, moves, cuts, f.Controls, f.Session.LengthMs)
	plan.Events = events
	plan.Seconds = math.Min(plan.Seconds, math.Max(math.Max(0.1, length/1000), reach(events, length)+0.5))
	plan.Mix, plan.Stems, plan.Dry = true, false, false
	return Rendering{Plan: plan, LengthMs: length, Tempo: TempoMap(events, f.TempoBPM)}, f, nil
}

// VersionPlan is a version as the mixer plays it (nil = the performance as it
// was played).
func (s *Service) VersionPlan(id string, v *Version) (Rendering, error) {
	r, _, err := s.m.rendering(id, v)
	return r, err
}

// Overdub lays a pass played over a version on a new layer. log is the pass's
// control changes as JSON lines; controls describes any control the session
// didn't have yet.
func (s *Service) Overdub(id string, v Version, log string, controls []Control) (Version, error) {
	f, dir, err := s.m.load(id)
	if err != nil {
		return v, err
	}
	known := map[controlKey]bool{}
	for _, c := range f.Controls {
		known[controlKey{c.Target, c.ID}] = true
	}
	for _, c := range controls {
		if !known[controlKey{c.Target, c.ID}] {
			f.Controls = append(f.Controls, c)
		}
	}
	if err := save(dir, f); err != nil {
		return v, err
	}
	return Layer(v, log, f.Controls, f.SampleRate, f.Session.LengthMs), nil
}
