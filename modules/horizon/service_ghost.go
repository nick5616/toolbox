package horizon

import (
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/ghost"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/arrangework"
)

// GhostMade is a new ghost, or the listening that has to happen first: when
// the jobs finish, ask again.
type GhostMade struct {
	Ghost *GhostRef  `json:"ghost"`
	Jobs  []core.Job `json:"jobs"`
}

// GhostCandidates lists the songs under a folder ("" = the Library, which
// holds the stems folder).
func (s *Service) GhostCandidates(dir string) ([]GhostCandidate, error) {
	var skip []string
	if dir == "" {
		if s.m.cfg.LibraryDir == nil {
			return []GhostCandidate{}, nil
		}
		dir = s.m.cfg.LibraryDir()
		for _, n := range madeHere {
			skip = append(skip, filepath.Join(dir, n))
		}
	}
	if !filepath.IsAbs(dir) {
		return nil, core.ValidationError("Choose a folder", nil)
	}
	out := candidatesIn(dir, skip...)
	if s.m.cfg.Work == nil {
		return out, nil
	}
	store := s.m.cfg.Work.Tracks()
	for i := range out {
		ready := true
		for _, p := range out[i].Paths {
			// Keys read the file, so only ask while every answer is yes.
			t, err := store.Track(p)
			if ready = err == nil && t != nil; !ready {
				break
			}
		}
		out[i].Ready = ready
	}
	return out, nil
}

// MakeGhost traces a song from its file or its stems.
func (s *Service) MakeGhost(name string, paths []string) (GhostMade, error) {
	out := GhostMade{Jobs: []core.Job{}}
	if s.m.cfg.Work == nil {
		return out, core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	paths = ghostFiles(paths)
	if len(paths) == 0 {
		return out, core.ValidationError("Choose a song", nil)
	}
	store := s.m.cfg.Work.Tracks()
	var heard []*arrange.Track
	var wanted []arrangework.PrepareFile
	for _, p := range paths {
		t, err := store.Track(p)
		if err != nil {
			return out, core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(p)).WithCause(err)
		}
		if t == nil {
			wanted = append(wanted, arrangework.PrepareFile{Path: p, Role: tracks.GuessRole(p)})
			continue
		}
		heard = append(heard, t)
	}
	if len(wanted) > 0 {
		// Stems are listened to together: they share one grid.
		files := make([]arrangework.PrepareFile, len(paths))
		for i, p := range paths {
			files[i] = arrangework.PrepareFile{Path: p, Role: tracks.GuessRole(p)}
		}
		jobs, err := arrangework.NewService(s.m.cfg.Work).Prepare(files, arrangework.PrepareOptions{Group: len(files) > 1})
		if err != nil {
			return out, err
		}
		out.Jobs = jobs
		return out, nil
	}
	if name == "" {
		name = strings.TrimSuffix(filepath.Base(paths[0]), filepath.Ext(paths[0]))
	}
	g, err := ghost.Make(name, heard)
	if err != nil {
		return out, core.ValidationError("That file is silent, so there's no shape to trace", nil)
	}
	ref := ghostRef(g, paths[0])
	out.Ghost = &ref
	return out, nil
}

// GhostStats sets the ghosts side by side.
func (s *Service) GhostStats(refs []GhostRef) ghost.Stats {
	all := make([]ghost.Ghost, len(refs))
	for i, r := range refs {
		r.Betrayed = -1 // the song as it was
		all[i] = ghostOf(r)
	}
	return ghost.Compare(all)
}

// LeanOnGhost is the horizon that follows a ghost over so many bars (0 = its
// own length).
func (s *Service) LeanOnGhost(ref GhostRef, bars float64) []arrange.Point {
	return GhostStroke(ref, bars)
}

// BetrayGhost does the opposite of a ghost from a bar on (-1 = make peace).
func (s *Service) BetrayGhost(ref GhostRef, from, bars float64) GhostView {
	return Betray(ref, from, bars)
}
