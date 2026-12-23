package overprint

import (
	"context"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/taste"
	"toolbox/modules/overprint/angles"
)

// The wall (SPEC "The wall"): nine prints that differ, kept or torn, and the
// drawer where the torn ones go.

// Print states. A print is never thrown away: the family tree needs it and the
// drawer is where some good ideas end up.
const (
	StateHung   = "hung"
	StateKept   = "kept"
	StateTorn   = "torn"
	StateDrawer = "drawer" // taken down to make room, not judged
)

// WallPlaces is how many prints hang at once.
const WallPlaces = 9

// Hanging is what a change to the wall did.
type Hanging struct {
	Doc   Document `json:"doc"`
	Added []string `json:"added"`
}

func (m *Module) taste() plan.Taste {
	if m.cfg.Taste == nil {
		return plan.Neutral{}
	}
	return m.cfg.Taste.Taste()
}

// learn teaches the model about one print.
func (m *Module) learn(doc Document, p Print, e taste.Event) {
	if m.cfg.Taste == nil {
		return
	}
	if v, ok := View(doc, p, m.look); ok {
		// A model that can't be written is no reason to stop the wall.
		_ = m.cfg.Taste.Record(e, v.Features)
	}
}

func onWall(p Print) bool { return p.State == StateHung || p.State == StateKept || p.State == "" }

// pullWall fills the wall: what is kept stays, the rest comes down, and new
// prints go up until there are nine, each as unlike the others as can be found.
// With fill, what already hangs stays up and only the empty places are printed.
func pullWall(doc Document, look Lookup, words PrintOptions, likes plan.Taste, seed int64, fill ...bool) (Document, []string, error) {
	keepHung := len(fill) > 0 && fill[0]
	doc.Prints = slices.Clone(doc.Prints)
	var chosen []plan.Candidate
	usedAngle := map[string]int{}
	usedLayout := map[string]bool{}
	up := 0
	for i, p := range doc.Prints {
		loose := p.State == StateHung || p.State == ""
		if loose && !keepHung {
			doc.Prints[i].State = StateDrawer
		}
		if p.State != StateKept && !(loose && keepHung) {
			continue
		}
		up++
		usedAngle[p.Angle]++
		usedLayout[layoutOf(p.Seed)] = true
		if v, ok := View(doc, p, look); ok {
			chosen = append(chosen, v)
		}
	}
	want := WallPlaces - up
	if want <= 0 {
		return doc, nil, core.ValidationError("The wall is full of keepers", nil).WithHint("Take one down or tear it, then ask again")
	}

	rng := rand.New(rand.NewPCG(uint64(seed), 0x3a11))
	// The angle the sheet asks for gets three places; every other angle one.
	allowed := func(angle string) int {
		if angle == doc.Angle && doc.Angle != angles.Plain {
			return 3
		}
		return 1
	}
	type take struct {
		p Print
		v plan.Candidate
	}
	var takes []take
	var firstErr error
	bare := doc
	bare.Prints = nil
	try := func(angle string, n int) {
		bare.Angle = angle
		for range n {
			o := words
			o.Seed = 1 + rng.Int64N(1<<30)
			p, err := Pull(bare, look, o)
			if err != nil {
				if firstErr == nil {
					firstErr = err
				}
				continue
			}
			if v, ok := View(doc, p, look); ok {
				v.Seed = int64(len(takes))
				takes = append(takes, take{p, v})
			}
		}
	}
	for _, a := range angles.All {
		n := 2
		if a.ID == doc.Angle && a.ID != angles.Plain {
			n = 5
		}
		try(a.ID, n)
	}
	if len(takes) == 0 {
		return doc, nil, firstErr
	}
	var added []string
	taken := make([]bool, len(takes))
	for len(added) < want {
		var pool []plan.Candidate
		// one of each angle first; when those run out, any
		for _, strict := range []bool{true, false} {
			for i, t := range takes {
				if !taken[i] && (!strict || usedAngle[t.p.Angle] < allowed(t.p.Angle)) {
					pool = append(pool, t.v)
				}
			}
			if len(pool) > 0 {
				break
			}
		}
		if len(pool) == 0 {
			break
		}
		got := plan.PickBeside(chosen, pool, 1, likes)
		if len(got) == 0 {
			// every take left is one already up: no more that differ
			break
		}
		k := int(got[0].Seed)
		taken[k] = true
		p := takes[k].p
		for _, l := range rng.Perm(len(layouts)) {
			if name := layouts[l]; !usedLayout[name] {
				p.Seed = seedFor(name, p.Seed)
				usedLayout[name] = true
				break
			}
		}
		p.Outside = got[0].Outside
		p.State = StateHung
		chosen = append(chosen, got[0])
		usedAngle[p.Angle]++
		doc.Prints = append(doc.Prints, p)
		added = append(added, p.ID)
	}
	return doc, added, nil
}

// NineMore takes down what isn't kept and hangs new prints in its place. With
// fill it takes nothing down and only fills the empty places.
func (s *Service) NineMore(doc Document, seed int64, fill bool) (Hanging, error) {
	d, added, err := pullWall(doc, s.m.look, PrintOptions{Words: s.m.words(context.Background())}, s.m.taste(), seed, fill)
	if err != nil {
		return Hanging{Doc: doc}, err
	}
	for _, p := range d.Prints {
		if slices.Contains(added, p.ID) {
			s.m.learn(d, p, taste.Shown)
		}
	}
	return Hanging{Doc: d, Added: added}, nil
}

// Choose keeps, tears, takes down or hangs back a print: "keep", "hang",
// "tear" or "drawer".
func (s *Service) Choose(doc Document, id, what string) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	doc.Prints = slices.Clone(doc.Prints)
	p := doc.Prints[i]
	state := map[string]string{"keep": StateKept, "hang": StateHung, "tear": StateTorn, "drawer": StateDrawer}[what]
	if state == "" {
		return doc, core.ValidationError("A print can be kept, hung, torn or put away", nil)
	}
	if !onWall(p) && (state == StateHung || state == StateKept) {
		up := 0
		for _, x := range doc.Prints {
			if onWall(x) {
				up++
			}
		}
		if up >= WallPlaces && !makeRoom(&doc) {
			return doc, core.ValidationError("The wall is full of keepers", nil).WithHint("Tear or put one away first")
		}
	}
	p = doc.Prints[i]
	switch {
	case state == StateKept && p.State != StateKept:
		s.m.learn(doc, p, taste.Kept)
	case state == StateTorn && p.State != StateTorn:
		s.m.learn(doc, p, taste.Torn)
	}
	doc.Prints[i].State = state
	if state == StateTorn && doc.OpenID == id {
		doc.OpenID = ""
	}
	return doc, nil
}

// makeRoom puts away the print that has hung longest without being kept.
func makeRoom(doc *Document) bool {
	i := slices.IndexFunc(doc.Prints, func(p Print) bool { return p.State == StateHung || p.State == "" })
	if i < 0 {
		return false
	}
	doc.Prints[i].State = StateDrawer
	return true
}

// Reprint makes the print again. Locked layers and blocks stay exactly as they
// are, at the same tempo and in the same key; everything else is pulled anew.
func (s *Service) Reprint(doc Document, id string, seed int64) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	p, err := reprint(doc, s.m.look, doc.Prints[i], PrintOptions{Seed: seed, Words: s.m.words(context.Background())})
	if err != nil {
		return doc, err
	}
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = p
	return doc, nil
}

func reprint(doc Document, look Lookup, was Print, o PrintOptions) (Print, error) {
	d := doc
	d.Angle, d.Finish = was.Angle, was.Finish
	d.Prints = nil
	o.Handshake = was.Handshake
	o.Frozen, o.Lanes = Locked(was)
	if len(o.Frozen) > 0 {
		o.BPM, o.Shifts = was.BPM, was.Shifts
	}
	p, err := Pull(d, look, o)
	if err != nil {
		return Print{}, err
	}
	name := was.Name
	// A new pull may give the singing to the other song: a title that says who
	// is over whom mustn't then say it backwards.
	if x, y, ok := strings.Cut(p.Name, " over "); ok && strings.HasPrefix(was.Name, y+" over "+x) {
		name = p.Name
	}
	p.ID, p.Name, p.Parents, p.State, p.Locked = was.ID, name, was.Parents, was.State, was.Locked
	p.Seed = seedFor(layoutOf(was.Seed), o.Seed)
	return p, nil
}
