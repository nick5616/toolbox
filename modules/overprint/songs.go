package overprint

// Songs within a sheet: a print can be a whole set. Each song starts at a
// section; the next one can carry on with whoever is still playing and bring
// somebody new, so A and B meet C half way, and B and C go on to meet D.

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/modules/overprint/mash"
)

// SongSpan is a song of a print and where it runs.
type SongSpan struct {
	PrintSong
	Bar  float64 `json:"bar"`
	Bars float64 `json:"bars"`
	// Groups are the sheet's songs heard in it, most first.
	Groups []string `json:"groups"`
}

// songsOf are a print's songs in order. A print nobody has divided is one.
func songsOf(doc Document, p Print) []SongSpan {
	end := math.Max(p.Bars, endOfPrint(p))
	var out []SongSpan
	for _, x := range p.Songs {
		if i := slices.IndexFunc(p.Sections, func(s arrange.Section) bool { return s.ID == x.Section }); i >= 0 {
			out = append(out, SongSpan{PrintSong: x, Bar: p.Sections[i].Bar})
		}
	}
	slices.SortStableFunc(out, func(a, b SongSpan) int { return int(math.Copysign(1, a.Bar-b.Bar)) })
	if len(out) == 0 || out[0].Bar > eps {
		first := SongSpan{PrintSong: PrintSong{ID: "first"}}
		if len(p.Sections) > 0 {
			first.Section = p.Sections[0].ID
		}
		out = append([]SongSpan{first}, out...)
	}
	for i := range out {
		z := end
		if i+1 < len(out) {
			z = out[i+1].Bar
		}
		out[i].Bars = z - out[i].Bar
		out[i].Groups = groupsIn(doc, p, out[i].Bar, z)
		if out[i].Name == "" {
			out[i].Name = songTitle(doc, out[i].Groups)
		}
	}
	return out
}

// groupsIn are the sheet's songs playing between two bars, most first.
func groupsIn(doc Document, p Print, from, to float64) []string {
	much := map[string]float64{}
	ids := []string{}
	for _, g := range doc.Groups {
		for _, b := range p.Blocks {
			if !b.Muted && g.has(b.Source) {
				much[g.ID] += shared(b, from, to)
			}
		}
		if much[g.ID] > 0.5 {
			ids = append(ids, g.ID)
		}
	}
	slices.SortStableFunc(ids, func(a, b string) int { return int(math.Copysign(1, much[b]-much[a])) })
	return ids
}

func songTitle(doc Document, groups []string) string {
	nick := nicknames(doc)
	var names []string
	for _, g := range groups[:min(3, len(groups))] {
		names = append(names, nick[g])
	}
	if len(names) == 0 {
		return "Untitled"
	}
	if len(groups) > 3 {
		names = append(names, "more")
	}
	return strings.Join(names, " + ")
}

// Songs are a print's songs and where they run.
func (s *Service) Songs(doc Document, id string) ([]SongSpan, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	return songsOf(doc, doc.Prints[i]), nil
}

// NextSongAsk is the song that comes after one.
type NextSongAsk struct {
	// After is a section of the song it follows ("" = the last one).
	After string `json:"after"`
	// Keep are the sheet's songs that carry on, Bring the ones that join; none
	// to bring = the least used that fits.
	Keep    []string `json:"keep"`
	Bring   []string `json:"bring"`
	Minutes float64  `json:"minutes"`
	// BPM is its tempo (0 = as before), Host whose key it is in ("" = as before).
	BPM  float64 `json:"bpm"`
	Host string  `json:"host"`
	Seed int64   `json:"seed"`
}

// NextSongOffer is what the next song would be if nothing is changed.
type NextSongOffer struct {
	Playing []string `json:"playing"` // still playing at the end, most first
	Bring   []string `json:"bring"`   // the rest of the sheet, best fit first
	Minutes float64  `json:"minutes"`
}

// OfferSong says who is still playing where a song ends, and who would fit next.
func (s *Service) OfferSong(doc Document, id, after string) (NextSongOffer, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return NextSongOffer{}, err
	}
	return offerSong(doc, doc.Prints[i], after, s.m.look), nil
}

func songAfter(doc Document, p Print, after string) SongSpan {
	songs := songsOf(doc, p)
	at := songs[len(songs)-1]
	if i := slices.IndexFunc(p.Sections, func(x arrange.Section) bool { return x.ID == after }); i >= 0 {
		for _, x := range songs {
			if p.Sections[i].Bar >= x.Bar-eps {
				at = x
			}
		}
	}
	return at
}

func offerSong(doc Document, p Print, after string, look Lookup) NextSongOffer {
	x := songAfter(doc, p, after)
	end := x.Bar + x.Bars
	out := NextSongOffer{Playing: groupsIn(doc, p, math.Max(x.Bar, end-16), end), Bring: []string{}, Minutes: 3}
	songs := songLanes(doc, look, p.BPM)
	if len(out.Playing) > 2 {
		out.Playing = out.Playing[:2]
	}
	used := map[string]bool{}
	for _, b := range p.Blocks {
		if g, ok := songWith(doc, b.Source); ok {
			used[g] = true
		}
	}
	host := 0
	for i, y := range songs {
		if len(out.Playing) > 0 && y.g.ID == out.Playing[0] {
			host = i
		}
	}
	if len(songs) == 0 {
		return out
	}
	// the nearest in tempo and key first, but one nobody has heard yet before one
	// they have
	order := walk(songs, p.BPM, host)
	for _, fresh := range []bool{true, false} {
		for _, y := range order {
			if !slices.Contains(out.Playing, y.g.ID) && used[y.g.ID] != fresh {
				out.Bring = append(out.Bring, y.g.ID)
			}
		}
	}
	return out
}

func songWith(doc Document, source string) (string, bool) {
	for _, g := range doc.Groups {
		if g.has(source) {
			return g.ID, true
		}
	}
	return "", false
}

// NextSong lays the next song of a set, joined to the one before.
func (s *Service) NextSong(doc Document, id string, ask NextSongAsk) (Idea, error) {
	return nextSong(doc, id, ask, s.m.look)
}

func nextSong(doc Document, id string, ask NextSongAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, ask.Seed)
	if err != nil {
		return none, err
	}
	p := ready(b)
	before := songAfter(doc, p, ask.After)
	at := before.Bar + before.Bars
	if ask.Minutes <= 0 {
		ask.Minutes = 3
	}
	bpm := p.BPM
	if ask.BPM > 0 {
		if ask.BPM < slowest || ask.BPM > fastest {
			return none, core.ValidationError(fmt.Sprintf("Between %.0f and %.0f BPM", slowest, fastest), nil)
		}
		bpm = ask.BPM
	}
	bars := math.Max(32, math.Round(ask.Minutes*bpm/4/8)*8)
	if seconds(p)/60+bars*4/bpm > MaxMinutes+0.5 {
		return none, core.ValidationError("A print runs an hour at most", nil)
	}
	offer := offerSong(doc, p, ask.After, look)
	keep, bring := ask.Keep, ask.Bring
	if len(keep)+len(bring) == 0 {
		keep = offer.Playing
	}
	if len(bring) == 0 && len(keep) < 3 && len(offer.Bring) > 0 {
		bring = offer.Bring[:1]
	}
	all := songLanes(doc, look, p.BPM)
	var order []*setSong
	for _, g := range append(slices.Clone(keep), bring...) {
		if k := slices.IndexFunc(all, func(x *setSong) bool { return x.g.ID == g }); k >= 0 && !slices.Contains(order, all[k]) {
			order = append(order, all[k])
		}
	}
	if len(order) == 0 {
		return none, core.ValidationError("Choose at least one song that has been listened to", nil)
	}
	// it is a song of its own: it ends like one, unless another follows
	rec := more(doc, look, p, order, order, at, int(bars), true, p.Recipe.or(doc.Recipe.or(Plain)), ask.Seed)
	if len(rec.Sections) == 0 {
		return none, mash.ErrNothing
	}
	last := at >= endOfPrint(p)-eps
	if last {
		for k := range p.Blocks { // what was the ending goes on now
			if x := &p.Blocks[k]; x.Bar+x.Bars >= at-0.5 && x.FadeOut > 0.5 {
				x.FadeOut = 0.05
			}
		}
		p.Bars = at + bars
		if z := rec.Sections[len(rec.Sections)-1]; z.Bar+z.Bars < p.Bars {
			p.Bars = z.Bar + z.Bars
		}
	} else {
		openGap(&p, at, bars)
	}
	keyed(doc, &p, order)
	if len(p.Songs) == 0 { // the print until now becomes the first song
		p.Songs = []PrintSong{{ID: newID("o"), Name: before.Name, Section: p.Sections[0].ID}}
	} else {
		p.Songs = slices.Clone(p.Songs)
	}
	name := songTitle(doc, append(slices.Clone(keep), bring...))
	p.Songs = append(p.Songs, PrintSong{ID: newID("o"), Name: name, Section: rec.Sections[0].ID})
	p.Blocks = append(p.Blocks, rec.Blocks...)
	p.Sections = append(p.Sections, rec.Sections...)
	slices.SortStableFunc(p.Sections, func(x, y arrange.Section) int { return int(math.Copysign(1, x.Bar-y.Bar)) })
	if bpm != p.BPM || ask.Host != "" {
		for _, x := range rec.Sections {
			t := Tune{Section: x.ID, Host: ask.Host}
			if bpm != p.BPM {
				t.BPM = bpm
			}
			p = withTune(p, t)
		}
	}
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = p
	ids, _, _ := changed(nil, rec.Blocks)
	said := fmt.Sprintf("Next song: %s, %.0f minutes from bar %.0f", name, math.Max(1, math.Round(bars*4/bpm)), at+1)
	// the two songs meet over eight bars instead of at a line
	if k := slices.IndexFunc(p.Sections, func(x arrange.Section) bool { return x.ID == rec.Sections[0].ID }); k > 0 {
		if got, err := blend(doc, id, BlendAsk{Section: p.Sections[k-1].ID, Inside: true, Bars: 8}, look); err == nil {
			p = got.Doc.Prints[i]
		}
	}
	return idea(doc, i, p, made{said: said, touched: ids, from: at, bars: bars}), nil
}

// songPrint is one song of a print as a print of its own.
func songPrint(doc Document, p Print, song string) (Print, bool) {
	all := songsOf(doc, p)
	i := slices.IndexFunc(all, func(x SongSpan) bool { return x.ID == song })
	if i < 0 {
		return p, false
	}
	x := all[i]
	q := p
	q.Songs, q.Name, q.Bars = nil, x.Name, x.Bars
	q.Sections, q.Blocks = []arrange.Section{}, []arrange.Block{}
	for _, s := range p.Sections {
		if s.Bar >= x.Bar-eps && s.Bar < x.Bar+x.Bars-eps {
			s.Bar -= x.Bar
			q.Sections = append(q.Sections, s)
		}
	}
	for _, b := range cutAt(cutAt(p.Blocks, x.Bar), x.Bar+x.Bars) {
		if b.Bar >= x.Bar-1e-6 && b.Bar < x.Bar+x.Bars-1e-6 {
			b.Bar = math.Max(0, b.Bar-x.Bar)
			q.Blocks = append(q.Blocks, b)
		}
	}
	q.BestBar = math.Max(0, math.Min(x.Bars-1, p.BestBar-x.Bar))
	return q, true
}

// ExportSongs queues each song of a print as a file of its own, numbered in the
// order they play; song picks one ("" = all of them).
func (s *Service) ExportSongs(doc Document, id, name, song string, c ExportChoices) ([]core.Job, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	out := []core.Job{}
	for n, x := range songsOf(doc, doc.Prints[i]) {
		if song != "" && x.ID != song {
			continue
		}
		p, ok := songPrint(doc, doc.Prints[i], x.ID)
		if !ok || len(p.Blocks) == 0 {
			continue
		}
		one := doc
		one.Prints, one.OpenID = []Print{p}, p.ID
		var inputs []string
		for _, src := range BuildScore(one, p, s.m.look).Score.Sources {
			if !slices.Contains(inputs, src.Path) {
				inputs = append(inputs, src.Path)
			}
		}
		title := x.Name
		if song == "" {
			title = fmt.Sprintf("%s %02d %s", name, n+1, x.Name)
		}
		raw, err := json.Marshal(Options{Action: "export", Name: title, Doc: &one, Print: p.ID, Export: &c})
		if err != nil {
			return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
		}
		jobs, err := s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
		if err != nil {
			return out, err
		}
		out = append(out, jobs...)
	}
	if len(out) == 0 {
		return nil, core.ValidationError("There's nothing on this print to export", nil)
	}
	return out, nil
}

// trackList is what an export's sheet says about a set: its songs, and who
// leads each section.
func trackList(doc Document, p Print) ([]export.SheetSong, map[string]string) {
	name := func(id string) string {
		if i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == id }); i >= 0 {
			return doc.Groups[i].Name
		}
		return ""
	}
	songs := []export.SheetSong{}
	for _, s := range songsOf(doc, p) {
		var with []string
		for _, id := range s.Groups {
			with = append(with, name(id))
		}
		songs = append(songs, export.SheetSong{Name: s.Name, Bar: s.Bar, With: strings.Join(with, ", ")})
	}
	hosts := map[string]string{}
	for _, t := range p.Tunes {
		if t.Host != "" {
			hosts[t.Section] = name(t.Host)
		}
	}
	return songs, hosts
}
