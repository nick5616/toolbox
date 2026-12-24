package arrangework

import (
	"context"

	"toolbox/core/arrange/gather"
)

// Gather goes through folders to the bottom and returns the sounds in them, song
// by song. Files are passed on as they are.
func (s *Service) Gather(ctx context.Context, paths, exts []string) (gather.Result, error) {
	res, err := gather.Walk(ctx, paths, exts)
	if err != nil {
		return res, err
	}
	return res, s.folders.Add(res.Folders)
}

// SongFolders are the folders known to hold one song's stems.
func (s *Service) SongFolders() []string { return s.folders.List() }
