package overprint

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange/loose"
	"toolbox/core/deps"
)

// A song that can't keep time still has drums in it: its cleanest hits are cut
// out as one-shots, and its quietest sustained stretch as a texture, by the
// engine every tool's loose sounds come from (core/arrange/loose).

const cutPer = 2 // one-shots of each kind

// CutHits cuts one-shots and a texture out of a song and adds them to the sheet.
func (s *Service) CutHits(doc Document, group string) (Added, error) {
	i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 {
		return Added{}, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
	}
	g := doc.Groups[i]
	var pick Track
	for _, role := range []string{"drums", "full-mix", "instrumental", ""} {
		for _, t := range g.Tracks {
			if pick.ID == "" && (string(t.Role) == role || role == "") && s.m.look(t.Path) != nil {
				pick = t
			}
		}
	}
	tr := s.m.look(pick.Path)
	if tr == nil {
		return Added{}, core.ValidationError("Listen to this song first", nil)
	}
	if s.m.cfg.Resolve == nil {
		return Added{}, core.Errorf(core.CodeInternal, "Overprint isn't set up")
	}
	ctx := context.Background()
	ffmpeg, err := s.m.cfg.Resolve(ctx, deps.FFmpeg)
	if err != nil {
		return Added{}, err
	}
	a, err := loose.Decode(ctx, ffmpeg, pick.Path)
	if err != nil {
		return Added{}, err
	}
	mono := a.Mono()
	heard := loose.Heard{HitsMs: tr.HitsMs}
	found := loose.Find(mono, a.Rate, loose.Drums, heard)
	for _, c := range loose.Find(mono, a.Rate, loose.Mix, heard) {
		if c.Kind == loose.Texture {
			found = append(found, c)
		}
	}
	count := map[string]int{}
	var cuts []loose.Cut
	for _, c := range loose.Pick(found, a.Rate, false, nil, nil) {
		most := cutPer
		if c.Kind == loose.Texture {
			most = 1
		}
		if count[c.Kind] < most && (c.Kind == loose.Kick || c.Kind == loose.Snare || c.Kind == loose.Hat || c.Kind == loose.Texture) {
			count[c.Kind]++
			cuts = append(cuts, c)
		}
	}
	if len(cuts) == 0 {
		return Added{}, core.ValidationError(fmt.Sprintf("No clean hits in “%s”", g.Name), nil).WithHint("A drum stem gives much better ones: split the song first")
	}
	sum := sha1.Sum([]byte(pick.Path))
	dir := filepath.Join(s.m.cfg.StateDir, "cuts", hex.EncodeToString(sum[:6]))
	// cut again, the same files are written again
	_ = os.RemoveAll(dir)
	sounds, err := loose.Save(dir, g.Name, a, cuts)
	if err != nil {
		return Added{}, core.Errorf(core.CodeInternal, "Couldn't save the cuts").WithCause(err)
	}
	doc.Sounds = slices.Clone(doc.Sounds)
	added := 0
	for _, c := range sounds {
		if slices.ContainsFunc(doc.Sounds, func(x Sound) bool { return x.Path == c.Path }) {
			continue
		}
		snd := Sound{ID: newID("s"), Path: c.Path, Kind: "one-shot", Hit: c.Kind, Use: "can"}
		if c.Kind == loose.Texture {
			snd.Kind, snd.Hit = "texture", ""
		}
		doc.Sounds = append(doc.Sounds, snd)
		added++
	}
	note := fmt.Sprintf("Cut %d sounds from “%s”.", added, g.Name)
	return Added{Doc: doc, Groups: []string{}, Notes: []string{note}}, nil
}
