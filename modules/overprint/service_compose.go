package overprint

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange/labels"
	"toolbox/core/arrange/names"
)

// Composing by hand and by luck: the engine answers one lane, one song or one
// roll of the dice at a time, and always on the print that is open.

// LaneAsk is what a lane is asked for.
type LaneAsk struct {
	Source string `json:"source"`
	// From and Bars are the print bars asked about; both 0 = the whole print.
	From float64 `json:"from"`
	Bars float64 `json:"bars"`
	// How: "fill" plays something where the lane is empty, "shuffle" plays
	// something else in the places it already has.
	How  string `json:"how"`
	Seed int64  `json:"seed"`
}

// Idea is a change the engine made, and what it was.
type Idea struct {
	Doc  Document `json:"doc"`
	Said string   `json:"said"`
	// Touched are the lanes that changed; From and Bars where to listen.
	Touched []string `json:"touched"`
	From    float64  `json:"from"`
	Bars    float64  `json:"bars"`
}

// idea puts a changed print back on the sheet.
func idea(doc Document, i int, p Print, m made) Idea {
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = p
	if m.touched == nil {
		m.touched = []string{}
	}
	return Idea{Doc: doc, Said: m.said, Touched: m.touched, From: m.from, Bars: m.bars}
}

// Lane fills or shuffles one lane of a print.
func (s *Service) Lane(doc Document, id string, ask LaneAsk) (Idea, error) {
	got, err := laneIdea(doc, id, ask, s.m.look)
	// what it says names the track as she does
	if part, rest, ok := strings.Cut(got.Said, ":"); ok && err == nil {
		lib := labels.Shared(s.m.cfg.StateDir)
		for _, g := range doc.Groups {
			for _, t := range g.Tracks {
				if t.ID == ask.Source {
					got.Said = lib.Of(t.Path, part) + ":" + rest
				}
			}
		}
	}
	return got, err
}

func laneIdea(doc Document, id string, ask LaneAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	if slices.Contains(doc.Prints[i].Locked, ask.Source) {
		return none, core.ValidationError("That track is locked", nil).WithHint("Unlock it first")
	}
	l, err := readLane(doc, ask.Source, doc.Prints[i].BPM, look)
	if err != nil {
		return none, err
	}
	b := workOn(doc, doc.Prints[i], look, ask.Seed)
	from, bars := math.Max(0, ask.From), math.Max(0, ask.Bars)
	var m made
	switch ask.How {
	case "fill":
		m, err = b.fill(l, from, bars)
	case "shuffle":
		m, err = b.shuffle(l, from, bars)
	default:
		return none, core.ValidationError("A track can be filled or shuffled", nil)
	}
	if err != nil {
		return none, err
	}
	return idea(doc, i, b.p, m), nil
}

// BringSong makes a song's parts ("voice", "drums", "band") plainly heard on a print.
func (s *Service) BringSong(doc Document, id, group string, parts []string, seed int64) (Idea, error) {
	return bringIdea(doc, id, group, parts, seed, s.m.look)
}

func bringIdea(doc Document, id, group string, parts []string, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	b := workOn(doc, doc.Prints[i], look, seed)
	m, err := b.bring(group, parts)
	if err != nil {
		return none, err
	}
	return idea(doc, i, b.p, m), nil
}

// MessAsk is how much of each thing may change, 0..1; 0 leaves it alone.
type MessAsk struct {
	Arrangement float64 `json:"arrangement"` // the order, length and kind of sections, and who leads
	Sounds      float64 `json:"sounds"`      // twists, levels, swing, effects, kits
	Parts       float64 `json:"parts"`       // which stretches of each song play
}

// MessWith changes a print by as much of each kind as asked. Locked and
// hand-placed things stay.
func (s *Service) MessWith(doc Document, id string, ask MessAsk, seed int64) (Idea, error) {
	return messWith(doc, id, max(ask.Arrangement, ask.Sounds, ask.Parts), seed, s.m.look)
}

// ExportLanes writes some of a print's lanes, as they sound on it, to one file.
func (s *Service) ExportLanes(doc Document, id string, sources []string, name string) ([]core.Job, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	built := BuildScore(doc, doc.Prints[i], s.m.look)
	var inputs []string
	for _, src := range built.Score.Sources {
		if slices.Contains(sources, src.ID) && !slices.Contains(inputs, src.Path) {
			inputs = append(inputs, src.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("There's nothing on those tracks to export", nil)
	}
	raw, err := json.Marshal(Options{Action: "lanes", Name: name, Doc: &doc, Print: id, Lanes: sources})
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

// laneName names an export by song and part.
func laneName(doc Document, sources []string) string {
	nick := nicknames(doc)
	var songs, parts []string
	add := func(list []string, v string) []string {
		if v != "" && !slices.Contains(list, v) {
			list = append(list, v)
		}
		return list
	}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if slices.Contains(sources, t.ID) {
				songs, parts = add(songs, nick[g.ID]), add(parts, strings.ToLower(roleWord(t.Role)))
			}
		}
	}
	for _, snd := range doc.Sounds {
		if slices.Contains(sources, snd.ID) {
			songs = add(songs, names.Split(snd.Path).Title)
		}
	}
	name := strings.Join(songs, " + ")
	if len(parts) > 0 {
		name += " - " + strings.Join(parts, " and ")
	}
	return name
}

// RestOfSong is stems of a song on the sheet that lie beside its others and
// were never added.
type RestOfSong struct {
	Group string   `json:"group"`
	Paths []string `json:"paths"`
}

// Rest looks beside the files on the sheet for the rest of their songs.
func (s *Service) Rest(doc Document) []RestOfSong { return rest(doc) }

func rest(doc Document) []RestOfSong {
	out := []RestOfSong{}
	have := map[string]bool{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			have[t.Path] = true
		}
	}
	for _, snd := range doc.Sounds {
		have[snd.Path] = true
	}
	for _, g := range doc.Groups {
		r := RestOfSong{Group: g.ID, Paths: []string{}}
		for _, t := range g.Tracks {
			mine := names.Split(t.Path)
			if mine.Part == "" {
				continue // not a stem: its neighbours are anybody's
			}
			dir := filepath.Dir(t.Path)
			entries, err := os.ReadDir(dir)
			if err != nil {
				continue
			}
			for _, e := range entries {
				p := filepath.Join(dir, e.Name())
				ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(p), "."))
				if e.IsDir() || have[p] || !slices.ContainsFunc(core.AudioExtensions, func(x string) bool { return strings.TrimPrefix(x, ".") == ext }) {
					continue
				}
				if n := names.Split(p); n.Part != "" && n.Title == mine.Title {
					have[p] = true
					r.Paths = append(r.Paths, p)
				}
			}
		}
		if len(r.Paths) > 0 {
			out = append(out, r)
		}
	}
	return out
}

var errSoon = core.Errorf(core.CodeInternal, "Not built yet")

// RearrangeSection gives one section another arrangement.
func (s *Service) RearrangeSection(doc Document, id, section string, seed int64) (Idea, error) {
	return Idea{Doc: doc}, errSoon
}

// MixAsk is a track that wants in on a stretch of a print.
type MixAsk struct {
	Source string  `json:"source"`
	From   float64 `json:"from"`
	Bars   float64 `json:"bars"`
	// With are the tracks it makes room with; How is "share" (they trade and
	// tuck under each other), "top" (nothing else changes) or "instead".
	With []string `json:"with"`
	How  string   `json:"how"`
	Seed int64    `json:"seed"`
}

// MixIn plays a track in a stretch, on the terms she chose.
func (s *Service) MixIn(doc Document, id string, ask MixAsk) (Idea, error) {
	return mixIn(doc, id, ask, s.m.look)
}

// WhoIsThere are the tracks a source would share a stretch with, the likeliest first.
func (s *Service) WhoIsThere(doc Document, id, source string, from, bars float64) []string {
	b, _, err := openDesk(doc, id, s.m.look, 1)
	if err != nil {
		return []string{}
	}
	return b.isThere(source, math.Max(0, from), bars)
}

// TakeOut empties a stretch of one track (bars 0 = all of it).
func (s *Service) TakeOut(doc Document, id, source string, from, bars float64) (Idea, error) {
	return takeOut(doc, id, source, from, bars, s.m.look)
}

// SetPresence is how much of the print a track is in, 0..1. The same value
// always gives the same places.
func (s *Service) SetPresence(doc Document, id, source string, amount float64) (Idea, error) {
	return presenceIdea(doc, id, source, amount, s.m.look)
}

// SetDensity is how full the whole print is, 0..1.
func (s *Service) SetDensity(doc Document, id string, amount float64) (Idea, error) {
	return densityIdea(doc, id, amount, s.m.look)
}

// Extend makes a print as long as asked, using more of every song.
func (s *Service) Extend(doc Document, id string, minutes float64, seed int64) (Idea, error) {
	return extend(doc, id, minutes, seed, s.m.look)
}

// MoreOf gives one song more room, from what the print hasn't used of it.
func (s *Service) MoreOf(doc Document, id, group string, seed int64) (Idea, error) {
	return moreOf(doc, id, group, seed, s.m.look)
}
