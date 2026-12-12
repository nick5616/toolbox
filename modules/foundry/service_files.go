package foundry

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/foundry"
)

// Opener opens files the user asked to see (wired in main; modules never
// import Wails).
type Opener interface {
	OpenPath(path string) error   // with its default app
	RevealPath(path string) error // selected in Explorer / Finder
}

// WithOpener gives the service its file opener (a function, not a method,
// so it isn't bound to the frontend).
func WithOpener(s *Service, o Opener) *Service { s.open = o; return s }

// maxRequestFile caps a dropped request file.
const maxRequestFile = 1 << 20

// project finds a project by ID.
func (s *Service) project(id string) (foundry.Project, error) {
	if err := s.ok(); err != nil {
		return foundry.Project{}, err
	}
	ps, err := s.f.Projects(bg())
	if err != nil {
		return foundry.Project{}, err
	}
	for _, p := range ps {
		if p.ID == id {
			return p, nil
		}
	}
	return foundry.Project{}, core.ValidationError("That project doesn't exist", nil)
}

// repoPath resolves a repo-relative path inside a project, refusing anything
// that leaves it.
func repoPath(p foundry.Project, rel string) (string, error) {
	if rel == "" || filepath.IsAbs(rel) || filepath.VolumeName(rel) != "" || strings.HasPrefix(rel, "/") || strings.HasPrefix(rel, `\`) {
		return "", core.ValidationError("That isn't a file in this project", nil)
	}
	abs := filepath.Join(p.Path, filepath.FromSlash(rel))
	if !core.IsWithin(abs, p.Path) {
		return "", core.ValidationError("That isn't a file in this project", nil)
	}
	return abs, nil
}

// OpenRepoFile opens a project file (repo-relative path) in its default app.
func (s *Service) OpenRepoFile(projectID, rel string) error {
	return s.openRepo(projectID, rel, false)
}

// RevealRepoFile shows a project file in Explorer / Finder (the nearest
// existing folder when the file was deleted).
func (s *Service) RevealRepoFile(projectID, rel string) error {
	return s.openRepo(projectID, rel, true)
}

func (s *Service) openRepo(projectID, rel string, reveal bool) error {
	if s.open == nil {
		return errNotReady
	}
	p, err := s.project(projectID)
	if err != nil {
		return err
	}
	abs, err := repoPath(p, rel)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err != nil {
		if !reveal {
			return core.Errorf(core.CodeNotFound, "%s doesn't exist any more", rel).WithCause(err)
		}
		for abs != p.Path {
			abs = filepath.Dir(abs)
			if _, err := os.Stat(abs); err == nil {
				break
			}
		}
	}
	if reveal {
		return s.open.RevealPath(abs)
	}
	return s.open.OpenPath(abs)
}

// ReadRequestFile reads a request file the user dropped or picked (.md/.txt,
// ≤ 1 MiB). It only reads.
func (s *Service) ReadRequestFile(path string) (string, error) {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".md", ".markdown", ".txt":
	default:
		return "", core.ValidationError("Foundry reads requests from .md and .txt files", nil)
	}
	f, err := os.Open(path)
	if err != nil {
		return "", core.Errorf(core.CodeNotFound, "Can't read %s", filepath.Base(path)).WithCause(err)
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxRequestFile+1))
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
	}
	n := len(b)
	if n > maxRequestFile {
		return "", core.ValidationError(filepath.Base(path)+" is over 1 MB; split it into smaller requests", nil)
	}
	return strings.TrimPrefix(string(b[:n]), "\ufeff"), nil
}

// RunDev opens the project's dev command in the OS terminal app, so the user
// can try a change ("Run it" on the Checks tab).
func (s *Service) RunDev(projectID string) error {
	if s.term == nil {
		return errNotReady
	}
	p, err := s.project(projectID)
	if err != nil {
		return err
	}
	if len(p.DevCmd) == 0 {
		return core.ValidationError("This project has no dev command", nil).
			WithHint("Add one in the project's settings")
	}
	return s.term.OpenSystem(p.DevCmd, nil, p.Path)
}
