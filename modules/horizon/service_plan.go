package horizon

import (
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
)

// planning gathers what has been heard and grown from the document's sounds.
// A sound that isn't prepared is planned from what the document knows.
func (s *Service) planning(d *Document) Planning {
	with := Planning{Tracks: map[string]*arrange.Track{}}
	if s.m.cfg.Taste != nil {
		with.Taste = s.m.cfg.Taste.Taste()
	}
	work := s.m.cfg.Work
	if work == nil {
		return with
	}
	for _, p := range d.Parts {
		if t, err := work.Tracks().Track(p.Path); err == nil && t != nil {
			with.Tracks[p.ID] = t
		}
		set, err := bloom.Load(work.Cfg.CacheDir, p.Path)
		if err != nil || set == nil {
			continue
		}
		if with.Stages == nil {
			// Unlisted sounds would count as having none.
			with.Stages = map[string][]arrange.Stage{}
			for _, q := range d.Parts {
				with.Stages[q.ID] = arrange.Stages
			}
		}
		with.Stages[p.ID] = slices.DeleteFunc(slices.Clone(arrange.Stages), func(st arrange.Stage) bool { return len(set.Takes(st)) == 0 })
	}
	return with
}

func needSounds(d Document) error {
	if len(d.Parts) == 0 {
		return core.ValidationError("Add some sounds first", nil)
	}
	return nil
}

// Forks are three next stretches from a bar (below 0 = the end): stay, turn
// and leap. Ask again with another seed for three more.
func (s *Service) Forks(d Document, atBar float64, seed int64) ([]Branch, error) {
	if err := needSounds(d); err != nil {
		return nil, err
	}
	if len(wholes(&d)) > 0 {
		return ways(d, atBar, seed, s.heard(&d), s.planning(&d)), nil
	}
	return Forks(d, atBar, seed, s.planning(&d)), nil
}

// ThreeFromHere grows three complete endings from a bar.
func (s *Service) ThreeFromHere(d Document, atBar float64, seed int64) ([]Branch, error) {
	if err := needSounds(d); err != nil {
		return nil, err
	}
	return ThreeEndings(d, atBar, seed, s.planning(&d)), nil
}

// Life grows a piece of so many bars from the sounds using only Bloom.
func (s *Service) Life(d Document, bars float64, seed int64) (Branch, error) {
	if err := needSounds(d); err != nil {
		return Branch{}, err
	}
	out, ok := Life(d, bars, seed, s.planning(&d))
	if !ok {
		return Branch{}, core.ValidationError("These sounds can't play together yet", nil)
	}
	return out, nil
}

// Linger holds the idea at a bar (below 0 = the last) twice as long.
func (s *Service) Linger(d Document, atBar float64, seed int64) (Lingering, error) {
	out, ok := Linger(d, atBar, seed, s.planning(&d))
	if !ok {
		return Lingering{}, core.ValidationError("There's nothing to linger on yet", nil)
	}
	return out, nil
}

// OffersLinger says whether to offer Linger now. Set Lingered once offered.
func (s *Service) OffersLinger(d Document) bool { return ShouldOffer(d, d.Ghosts) }
