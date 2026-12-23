package dares

import (
	"fmt"
	"math"
	"slices"

	"toolbox/core/arrange"
)

// The deck. Each card names real parts and real bars. None of them is advice:
// each one is already done by the time it's read.

const (
	drums = arrange.RoleDrums
	bass  = arrange.RoleBass
	lead  = arrange.RoleLead
	voice = arrange.RoleLeadVocal
	choir = arrange.RoleBackingVocal
	music = arrange.RoleMusic
	pad   = arrange.RoleTexture
)

// tune is the part that carries the tune; body is whatever holds the song up.
func (s *sheet) tune() (string, bool) { return s.byRole(voice, lead, choir, music) }
func (s *sheet) bed() (string, bool)  { return s.byRole(music, pad, arrange.RoleInstrumental, lead) }
func (s *sheet) kit() (string, bool)  { return s.byRole(drums) }
func (s *sheet) low() (string, bool)  { return s.byRole(bass) }

func (s *sheet) others(not ...string) []string {
	var out []string
	for _, id := range s.playing(0, s.bars) {
		if !slices.Contains(not, id) {
			out = append(out, id)
		}
	}
	return out
}

// half is the middle of the song, on a phrase line.
func (s *sheet) half() float64 { return math.Max(4, phrase(s.bars/2)) }

// last is the final n bars.
func (s *sheet) last(n float64) (float64, float64) {
	return math.Max(0, s.bars-n), s.bars
}

// entry is the first bar a part is heard.
func (s *sheet) entry(id string) float64 {
	at := s.bars
	for i := range s.blocks {
		b := &s.blocks[i]
		if b.Source == id && heard(b) {
			at = math.Min(at, b.Bar)
		}
	}
	return at
}

// block is the stretch of a part heard at a bar.
func (s *sheet) block(id string, bar float64) *arrange.Block {
	for i := range s.blocks {
		b := &s.blocks[i]
		if b.Source == id && heard(b) && bar >= b.Bar-eps && bar < b.Bar+b.Bars-eps {
			return b
		}
	}
	return nil
}

// busiestFor is where a part is most worth doing something to: 8 bars (or n)
// that it plays in, as heavy as can be.
func (s *sheet) spot(id string, n float64) (float64, bool) {
	n = math.Min(n, s.bars)
	at, top := -1.0, -1.0
	for a := 0.0; a+n <= s.bars+eps; a += 4 {
		if s.covered(id, a, a+n) < n-0.5 {
			continue
		}
		if w := s.weight(a, a+n); w > top+eps {
			at, top = a, w
		}
	}
	return at, at >= 0
}

var deck = []Dare{
	{"drums-out-best", func(s *sheet) bool {
		d, ok := s.kit()
		a, z := s.best(8)
		if !ok || s.covered(d, a, z) < 2 || len(s.playing(a, z)) < 2 || !s.cut(a, z, d) {
			return false
		}
		s.fit = 0.9
		return s.say(a-4, fmt.Sprintf("Take %s out of the best part.", s.name(d)), fmt.Sprintf("Gone for %s. Let everyone else notice.", where(a, z)))
	}},
	{"goodbye", func(s *sheet) bool {
		at := s.half()
		for _, id := range s.ranked() {
			if s.covered(id, 0, at) < 4 || s.covered(id, at, s.bars) < 4 || len(s.loops()) < 3 || s.part(id).Role == drums {
				continue
			}
			s.cut(at, s.bars, id)
			s.fit = 0.7
			return s.say(at-4, fmt.Sprintf("Say goodbye to %s halfway through and never bring it back.", s.name(id)), fmt.Sprintf("It was last seen at bar %g.", at))
		}
		return false
	}},
	{"quiet-first", func(s *sheet) bool {
		r := s.ranked()
		if len(r) < 2 {
			return false
		}
		q := r[0]
		a, ok := s.spot(q, 4)
		if !ok {
			return false
		}
		top := s.loud(r[len(r)-1])
		up := math.Max(2, math.Min(9, top-s.loud(q)))
		s.edit(a, a+4, gain(up), q)
		s.edit(a, a+4, gain(-9), s.others(q)...)
		s.fit = math.Min(1, 0.4+(top-s.loud(q))/12)
		return s.say(a-4, fmt.Sprintf("Let %s, the quietest thing here, be the loudest for four bars.", s.name(q)), "Everybody else, inside voices. "+where(a, a+4)+".")
	}},
	{"swap-jobs", func(s *sheet) bool {
		b, ok1 := s.low()
		l, ok2 := s.byRole(lead, voice, music)
		if !ok1 || !ok2 {
			return false
		}
		a, z := s.best(16)
		x := s.edit(a, z, func(k *arrange.Block) { k.Shift += 12; k.GainDB -= 3 }, b)
		y := s.edit(a, z, func(k *arrange.Block) { k.Shift -= 12 }, l)
		if !x || !y {
			return false
		}
		s.fit = 0.55
		return s.say(a-4, fmt.Sprintf("Swap the jobs of %s and %s.", s.name(b), s.name(l)), "One goes up an octave, one goes down. Neither applied for this. "+where(a, z)+".")
	}},
	{"start-at-end", func(s *sheet) bool {
		if s.bars < 24 {
			return false
		}
		n := 4.0
		if s.bars >= 64 {
			n = 8
		}
		copies := s.lift(s.bars-n, s.bars, 0)
		if len(copies) == 0 {
			return false
		}
		s.open(0, n)
		s.blocks = append(s.blocks, copies...)
		s.fit = 0.45
		return s.say(0, "Start at the ending.", fmt.Sprintf("The last %g bars now also come first. The song has read ahead.", n))
	}},
	{"least-liked", func(s *sheet) bool {
		r, ok := s.rarest()
		if !ok || len(s.loops()) < 3 {
			return false
		}
		at := s.half()
		if s.block(r, at) == nil {
			s.cut(at, at+8, r)
			s.place(r, at, math.Min(8, s.bars-at), 0)
		}
		s.cut(at, at+8, s.others(r)...)
		s.fit = 0.6
		return s.say(at-4, fmt.Sprintf("Stop everything except %s, the one you've been hiding.", s.name(r)), "Now it has eight bars to earn its place.")
	}},
	{"one-hit-opening", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || s.bars < 16 {
			return false
		}
		s.open(0, 2)
		b := s.place(t, 0, 2, 0)
		b.Stage = arrange.StageSeed
		s.fit = 0.5
		return s.say(0, fmt.Sprintf("Open on one note of %s, then make them wait.", s.name(t)), "Two bars. Count them. It's longer than you think.")
	}},
	{"the-hole", func(s *sheet) bool {
		a, _ := s.best(8)
		if a < 4 {
			return false
		}
		did := false
		for _, id := range s.playing(a-1, a) {
			if b := s.block(id, a-0.5); b != nil {
				s.move(b, arrange.MoveDropOut, a-0.25-b.Bar, 0.25, 1, nil)
				did = true
			}
		}
		if !did {
			return false
		}
		s.fit = 0.85
		return s.say(a-4, "Cut one beat of nothing right before the biggest bar.", fmt.Sprintf("Right before bar %g. Silence is the loudest thing you own.", a+1))
	}},
	{"tripped", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok {
			return false
		}
		if !s.edit(a+7, a+8, func(b *arrange.Block) { b.Speed = 0.5 }, t) {
			return false
		}
		return s.say(a+3, fmt.Sprintf("One bar of %s at half speed, as if it tripped.", s.name(t)), fmt.Sprintf("Bar %g. It gets up immediately and pretends nothing happened.", a+8))
	}},
	{"late-for-something", func(s *sheet) bool {
		t, ok := s.byRole(music, lead, pad)
		a, _ := s.best(8)
		if !ok || a < 8 || !s.edit(a-4, a, func(b *arrange.Block) { b.Speed = 2 }, t) {
			return false
		}
		s.fit = 0.4
		return s.say(a-8, fmt.Sprintf("%s runs at double speed into the big part.", s.name(t)), "Nobody asked it to hurry.")
	}},
	{"backwards-entrance", func(s *sheet) bool {
		for _, id := range s.ranked() {
			e := s.entry(id)
			if e < 4 || e > s.bars-4 {
				continue
			}
			if !s.edit(e, e+2, func(b *arrange.Block) { b.Reverse = true }, id) {
				continue
			}
			s.fit = 0.75
			return s.say(e-4, fmt.Sprintf("%s arrives backwards.", s.name(id)), fmt.Sprintf("Two bars walking in heel first at bar %g, then it turns round.", e+1))
		}
		return false
	}},
	{"leaves-early", func(s *sheet) bool {
		a, _ := s.best(8)
		if a < 4 {
			return false
		}
		for _, id := range s.ranked() {
			if s.covered(id, a-1, a) < 0.9 || s.covered(id, a, a+1) < 0.9 || len(s.playing(a-1, a)) < 2 || s.part(id).Role == bass {
				continue
			}
			s.cut(a-1, a, id)
			return s.say(a-4, fmt.Sprintf("%s leaves one bar before the change.", s.name(id)), "Rude. Effective.")
		}
		return false
	}},
	{"missed-cue", func(s *sheet) bool {
		for _, id := range s.ranked() {
			e := s.entry(id)
			if e < 4 || s.covered(id, e, e+8) < 6 {
				continue
			}
			s.cut(e, e+2, id)
			s.fit = 0.65
			return s.say(e-4, fmt.Sprintf("%s misses its own entrance by two bars.", s.name(id)), "Leave the gap. It's doing more than the part was.")
		}
		return false
	}},
	{"echo-exit", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok {
			return false
		}
		a, _ := s.best(8)
		at := math.Max(4, a)
		b := s.block(t, at-0.5)
		if b == nil {
			b = s.block(t, s.bars/2)
			if b == nil {
				return false
			}
			at = math.Min(b.Bar+b.Bars, phrase(s.bars/2)+4)
		}
		x := at - b.Bar
		if x < 1 {
			return false
		}
		s.move(b, arrange.MoveEchoOut, x-1, 1, 0.9, nil)
		s.cut(at, at+2, t)
		return s.say(at-4, fmt.Sprintf("%s doesn't stop, it echoes off the cliff.", s.name(t)), "Its last beat keeps bouncing while it's already gone.")
	}},
	{"dying-cassette", func(s *sheet) bool {
		at := s.half()
		did := false
		for _, id := range s.playing(at-1, at) {
			if b := s.block(id, at-0.5); b != nil && !s.part(id).LeaveAs {
				s.move(b, arrange.MoveTapeStop, at-1-b.Bar, 1, 1, nil)
				did = true
			}
		}
		if !did {
			return false
		}
		s.fit = 0.45
		return s.say(at-4, "Let the whole song wind down like a dying cassette, then carry on.", fmt.Sprintf("Bar %g. Somebody blows the dust out and presses play.", at))
	}},
	{"door-handle", func(s *sheet) bool {
		for _, id := range s.ranked() {
			e := s.entry(id)
			if e < 4 || s.part(id).LeaveAs {
				continue
			}
			b := s.block(id, e)
			if b == nil {
				continue
			}
			s.move(b, arrange.MoveStutter, e-b.Bar, 1, 1, map[string]float64{"div": 16})
			s.fit = 0.6
			return s.say(e-4, fmt.Sprintf("%s rattles the door handle before coming in.", s.name(id)), "A bar of stutter at its entrance. Somebody let it in.")
		}
		return false
	}},
	{"take-turns", func(s *sheet) bool {
		t, ok1 := s.tune()
		o, ok2 := s.byRole(music, lead, pad)
		if !ok1 || !ok2 || t == o {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok || s.covered(o, a, a+8) < 6 || s.part(t).LeaveAs || s.part(o).LeaveAs {
			return false
		}
		x := s.edit(a, a+8, func(b *arrange.Block) {
			s.move(b, arrange.MoveCallResponse, 0, b.Bars, 1, map[string]float64{"phase": 0})
		}, t)
		y := s.edit(a, a+8, func(b *arrange.Block) {
			s.move(b, arrange.MoveCallResponse, 0, b.Bars, 1, map[string]float64{"phase": 1})
		}, o)
		if !x || !y {
			return false
		}
		return s.say(a-4, fmt.Sprintf("%s and %s stop talking over each other.", s.name(t), s.name(o)), "One bar each, like polite people. "+where(a, a+8)+".")
	}},
	{"tunnel", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || len(s.loops()) < 3 {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok {
			return false
		}
		if !s.edit(a, a+8, dial(2), s.others(t)...) {
			return false
		}
		s.fit = 0.7
		return s.say(a-4, fmt.Sprintf("Send everyone except %s through a tunnel.", s.name(t)), "Eight bars narrow and dark, "+where(a, a+8)+". Then daylight.")
	}},
	{"old-photograph", func(s *sheet) bool {
		t, ok := s.tune()
		a, z := s.last(8)
		if !ok || s.covered(t, 0, a) < 8 {
			return false
		}
		if s.covered(t, a, z) < 2 {
			s.cut(a, z, t)
			s.place(t, a, z-a, 0)
		}
		if !s.edit(a, z, stage(arrange.StagePressed), t) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Bring %s back at the end as an old photograph of itself.", s.name(t)), "Flat, small and fond.")
	}},
	{"only-its-shadow", func(s *sheet) bool {
		id, ok := s.bed()
		if !ok {
			return false
		}
		a, z := s.thinnest(8)
		if s.covered(id, a, z) < 4 {
			a, ok = s.spot(id, 8)
			if !ok {
				return false
			}
			z = a + 8
		}
		if !s.edit(a, z, stage(arrange.StageRoots), id) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Leave only the shadow of %s.", s.name(id)), "Room and low end, "+where(a, z)+". The thing itself stepped out.")
	}},
	{"one-note", func(s *sheet) bool {
		t, ok := s.bed()
		if !ok {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok {
			return false
		}
		if !s.edit(a, a+8, stage(arrange.StageSeed), t) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Strip %s to a single note and let the silence play the rest.", s.name(t)), where(a, a+8)+". Resist filling it.")
	}},
	{"out-of-hand", func(s *sheet) bool {
		t, ok := s.byRole(lead, music, drums)
		a, z := s.last(8)
		if !ok || s.covered(t, a, z) < 4 || !s.edit(a, z, dial(4), t) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Let %s get completely out of hand at the end.", s.name(t)), "Do not intervene.")
	}},
	{"falls-apart", func(s *sheet) bool {
		a, z := s.last(4)
		for _, id := range s.ranked() {
			if s.covered(id, a, z) < 2 || !s.edit(a, z, stage(arrange.StageGoneToSeed), id) {
				continue
			}
			return s.say(a-4, fmt.Sprintf("%s falls apart in the last four bars and nobody helps.", s.name(id)), "Scattered pieces, some of them backwards.")
		}
		return false
	}},
	{"inhale", func(s *sheet) bool {
		a, _ := s.best(8)
		if a < 8 || !s.edit(a-4, a, dial(2)) {
			return false
		}
		s.fit = 0.75
		return s.say(a-8, "Everybody holds their breath for four bars.", fmt.Sprintf("Shut right in, then all out at once on bar %g.", a+1))
	}},
	{"quietly-loud", func(s *sheet) bool {
		a, z := s.best(8)
		if !s.edit(a, z, gain(-7)) || !s.edit(a, z, dial(2)) {
			return false
		}
		s.fit = 0.4
		return s.say(a-4, "Play the biggest part quietly.", "Quietly loud. They'll lean in, "+where(a, z)+".")
	}},
	{"spoiler", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || s.entry(t) < 8 {
			return false
		}
		b := s.place(t, 0, 2, 0)
		b.FadeOut = 0.5
		s.fit = 0.8
		return s.say(0, fmt.Sprintf("Give away %s in the first two bars.", s.name(t)), "Spoil the ending, then act like you didn't.")
	}},
	{"nobody-will-notice", func(s *sheet) bool {
		if s.bars < 32 {
			return false
		}
		a, z := s.thinnest(8)
		s.shut(a, z)
		s.fit = 0.65
		return s.say(a-4, "Delete eight bars from the flattest stretch.", fmt.Sprintf("Bars %g to %g are gone. Nobody will notice except you.", a+1, z))
	}},
	{"longer-than-polite", func(s *sheet) bool {
		a, z := s.best(4)
		if s.bars > 500 {
			return false
		}
		copies := s.lift(a, z, z)
		if len(copies) == 0 {
			return false
		}
		s.open(z, z-a)
		s.blocks = append(s.blocks, copies...)
		return s.say(a-4, "Stay on the best four bars twice as long.", "Longer than feels polite. "+where(a, z)+", again.")
	}},
	{"trade-places", func(s *sheet) bool {
		if s.bars < 32 {
			return false
		}
		n := phrase(s.bars / 4)
		n = math.Min(16, math.Max(8, n))
		a, c := n, s.bars-2*n
		if c < a+n || (math.Abs(s.weight(a, a+n)-s.weight(c, c+n)) < 0.05) {
			return false
		}
		x, y := s.lift(a, a+n, c), s.lift(c, c+n, a)
		s.cut(a, a+n)
		s.cut(c, c+n)
		s.blocks = append(append(s.blocks, x...), y...)
		return s.say(a-4, fmt.Sprintf("Trade %s with %s.", where(a, a+n), where(c, c+n)), "Tell no one. See which one they think came first.")
	}},
	{"make-them-wait", func(s *sheet) bool {
		b, ok := s.low()
		a, _ := s.best(8)
		if !ok || a < 8 || s.covered(b, 0, a) < 4 || !s.cut(0, a, b) {
			return false
		}
		s.fit = 0.7
		return s.say(a-4, fmt.Sprintf("Make %s wait for the big part.", s.name(b)), fmt.Sprintf("No low end until bar %g. Then the floor turns up.", a+1))
	}},
	{"half-time", func(s *sheet) bool {
		d, ok := s.kit()
		a, _ := s.best(8)
		if !ok || a < 8 || s.covered(d, a-8, a) < 6 || !s.edit(a-8, a, func(b *arrange.Block) { b.Speed = 0.5 }, d) {
			return false
		}
		return s.say(a-12, fmt.Sprintf("%s gets stuck in traffic on the way to the big part.", s.name(d)), "Half speed for eight bars. Then the road clears.")
	}},
	{"who-is-that", func(s *sheet) bool {
		t, ok := s.byRole(lead, music)
		if !ok {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok || !s.edit(a, a+8, func(b *arrange.Block) { b.Shift -= 12 }, t) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Drop %s an octave and see who it turns into.", s.name(t)), where(a, a+8)+". It has a beard now.")
	}},
	{"helium-encore", func(s *sheet) bool {
		t, ok := s.byRole(lead, music)
		a, z := s.last(8)
		if !ok || s.covered(t, a, z) < 4 || !s.edit(a, z, func(b *arrange.Block) { b.Shift += 12 }, t) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Send %s up an octave for the last eight bars.", s.name(t)), "An encore nobody requested, on helium.")
	}},
	{"wrong-order", func(s *sheet) bool {
		t, ok := s.byRole(drums, lead, music)
		if !ok || s.part(t).LeaveAs {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok || !s.edit(a+4, a+8, func(b *arrange.Block) { s.move(b, arrange.MoveChop, 0, b.Bars, 0.8, map[string]float64{"div": 8}) }, t) {
			return false
		}
		return s.say(a, fmt.Sprintf("Cut %s into eighths and deal them back in the wrong order.", s.name(t)), "Shuffled, "+where(a+4, a+8)+". Keep a straight face.")
	}},
	{"picket-fence", func(s *sheet) bool {
		t, ok := s.bed()
		if !ok || s.part(t).LeaveAs {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok || !s.edit(a+4, a+8, func(b *arrange.Block) { s.move(b, arrange.MoveGate, 0, b.Bars, 1, map[string]float64{"div": 16}) }, t) {
			return false
		}
		return s.say(a, fmt.Sprintf("Put %s behind a picket fence.", s.name(t)), "Gated in sixteenths, "+where(a+4, a+8)+".")
	}},
	{"alone-first", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || s.bars < 24 {
			return false
		}
		if s.covered(t, 0, 8) < 7 {
			s.cut(0, 8, t)
			s.place(t, 0, 8, 0)
		}
		if len(s.playing(0, 8)) < 2 || !s.cut(0, 8, s.others(t)...) {
			return false
		}
		s.fit = 0.6
		return s.say(0, fmt.Sprintf("Open on %s alone.", s.name(t)), "Eight bars. No apologies.")
	}},
	{"one-at-a-time", func(s *sheet) bool {
		r := s.ranked()
		if len(r) < 3 || s.bars < float64(4*len(r))+8 {
			return false
		}
		did := false
		for i, id := range r {
			if i > 0 {
				did = s.cut(0, float64(4*i), id) || did
			}
			if s.covered(r[0], 0, float64(4*len(r))) < 2 {
				s.place(r[0], 0, float64(4*len(r)), 0)
				did = true
			}
		}
		if !did {
			return false
		}
		return s.say(0, "Bring everyone in one at a time, shyest first.", fmt.Sprintf("Four bars apart. %s goes first, %s makes an entrance.", s.name(r[0]), s.name(r[len(r)-1])))
	}},
	{"no-intro", func(s *sheet) bool {
		r := s.loops()
		if len(r) < 2 {
			return false
		}
		did := false
		for _, id := range r {
			if e := s.entry(id); e >= 4 && e <= s.bars {
				s.place(id, 0, math.Min(4, e), 0)
				did = true
			}
		}
		if !did {
			return false
		}
		s.fit = 0.55
		return s.say(0, "No intro. Everything from bar one.", "Walk in already talking.")
	}},
	{"floor-gives-way", func(s *sheet) bool {
		d, ok := s.kit()
		if !ok || s.bars < 16 {
			return false
		}
		did := false
		for at := s.half() + 6; at+2 <= s.bars+eps; at += 8 {
			did = s.cut(at, at+2, d) || did
		}
		if !did {
			return false
		}
		return s.say(s.half()+2, fmt.Sprintf("Pull the rug: %s vanishes for two bars in every eight, second half.", s.name(d)), "Nobody gets to relax again.")
	}},
	{"sharp-breath", func(s *sheet) bool {
		t, ok := s.byRole(lead, music, pad, voice)
		a, _ := s.best(8)
		if !ok || a < 2 || s.part(t).LeaveAs {
			return false
		}
		b := s.block(t, a)
		if b == nil {
			return false
		}
		s.move(b, arrange.MoveReverseTail, a-b.Bar, 1, 0.9, nil)
		s.fit = 0.7
		return s.say(a-4, fmt.Sprintf("Take a sharp backwards breath of %s into the big part.", s.name(t)), fmt.Sprintf("It arrives just before bar %g does.", a+1))
	}},
	{"last-one-standing", func(s *sheet) bool {
		r := s.ranked()
		if len(r) < 3 || s.bars < 32 {
			return false
		}
		keep, ok := s.tune()
		if !ok {
			keep = r[0]
		}
		rest := s.others(keep)
		step := 4.0
		did := false
		for i, id := range rest {
			from := s.bars - step*float64(len(rest)-i)
			if from > 4 {
				did = s.cut(from, s.bars, id) || did
			}
		}
		if !did {
			return false
		}
		return s.say(s.bars-step*float64(len(rest))-4, fmt.Sprintf("Take one thing away every four bars until only %s is left.", s.name(keep)), "An agreeable little disaster.")
	}},
	{"strangers", func(s *sheet) bool {
		r := s.loops()
		if len(r) < 3 {
			return false
		}
		x, y, least := "", "", math.MaxFloat64
		for i, a := range r {
			for _, b := range r[i+1:] {
				pa, pb := s.part(a).Role, s.part(b).Role
				// two of a kind can't share a room, and the kit and the bass live together already
				if pa == pb && (pa == bass || pa == drums) || (pa == bass && pb == drums) || (pa == drums && pb == bass) {
					continue
				}
				both := 0.0
				for bar := 0.0; bar < s.bars; bar += 4 {
					if len(s.playing(bar, bar+4)) <= 2 {
						both += math.Min(s.covered(a, bar, bar+4), s.covered(b, bar, bar+4))
					}
				}
				if both < least-eps {
					x, y, least = a, b, both
				}
			}
		}
		at := s.half()
		if x == "" || at+8 > s.bars {
			return false
		}
		for _, id := range []string{x, y} {
			if s.covered(id, at, at+8) < 7 {
				s.cut(at, at+8, id)
				s.place(id, at, 8, 0)
			}
		}
		s.cut(at, at+8, s.others(x, y)...)
		return s.say(at-4, fmt.Sprintf("Leave %s and %s alone in a room.", s.name(x), s.name(y)), "Eight bars. They have never really spoken.")
	}},
	{"false-ending", func(s *sheet) bool {
		if s.bars < 32 {
			return false
		}
		at := phrase(s.bars * 2 / 3)
		if len(s.playing(at-4, at)) == 0 || len(s.playing(at, at+4)) == 0 {
			return false
		}
		for _, id := range s.playing(at-1, at) {
			if b := s.block(id, at-0.5); b != nil {
				s.move(b, arrange.MoveEchoOut, at-1-b.Bar, 1, 0.8, nil)
			}
		}
		s.open(at, 1)
		return s.say(at-6, "Stop everything two thirds of the way in. Wait a bar. Start again.", "Deny everything.")
	}},
	{"creeping-up", func(s *sheet) bool {
		r := s.ranked()
		if len(r) < 2 || s.bars < 24 {
			return false
		}
		id := r[0]
		did := false
		step := 0.0
		for at := 0.0; at < s.bars; at += 8 {
			db := math.Min(6, step)
			if db > 0 {
				did = s.edit(at, math.Min(s.bars, at+8), gain(db), id) || did
			}
			step += 1.5
		}
		if !did {
			return false
		}
		return s.say(s.bars/2-4, fmt.Sprintf("Turn %s up a notch every eight bars.", s.name(id)), "See who notices first. It won't be you.")
	}},
	{"back-of-the-room", func(s *sheet) bool {
		r := s.ranked()
		if len(r) < 2 {
			return false
		}
		id := r[len(r)-1]
		a, ok := s.spot(id, 8)
		if !ok || !s.edit(a, a+8, gain(-11), id) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Send %s, the loudest one, to the back of the room.", s.name(id)), "It can still hear you. "+where(a, a+8)+".")
	}},
	{"way-you-came", func(s *sheet) bool {
		if s.bars < 16 || s.bars > 500 {
			return false
		}
		t, ok := s.tune()
		if !ok {
			return false
		}
		a, z := s.last(4)
		copies := s.lift(a, z, z)
		if len(copies) == 0 {
			return false
		}
		s.open(z, 4)
		for _, c := range copies {
			c.Reverse = c.Source == t || s.part(c.Source).Role != drums
			c.FadeOut = math.Min(c.Bars, 2)
			s.blocks = append(s.blocks, c)
		}
		s.bars = math.Max(s.bars, z+4)
		return s.say(a-4, "Walk out the way you came in.", "Four more bars at the end, with everything but the drums running backwards.")
	}},
	{"down-the-well", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || s.part(t).LeaveAs {
			return false
		}
		a, ok := s.spot(t, 8)
		if !ok || !s.edit(a+6, a+8, func(b *arrange.Block) {
			b.Effects = append(b.Effects, arrange.EffectUse{ID: s.id(), Effect: "thing", At: 0, Bars: b.Bars, Params: map[string]float64{}, Curves: map[string][]arrange.CurvePoint{}, Seed: s.in.Seed})
		}, t) {
			return false
		}
		return s.say(a+2, fmt.Sprintf("Hold %s down the well for two bars.", s.name(t)), "Something down there is listening. Pull it back up, "+where(a+6, a+8)+".")
	}},
	{"event-horizon", func(s *sheet) bool {
		a, _ := s.best(8)
		if a < 4 {
			return false
		}
		id, ok := s.tune()
		if !ok || s.part(id).LeaveAs || s.covered(id, a-1, a) < 0.9 {
			return false
		}
		if !s.edit(a-1, a, func(b *arrange.Block) {
			b.Effects = append(b.Effects, arrange.EffectUse{ID: s.id(), Effect: "black-hole", At: 0, Bars: b.Bars, Params: map[string]float64{"pull": 0.85}, Curves: map[string][]arrange.CurvePoint{}, Seed: s.in.Seed})
		}, id) {
			return false
		}
		return s.say(a-4, fmt.Sprintf("Feed the last bar before the big part to a black hole. Start with %s.", s.name(id)), "Time slows, then spits it out on the downbeat.")
	}},
	{"crumbs", func(s *sheet) bool {
		t, ok := s.tune()
		if !ok || s.entry(t) < 16 || len(s.playing(0, 16)) == 0 {
			return false
		}
		for _, at := range []float64{4, 8, 12} {
			b := s.place(t, at, 1, 0)
			b.Stage = arrange.StageSeed
		}
		s.fit = 0.75
		return s.say(2, fmt.Sprintf("Leave crumbs of %s all through the opening.", s.name(t)), "One note at a time, so they follow you to it.")
	}},
}
