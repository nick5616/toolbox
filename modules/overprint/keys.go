package overprint

import (
	"math"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
)

// tuned lays a track's own tuning over its song's.
func tuned(src *arrange.Source, m LaneMix) {
	switch m.Key {
	case "own":
		src.Shift = 0
	case "hand":
		src.Shift = math.Max(-12, math.Min(12, m.Semitones))
	}
	src.Voice, src.Tone = m.Voice, m.Tone
}

// hostOf is the song whose key a print follows: the one she chose, else the
// first on the print that has a key.
func hostOf(doc Document, p Print) (SongGroup, bool) {
	for _, g := range doc.Groups {
		if g.ID == doc.HostID && g.Key != "" {
			return g, true
		}
	}
	used, _ := songsIn(doc, p.Blocks)
	for _, g := range used {
		if g.Key != "" {
			return g, true
		}
	}
	return SongGroup{}, false
}

// matched is the nearest shift that puts a song in the host's key; a minor key
// and its relative major have the same notes. A tie goes down.
func matched(host, key string) (float64, bool) {
	want, ok := tonic(host)
	have, ok2 := tonic(key)
	if !ok || !ok2 {
		return 0, false
	}
	return float64(((want-have)%12+18)%12) - 6, true
}

// rekey tunes every song on a print to the host the way the sheet says.
func rekey(doc Document, p *Print) {
	host, ok := hostOf(doc, *p)
	p.Shifts = []Shift{}
	for _, g := range doc.Groups {
		to := 0.0
		if ok && g.ID != host.ID && doc.KeyMatch != "off" {
			if doc.KeyMatch == "exact" {
				to, _ = matched(host.Key, g.Key)
			} else {
				to = sitsBest(host.Key, g.Key)
			}
		}
		p.Shifts = append(p.Shifts, Shift{Group: g.ID, Semitones: to})
	}
	if ok {
		p.Key = host.Key
	}
}

// retune tunes a print's songs again the way the sheet says.
func (s *Service) retune(doc Document, i int) {
	if doc.KeyMatch != "" {
		rekey(doc, &doc.Prints[i])
		return
	}
	m := maker{p: doc.Prints[i]}
	m.tune(doc, s.m.look)
	doc.Prints[i] = m.p
}

// sitsBest is the shift of at most three semitones that sits best on a key.
func sitsBest(host, key string) float64 {
	want, ok := tonic(host)
	have, ok2 := tonic(key)
	if !ok || !ok2 {
		return 0
	}
	best, low := 0, 99.0
	for s := -3; s <= 3; s++ {
		// how far apart on the circle of fifths
		d := ((have+s-want)%12 + 12) % 12
		f := (d * 7) % 12
		c := float64(min(f, 12-f)) + 0.2*math.Abs(float64(s))
		if c < low {
			best, low = s, c
		}
	}
	return float64(best)
}

// SetKeyMatch makes a song the host and tunes the others to it (Document.KeyMatch
// has the ways). The open print follows now and new prints are made that way.
func (s *Service) SetKeyMatch(doc Document, id, host, how string) (Document, error) {
	if !slices.Contains([]string{"", "close", "exact", "off"}, how) {
		return doc, core.ValidationError("Songs can fit the host's key, match it exactly or stay as they are", nil)
	}
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	doc.HostID, doc.KeyMatch = host, how
	doc.Prints = slices.Clone(doc.Prints)
	s.retune(doc, i)
	doc.Prints[i].Reason = saidShift.ReplaceAllString(doc.Prints[i].Reason, "$1")
	return doc, nil
}

// SetSongKey corrects the key a song was heard in, and retunes it on the open
// print by the difference.
func (s *Service) SetSongKey(doc Document, id, group, key string) (Document, error) {
	if _, ok := tonic(key); !ok {
		return doc, core.ValidationError("That isn't a key", nil)
	}
	k := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	i, err := printIndex(doc, id)
	if err != nil || k < 0 {
		return doc, err
	}
	doc.Groups = slices.Clone(doc.Groups)
	doc.Groups[k].Key = key
	doc.Prints = slices.Clone(doc.Prints)
	s.retune(doc, i)
	return doc, nil
}
