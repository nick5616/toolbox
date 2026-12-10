// Package claims implements foundry.Claims over the claim files the hook
// process also reads and writes (package claimfs; SPEC §6.4).
package claims

import (
	"toolbox/core/foundry"
	"toolbox/core/foundry/claims/claimfs"
)

type store struct{ fs *claimfs.Store }

// New returns the claim ledger kept in dir (<support>/foundry/claims).
func New(dir string) foundry.Claims { return &store{fs: claimfs.New(dir)} }

func (s *store) Claim(project, item string, paths []string) (map[string]string, error) {
	return s.fs.Claim(project, item, paths)
}

func (s *store) ReleaseItem(project, item string) error { return s.fs.ReleaseItem(project, item) }

func (s *store) Holders(project string) (map[string]string, error) { return s.fs.Holders(project) }

func (s *store) SetQuiet(project, owner string) error { return s.fs.SetQuiet(project, owner) }

func (s *store) ClearQuiet(project string) error { return s.fs.ClearQuiet(project) }

func (s *store) Denials(project string) ([]foundry.Denial, error) {
	ds, err := s.fs.Denials(project)
	if err != nil {
		return nil, err
	}
	out := make([]foundry.Denial, 0, len(ds))
	for _, d := range ds {
		out = append(out, foundry.Denial{Item: d.Item, Path: d.Path, Holder: d.Holder, At: d.At})
	}
	return out, nil
}
