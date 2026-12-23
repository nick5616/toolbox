package overprint

import (
	"context"
	"os"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/modules/arrangework"
	"toolbox/modules/overprint/handshake"
	"toolbox/modules/overprint/match"
)

// Find a match: a song on the sheet against every song in the Library.

// Candidate is a Library song weighed against the chosen one.
type Candidate struct {
	// Key names it for the next calls: its first file.
	Key     string   `json:"key"`
	Name    string   `json:"name"`
	Files   []string `json:"files"`
	Parts   []string `json:"parts"` // the roles it has
	BPM     float64  `json:"bpm"`
	SongKey string   `json:"songKey"`
	Score   float64  `json:"score"`
	// Threads are why, rarest first.
	Threads []Handshake `json:"threads"`
}

// Matches is the Library heard against one song.
type Matches struct {
	Ready []Candidate `json:"ready"`
	// Waiting are songs not yet listened to.
	Waiting []Candidate `json:"waiting"`
	// Cost says what listening to them would take ("" = nothing to do).
	Cost string `json:"cost"`
	// More: there were too many files to look through them all.
	More bool `json:"more"`
}

// secondsPerFile is about what listening to one file takes on an ordinary
// computer; it is only used to say what the cost is.
const secondsPerFile = 8

// library groups the Library's sound files into songs, without those already on
// the sheet.
func (s *Service) library(doc Document) (groups []SongGroup, more bool) {
	if s.m.cfg.LibraryDir == nil {
		return nil, false
	}
	paths, more := match.Files(s.m.cfg.LibraryDir())
	have := map[string]bool{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			have[t.Path] = true
		}
	}
	paths = slices.DeleteFunc(paths, func(p string) bool { return have[p] })
	lib, _, _ := AddFiles(NewDocument(), paths, s.m.origin(context.Background()))
	return lib.Groups, more
}

// pair is a sheet holding only the chosen song and a candidate.
func (s *Service) pair(doc Document, group string, files []string) (Document, error) {
	i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 {
		return Document{}, core.ValidationError("Choose a song on the sheet first", nil)
	}
	if len(files) == 0 {
		return Document{}, core.ValidationError("That song has no files", nil)
	}
	for _, f := range files {
		if _, err := os.Stat(f); err != nil {
			return Document{}, core.Errorf(core.CodeNotFound, "That file isn't there any more")
		}
	}
	d := NewDocument()
	d.Keep, d.Finish, d.Mutation, d.Seed = doc.Keep, doc.Finish, doc.Mutation, doc.Seed
	d.Groups = []SongGroup{doc.Groups[i]}
	d, _, _ = AddFiles(d, files, s.m.origin(context.Background()))
	d, _ = SyncGroups(d, s.m.look)
	if len(d.Groups) < 2 {
		return Document{}, core.ValidationError("That is the same song", nil)
	}
	d.Handshakes = threadsOf(handshake.Find(s.hearing(d, s.m.words(context.Background()))))
	return d, nil
}

func threadsOf(found []handshake.Found) []Handshake {
	out := []Handshake{}
	for _, f := range found {
		out = append(out, Handshake{ID: threadID(f), Kind: f.Kind, A: f.A, B: f.B, ABar: f.ABar, BBar: f.BBar, Bars: f.Bars, Rarity: f.Rarity, Shift: f.Shift, Why: f.Why})
	}
	return out
}

// FindMatch weighs every Library song against one on the sheet. Songs already
// listened to are ranked at once; the rest are listed with what hearing them
// would cost.
func (s *Service) FindMatch(doc Document, group string) (Matches, error) {
	out := Matches{Ready: []Candidate{}, Waiting: []Candidate{}}
	i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 {
		return out, core.ValidationError("Choose a song on the sheet first", nil)
	}
	words := s.m.words(context.Background())
	mine := doc
	mine.Groups = []SongGroup{doc.Groups[i]}
	mine, _ = SyncGroups(mine, s.m.look)
	chosen := s.hearing(mine, words)
	if len(chosen) == 0 {
		return out, core.ValidationError("Listen to that song first: it has no beat yet", nil)
	}
	groups, more := s.library(doc)
	out.More = more
	all := NewDocument()
	all.Groups = groups
	all, unheard := SyncGroups(all, s.m.look)
	songs := map[string]handshake.Song{}
	for _, h := range s.hearing(all, words) {
		songs[h.ID] = h
	}
	byID := map[string]Candidate{}
	var ready []handshake.Song
	files := 0
	for _, g := range all.Groups {
		c := Candidate{Name: g.Name, BPM: g.Grid.BPM, SongKey: g.Key, Threads: []Handshake{}, Files: []string{}, Parts: []string{}}
		for _, t := range g.Tracks {
			c.Files = append(c.Files, t.Path)
			c.Parts = append(c.Parts, string(t.Role))
		}
		if len(c.Files) == 0 {
			continue
		}
		c.Key = c.Files[0]
		h, ok := songs[g.ID]
		if ok && !slices.Contains(unheard, g.ID) {
			byID[g.ID] = c
			ready = append(ready, h)
		} else if slices.Contains(unheard, g.ID) {
			out.Waiting = append(out.Waiting, c)
			files += len(c.Files)
		}
	}
	for _, m := range match.Rank(chosen[0], ready) {
		c := byID[m.ID]
		c.Score, c.Threads = m.Score, threadsOf(m.Found)
		out.Ready = append(out.Ready, c)
	}
	slices.SortFunc(out.Waiting, func(a, b Candidate) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	if n := len(out.Waiting); n > 0 {
		sec := files * secondsPerFile
		out.Cost = costWords(n, sec)
	}
	return out, nil
}

func costWords(songs, sec int) string {
	what := "1 song"
	if songs > 1 {
		what = strconv.Itoa(songs) + " songs"
	}
	long := "under a minute"
	if sec >= 60 {
		long = "about " + strconv.Itoa((sec+30)/60) + " min"
	}
	return what + " not heard yet: " + long + ", on this computer, one at a time."
}

// HearLibrary queues listening to some Library songs, a job each, so other work
// gets in between them.
func (s *Service) HearLibrary(songs [][]string) ([]core.Job, error) {
	out := []core.Job{}
	for _, files := range songs {
		d, _, _ := AddFiles(NewDocument(), files, s.m.origin(context.Background()))
		for _, g := range d.Groups {
			batch := arrangework.PrepareData{Group: true}
			var inputs []string
			for _, t := range g.Tracks {
				if _, err := os.Stat(t.Path); err == nil && s.m.look(t.Path) == nil {
					batch.Files = append(batch.Files, arrangework.PrepareFile{Path: t.Path, Role: t.Role})
					inputs = append(inputs, t.Path)
				}
			}
			if len(inputs) == 0 {
				continue
			}
			jobs, err := s.m.cfg.Work.Submit(inputs, arrangework.ActionPrepare, batch)
			if err != nil {
				return out, err
			}
			out = append(out, jobs...)
		}
	}
	return out, nil
}

// Meet lays out the audition of one thread between a song and a candidate.
func (s *Service) Meet(doc Document, group string, files []string, why string) (Press, error) {
	d, err := s.pair(doc, group, files)
	if err != nil {
		return Press{}, err
	}
	i := slices.IndexFunc(d.Handshakes, func(h Handshake) bool { return h.Why == why })
	if i < 0 {
		if len(d.Handshakes) == 0 {
			return Press{}, core.ValidationError("These two have nothing to say to each other yet", nil)
		}
		i = 0
	}
	p, err := moment(d, d.Handshakes[i], s.m.look)
	if err != nil {
		return Press{}, err
	}
	return s.press(d, p)
}

// StartSheet makes a new sheet of the two songs with a first print built round
// the thread.
func (s *Service) StartSheet(doc Document, group string, files []string, why string) (Pulled, error) {
	d, err := s.pair(doc, group, files)
	if err != nil {
		return Pulled{}, err
	}
	o := PrintOptions{Seed: d.Seed, Words: s.m.words(context.Background())}
	if i := slices.IndexFunc(d.Handshakes, func(h Handshake) bool { return h.Why == why }); i >= 0 {
		o.Handshake = d.Handshakes[i].ID
	}
	p, err := Pull(d, s.m.look, o)
	if err != nil {
		return Pulled{}, err
	}
	d.Prints = []Print{p}
	d.OpenID = p.ID
	return Pulled{Doc: d, Print: p}, nil
}
