package overprint

// The parts of every song, one by one, and how much she likes each. What she
// likes is what new prints are built around; what she can't stand stays away.

import (
	"fmt"
	"math"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/overprint/mash"
)

// Like is how she feels about a stretch of one track.
type Like struct {
	Track string  `json:"track"`
	Bar   float64 `json:"bar"` // in the song's own bars
	Bars  float64 `json:"bars"`
	V     float64 `json:"v"` // -1 never … 0 whatever … 1 love it
}

// never is where a stretch is kept off new prints altogether.
const never = -0.85

// SongParts is one song's parts.
type SongParts struct {
	Group  string       `json:"group"`
	Tracks []TrackParts `json:"tracks"`
}

// TrackParts is one track's.
type TrackParts struct {
	Track string `json:"track"`
	Part  string `json:"part"` // voice | drums | bass | music
	Parts []Part `json:"parts"`
}

// Part is a stretch a print could use.
type Part struct {
	Name string  `json:"name"` // Verse 1, Chorus 2…
	Kind string  `json:"kind"` // verse | chorus | break | intro | outro
	Bar  float64 `json:"bar"`  // the song's own bars
	Bars float64 `json:"bars"`
	From float64 `json:"from"` // seconds into the file
	Sec  float64 `json:"sec"`
	// Wave is how loud it is, 24 steps, 0..1.
	Wave []float32 `json:"wave"`
}

const longestPart = 16

// Parts lists what every heard song has to offer.
func (s *Service) Parts(doc Document) []SongParts {
	out := []SongParts{}
	for _, g := range UsableGroups(doc, s.m.look) {
		song := SongParts{Group: g.ID, Tracks: []TrackParts{}}
		for _, t := range g.Tracks {
			l, err := readLane(doc, t.ID, g.Grid.BPM, s.m.look)
			if err != nil {
				continue
			}
			if x := partsOf(l, t); len(x.Parts) > 0 {
				song.Tracks = append(song.Tracks, x)
			}
		}
		if len(song.Tracks) > 0 {
			slices.SortStableFunc(song.Tracks, func(a, b TrackParts) int { return partRank(a.Part) - partRank(b.Part) })
			out = append(out, song)
		}
	}
	return out
}

func partRank(p string) int { return slices.Index([]string{"voice", "music", "bass", "drums"}, p) }

func partsOf(l *lane, t Track) TrackParts {
	out := TrackParts{Track: t.ID, Part: partOfRole(t.Role), Parts: []Part{}}
	count := map[string]int{}
	name := map[string]string{mash.Verse: "Verse", mash.Chorus: "Chorus", mash.Break: "Break", mash.Intro: "Intro", mash.Outro: "Outro"}
	top := float32(0)
	for _, s := range l.sects {
		if name[s.Kind] == "" {
			continue
		}
		// the number goes by the song, so that Chorus 2 is the same place in every
		// track, whether this one plays in the first or not
		count[s.Kind]++
		pieces := max(1, int(math.Ceil(float64(s.Len)/longestPart-0.25)))
		each := math.Ceil(float64(s.Len) / float64(pieces))
		for k := range pieces {
			bar := float64(s.Bar) + float64(k)*each
			bars := math.Min(each, math.Min(l.length, float64(s.Bar+s.Len))-bar)
			if bars < 1 || l.share(bar, int(bars)) < 0.3 {
				continue
			}
			p := Part{Name: fmt.Sprintf("%s %d", name[s.Kind], count[s.Kind]), Kind: s.Kind, Bar: bar / l.factor, Bars: bars / l.factor, Wave: make([]float32, 24)}
			if s.Kind == mash.Intro || s.Kind == mash.Outro {
				p.Name = name[s.Kind]
			}
			if pieces > 1 {
				p.Name += string(rune('a' + k))
			}
			a, z := tracks.BarMs(l.grid, bar), tracks.BarMs(l.grid, bar+bars)
			p.From, p.Sec = math.Max(0, a)/1000, (z-math.Max(0, a))/1000
			env := l.track.Body.Envelope
			for i := range p.Wave {
				if len(env) == 0 || l.track.DurationMs <= 0 {
					p.Wave[i] = float32(tracks.EnergyAt(l.track, int(bar+bars*float64(i)/24)))
				} else {
					ms := a + (z-a)*(float64(i)+0.5)/24
					p.Wave[i] = float32(env[max(0, min(len(env)-1, int(ms/l.track.DurationMs*float64(len(env)))))])
				}
				top = max(top, p.Wave[i])
			}
			out.Parts = append(out.Parts, p)
		}
	}
	for i := range out.Parts {
		for k := range out.Parts[i].Wave {
			if top > 0 {
				out.Parts[i].Wave[k] /= top
			}
		}
	}
	return out
}

// SetLikes changes how she feels about some stretches; 0 forgets one.
func (s *Service) SetLikes(doc Document, likes []Like) (Document, error) {
	doc.Likes = slices.Clone(doc.Likes)
	for _, l := range likes {
		if math.IsNaN(l.V) || l.Bars <= 0 {
			return doc, core.ValidationError("That isn't a part of a song", nil)
		}
		l.V = math.Max(-1, math.Min(1, l.V))
		doc.Likes = slices.DeleteFunc(doc.Likes, func(x Like) bool {
			return x.Track == l.Track && math.Min(x.Bar+x.Bars, l.Bar+l.Bars)-math.Max(x.Bar, l.Bar) > 0.5*math.Min(x.Bars, l.Bars)
		})
		if l.V != 0 {
			doc.Likes = append(doc.Likes, l)
		}
	}
	return doc, nil
}

// liked is how she feels about [from, from+n) of a lane, in print bars, and
// whether any of it is a never.
func liked(likes []Like, l *lane, from, n float64) (v float64, no bool) {
	for _, x := range likes {
		if x.Track != l.id {
			continue
		}
		over := math.Min((x.Bar+x.Bars)*l.factor, from+n) - math.Max(x.Bar*l.factor, from)
		if over <= 0.25 {
			continue
		}
		v += x.V * over / n
		no = no || x.V <= never && over > 0.5
	}
	return v, no
}

// fond is how she feels about a song's part as a whole: the best of it counts,
// a part with nothing but nevers is out.
func fond(likes []Like, lanes []*lane) (v float64, out bool) {
	if len(likes) == 0 || len(lanes) == 0 {
		return 0, false
	}
	bars, bad := 0.0, 0.0
	for _, l := range lanes {
		playing := 0.0
		for b := 0.0; b < l.length; b++ {
			if l.has(b) {
				playing++
			}
		}
		for _, x := range likes {
			if x.Track == l.id {
				v += x.V * math.Min(1, x.Bars*l.factor/16)
				if x.V <= never {
					bad += x.Bars * l.factor
				}
			}
		}
		bars += playing
	}
	return math.Max(-2, math.Min(2, v)), bars > 0 && bad >= 0.85*bars
}

