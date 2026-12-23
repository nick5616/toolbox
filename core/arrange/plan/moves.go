package plan

import (
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"

	"toolbox/core/arrange"
)

// Family says what a move is for, so a recipe can ask for a kind of change.
type Family int

const (
	Slow   Family = 1 << iota // changes what is there, slowly
	Change                    // something enters, leaves or transforms
	Wild                      // the thing you wouldn't have done
	Ending                    // only to finish a piece
)

// MoveDef is one move of the library. Apply changes the draft and returns a
// short true sentence about what it did, or false when it doesn't apply. It
// may only use the draft and r. The engine undoes anything done to locked or
// Leave-as-is parts, and throws the move away if the craft floor would lose a
// block, if a phrase would fall silent or if everything would change at once.
type MoveDef struct {
	Name   string
	Family Family
	// Often is how often it's tried, against the others.
	Often float64
	// Say ranks whose sentence describes the version.
	Say   float64
	Apply func(d *Draft, r *rand.Rand) (string, bool)
}

var (
	registryMu sync.RWMutex
	registry   []MoveDef
)

// Register adds a move to the library (a name already there is replaced). The
// order of registration is part of the result, so register from init.
func Register(m MoveDef) {
	registryMu.Lock()
	defer registryMu.Unlock()
	if i := slices.IndexFunc(registry, func(x MoveDef) bool { return x.Name == m.Name }); i >= 0 {
		registry[i] = m
		return
	}
	registry = append(registry, m)
}

// Moves are the names in the library.
func Moves() []string {
	registryMu.RLock()
	defer registryMu.RUnlock()
	out := make([]string, len(registry))
	for i, m := range registry {
		out[i] = m.Name
	}
	return out
}

func library(in Input, r Recipe) []MoveDef {
	registryMu.RLock()
	all := slices.Clone(registry)
	registryMu.RUnlock()
	all = append(all, r.Extra...)
	for _, sm := range in.Saved {
		all = append(all, savedDef(sm))
	}
	var out []MoveDef
	for _, m := range all {
		if len(r.Only) > 0 && !slices.Contains(r.Only, m.Name) {
			continue
		}
		if w, ok := r.Weights[m.Name]; ok {
			m.Often *= w
		}
		if m.Often > 0 {
			out = append(out, m)
		}
	}
	return out
}

// Words for sounds.

var roleNouns = map[arrange.Role]string{
	arrange.RoleLeadVocal: "the voice", arrange.RoleBackingVocal: "the backing voices", arrange.RoleDrums: "the drums",
	arrange.RoleBass: "the bass", arrange.RoleLead: "the lead", arrange.RoleTexture: "the pad", arrange.RoleMusic: "the chords",
}

// Name is what to call part i in a sentence: its job when that's unambiguous,
// else its own name.
func (d *Draft) Name(i int) string {
	role := d.s.parts[i].src.Role
	n := 0
	for _, p := range d.s.parts {
		if p.src.Role == role {
			n++
		}
	}
	if noun, ok := roleNouns[role]; ok && n == 1 {
		return noun
	}
	name := d.s.parts[i].src.Name
	if name == "" {
		name = d.s.parts[i].src.ID
	}
	return "“" + name + "”"
}

func upper(s string) string {
	if s == "" {
		return s
	}
	if rs := []rune(s); rs[0] != '“' {
		return strings.ToUpper(string(rs[:1])) + string(rs[1:])
	}
	return s
}

// verb agrees with a name: "the drums leave", "the bass leaves".
func verb(name, one, many string) string {
	if strings.HasSuffix(name, "drums") || strings.HasSuffix(name, "chords") || strings.HasSuffix(name, "voices") {
		return many
	}
	return one
}

func line(name, one, many, rest string) string {
	return upper(name) + " " + verb(name, one, many) + rest
}

// Choosing.

// pick returns one of the parts that pass, or -1.
func (d *Draft) pick(r *rand.Rand, ok func(i int) bool) int {
	var is []int
	for i := range d.cells {
		if d.Free(i) && ok(i) {
			is = append(is, i)
		}
	}
	if len(is) == 0 {
		return -1
	}
	return is[r.IntN(len(is))]
}

func (d *Draft) loop(i int) bool { return d.s.parts[i].class != ClassHit }

// Playing says part i sounds somewhere in the stretch.
func (d *Draft) Playing(i int) bool {
	return slices.ContainsFunc(d.cells[i], func(c Cell) bool { return c.On })
}

// line is a phrase to make a change on: usually early, on an 8-bar line.
func (d *Draft) changeAt(r *rand.Rand) int {
	n := d.Phrases()
	if n < 2 || r.Float64() < 0.45 {
		return 0
	}
	p := r.IntN(n)
	if p%2 == 1 && r.Float64() < 0.6 {
		p--
	}
	return p
}

func (d *Draft) playing(r *rand.Rand, p int, ok func(i int) bool) int {
	return d.pick(r, func(i int) bool { return d.loop(i) && d.cells[i][p].On && (ok == nil || ok(i)) })
}

func params(kv ...any) map[string]float64 {
	m := map[string]float64{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i].(string)] = kv[i+1].(float64)
	}
	return m
}

func (d *Draft) addMove(i, p int, m CellMove) bool {
	c := &d.cells[i][p]
	for _, x := range c.Moves {
		if x.Kind == m.Kind || (m.At < x.At+x.Bars && x.At < m.At+m.Bars) {
			return false
		}
	}
	c.Moves = append(c.Moves, m)
	return true
}

func savedDef(sm SavedMove) MoveDef {
	return MoveDef{Name: "saved:" + sm.ID, Family: Slow | Change | Wild, Often: 0.5, Say: 3, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
		p := r.IntN(d.Phrases())
		i := d.playing(r, p, d.Shapeable)
		if i < 0 {
			return "", false
		}
		bars := math.Min(math.Max(0.25, sm.Bars), d.phraseLen(p))
		if !d.addMove(i, p, CellMove{Kind: arrange.MoveSaved, Ref: sm.ID, At: d.phraseLen(p) - bars, Bars: bars, Amount: 1}) {
			return "", false
		}
		return "Your move “" + sm.Name + "”, on " + d.Name(i) + ".", true
	}}
}

func init() {
	for _, m := range []MoveDef{
		{"bloom", Slow | Change, 3, 1, moveBloom},
		{"level", Slow, 0.6, 0.5, moveLevel},
		{"enter", Change | Wild, 2, 5, moveEnter},
		{"drop", Change | Wild, 2, 6, moveDrop},
		{"swap", Change | Wild, 1.4, 7, moveSwap},
		{"stage", Change | Wild, 1.4, 4, moveStage},
		{"texture", Change | Wild, 0.6, 3, moveTexture},
		{"filter-build", Slow | Change, 0.7, 2, moveFilter},
		{"stutter", Slow | Change, 0.5, 1.5, moveStutter},
		{"chop", Change | Wild, 0.6, 2.5, moveChop},
		{"call-response", Change | Wild, 0.7, 3.5, moveCall},
		{"echo-out", Slow | Change, 0.7, 1.6, moveEcho},
		{"reverse-tail", Slow | Change, 0.6, 1.4, moveTail},
		{"silence", Wild | Change, 0.5, 5.5, moveSilence},
		{"speed", Wild, 1, 8, moveSpeed},
		{"solo", Wild, 1, 9, moveSolo},
		{"strip", Wild, 0.8, 8.5, moveStrip},
		{"jump", Change | Wild, 0.7, 3, moveJump},
		{"reorder", Wild, 0.8, 4.5, moveReorder},
		{"cut", Wild, 0.5, 4.4, moveCut},
		{"extend", Slow | Wild, 0.6, 1.2, moveExtend},
		{"callback", Wild | Change, 0.7, 7.5, moveCallback},
	} {
		Register(m)
	}
}

func moveBloom(d *Draft, r *rand.Rand) (string, bool) {
	i := d.pick(r, func(i int) bool { return d.loop(i) && d.Shapeable(i) && d.Playing(i) })
	if i < 0 {
		return "", false
	}
	shape := arcShapes[r.IntN(len(arcShapes))]
	d.arc(i, shape, 0.5+1.1*r.Float64())
	n := d.Name(i)
	switch shape {
	case "rise":
		return line(n, "grows", "grow", ", slowly."), true
	case "fall":
		return line(n, "closes", "close", " up a little at a time."), true
	case "swell":
		return line(n, "swells", "swell", " and settles."), true
	case "dip":
		return line(n, "ducks", "duck", " under and comes back."), true
	}
	return line(n, "breathes", "breathe", "."), true
}

func moveLevel(d *Draft, r *rand.Rand) (string, bool) {
	i := d.pick(r, func(i int) bool { return d.loop(i) && d.Playing(i) })
	if i < 0 {
		return "", false
	}
	down := -(3 + 4*r.Float64())
	n := float64(d.Phrases())
	back := r.IntN(2) == 0
	for p := range d.cells[i] {
		a, z := float64(p)/n, float64(p+1)/n
		if back {
			a, z = 1-a, 1-z
		}
		d.cells[i][p].Gain, d.cells[i][p].GainTo = down*a, down*z
	}
	if back {
		return line(d.Name(i), "comes", "come", " closer."), true
	}
	return line(d.Name(i), "steps", "step", " back."), true
}

func moveEnter(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.pick(r, func(i int) bool { return d.loop(i) && !d.prev(i, p).On && !d.cells[i][p].On })
	if i < 0 {
		return "", false
	}
	for q := p; q < d.Phrases(); q++ {
		d.cells[i][q].On = true
	}
	c := &d.cells[i][p]
	if p > 0 && r.Float64() < 0.3 {
		c.Early = []float64{0.25, 0.5, 1}[r.IntN(3)] // a pickup
	}
	if d.Class(i) == ClassTexture {
		c.FadeIn = 2
	}
	if c.Early > 0 {
		return line(d.Name(i), "arrives", "arrive", " early."), true
	}
	return line(d.Name(i), "arrives", "arrive", "."), true
}

func moveDrop(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.pick(r, func(i int) bool { return d.loop(i) && d.prev(i, p).On })
	if i < 0 {
		return "", false
	}
	until := d.Phrases()
	back := until-p > 2 && r.Float64() < 0.3
	if back {
		until = p + 1 + r.IntN(2)
	}
	changed := false
	for q := p; q < until; q++ {
		changed = changed || d.cells[i][q].On
		d.cells[i][q].On = false
	}
	if !changed {
		return "", false
	}
	if back {
		return line(d.Name(i), "steps", "step", " out, then thinks better of it."), true
	}
	return line(d.Name(i), "leaves", "leave", ". Everyone notices."), true
}

func moveSwap(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	out := d.playing(r, p, nil)
	if out < 0 {
		return "", false
	}
	in := d.pick(r, func(i int) bool { return d.loop(i) && !d.cells[i][p].On })
	if in < 0 {
		return "", false
	}
	for q := p; q < d.Phrases(); q++ {
		d.cells[in][q].On, d.cells[out][q].On = true, false
	}
	return upper(d.Name(in)) + " " + verb(d.Name(in), "takes", "take") + " over from " + d.Name(out) + ".", true
}

func moveStage(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && len(d.s.parts[i].stages) > 0 })
	if i < 0 {
		return "", false
	}
	st := d.s.parts[i].stages[r.IntN(len(d.s.parts[i].stages))]
	until := p + 1 + r.IntN(2)
	for q := p; q < min(until, d.Phrases()); q++ {
		d.cells[i][q].Stage = st
	}
	switch st {
	case arrange.StagePressed:
		return line(d.Name(i), "goes", "go", " flat and small, like a memory."), true
	case arrange.StageRoots:
		return "Only the shadow of " + d.Name(i) + " is left.", true
	}
	return line(d.Name(i), "comes", "come", " apart."), true
}

func moveTexture(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.pick(r, func(i int) bool {
		return d.loop(i) && !d.cells[i][p].On && d.Class(i) != ClassSung && d.Class(i) != ClassBeat
	})
	if i < 0 {
		return "", false
	}
	for q := p; q < d.Phrases(); q++ {
		c := &d.cells[i][q]
		c.On, c.Gain, c.GainTo = true, -9, -9
		if d.Class(i) != ClassTexture {
			c.Bloom, c.BloomTo = 1, 1.4
		}
	}
	d.cells[i][p].FadeIn = 2
	return "Something faint from " + d.Name(i) + " underneath.", true
}

func moveFilter(d *Draft, r *rand.Rand) (string, bool) {
	p := r.IntN(d.Phrases())
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && d.Class(i) != ClassSung })
	if i < 0 {
		return "", false
	}
	n := d.phraseLen(p)
	bars := math.Min(n, []float64{2, 4}[r.IntN(2)])
	from, to := 0.12+0.15*r.Float64(), 0.5
	if r.IntN(4) == 0 {
		from, to = to, from
	}
	if !d.addMove(i, p, CellMove{Kind: arrange.MoveFilterBuild, At: n - bars, Bars: bars, Amount: 0.9, Params: params("from", from, "to", to)}) {
		return "", false
	}
	if to > from {
		return line(d.Name(i), "opens", "open", " up."), true
	}
	return line(d.Name(i), "shuts", "shut", " the window."), true
}

func moveStutter(d *Draft, r *rand.Rand) (string, bool) {
	p := r.IntN(d.Phrases())
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && d.Class(i) != ClassSung && d.Class(i) != ClassTexture })
	if i < 0 || d.phraseLen(p) < 1 {
		return "", false
	}
	if !d.addMove(i, p, CellMove{Kind: arrange.MoveStutter, At: d.phraseLen(p) - 0.5, Bars: 0.5, Amount: 1, Params: params("div", []float64{8, 16}[r.IntN(2)])}) {
		return "", false
	}
	return line(d.Name(i), "trips", "trip", " on the way past."), true
}

func moveChop(d *Draft, r *rand.Rand) (string, bool) {
	p := r.IntN(d.Phrases())
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && d.Class(i) != ClassSung && d.Class(i) != ClassTexture })
	if i < 0 {
		return "", false
	}
	n := d.phraseLen(p)
	bars := math.Min(n, []float64{1, 2, 4}[r.IntN(3)])
	if !d.addMove(i, p, CellMove{Kind: arrange.MoveChop, At: n - bars, Bars: bars, Amount: 0.4 + 0.5*r.Float64(), Params: params("div", []float64{4, 8}[r.IntN(2)])}) {
		return "", false
	}
	return upper(d.Name(i)) + ", in pieces.", true
}

func moveCall(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	a := d.playing(r, p, d.Shapeable)
	b := d.playing(r, p, func(i int) bool { return i != a && d.Shapeable(i) })
	if a < 0 || b < 0 {
		return "", false
	}
	until := min(d.Phrases(), p+1+r.IntN(2))
	done := false
	for q := p; q < until; q++ {
		if !d.cells[a][q].On || !d.cells[b][q].On {
			continue
		}
		n := d.phraseLen(q)
		x := d.addMove(a, q, CellMove{Kind: arrange.MoveCallResponse, Bars: n, Amount: 1, Params: params("phase", 0.0)})
		y := d.addMove(b, q, CellMove{Kind: arrange.MoveCallResponse, Bars: n, Amount: 1, Params: params("phase", 1.0)})
		done = done || (x && y)
	}
	if !done {
		return "", false
	}
	return upper(d.Name(a)) + " and " + d.Name(b) + " take turns.", true
}

func moveEcho(d *Draft, r *rand.Rand) (string, bool) {
	p := r.IntN(d.Phrases())
	i := d.playing(r, p, d.Shapeable)
	if i < 0 || d.phraseLen(p) < 1 {
		return "", false
	}
	if !d.addMove(i, p, CellMove{Kind: arrange.MoveEchoOut, At: d.phraseLen(p) - 1, Bars: 1, Amount: 0.6}) {
		return "", false
	}
	return line(d.Name(i), "leaves", "leave", " an echo behind."), true
}

func moveTail(d *Draft, r *rand.Rand) (string, bool) {
	p := r.IntN(d.Phrases())
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && !d.prev(i, p).On })
	if i < 0 {
		return "", false
	}
	if !d.addMove(i, p, CellMove{Kind: arrange.MoveReverseTail, Bars: 1, Amount: 0.55}) {
		return "", false
	}
	return line(d.Name(i), "is", "are", " heard before "+verb(d.Name(i), "it arrives.", "they arrive.")), true
}

func moveSilence(d *Draft, r *rand.Rand) (string, bool) {
	if d.Phrases() < 2 {
		return "", false
	}
	p := r.IntN(d.Phrases() - 1)
	n := d.phraseLen(p)
	bars := []float64{0.25, 0.5, 1}[r.IntN(3)]
	done := false
	for i := range d.cells {
		if d.loop(i) && d.cells[i][p].On && d.Shapeable(i) && d.addMove(i, p, CellMove{Kind: arrange.MoveDropOut, At: n - bars, Bars: bars, Amount: 1}) {
			done = true
		}
	}
	if !done {
		return "", false
	}
	if bars < 1 {
		return "A beat of nothing. Hold your breath.", true
	}
	return "A whole bar of nothing. Brave.", true
}

func moveSpeed(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.playing(r, p, func(i int) bool {
		return d.Shapeable(i) && d.Class(i) != ClassSung && (d.Class(i) != ClassBass || d.s.parts[i].bars < longSource)
	})
	if i < 0 {
		return "", false
	}
	speed := 0.5
	if d.Class(i) == ClassBeat && r.IntN(3) == 0 {
		speed = 2
	}
	for q := p; q < min(d.Phrases(), p+1+r.IntN(3)); q++ {
		d.cells[i][q].Speed = speed
	}
	if speed < 1 {
		return line(d.Name(i), "drops", "drop", " to half speed. No hurry."), true
	}
	return line(d.Name(i), "doubles", "double", ". Someone had coffee."), true
}

func moveSolo(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.pick(r, func(i int) bool { return d.loop(i) })
	if i < 0 {
		return "", false
	}
	until := min(d.Phrases(), p+1+r.IntN(2))
	changed := false
	for q := p; q < until; q++ {
		for j := range d.cells {
			if d.loop(j) && d.Free(j) && d.cells[j][q].On != (j == i) {
				d.cells[j][q].On = j == i
				changed = true
			}
		}
	}
	if !changed {
		return "", false
	}
	return "Everything stops but " + d.Name(i) + ".", true
}

func moveStrip(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	keep := d.playing(r, p, nil)
	if keep < 0 {
		return "", false
	}
	done := false
	for j := range d.cells {
		if j == keep || !d.Shapeable(j) || !d.loop(j) || len(d.s.parts[j].stages) == 0 {
			continue
		}
		st := d.s.parts[j].stages[0]
		for q := p; q < min(d.Phrases(), p+2); q++ {
			if d.cells[j][q].On {
				d.cells[j][q].Stage, done = st, true
			}
		}
	}
	if !done {
		return "", false
	}
	return "The room empties around " + d.Name(keep) + ".", true
}

func moveJump(d *Draft, r *rand.Rand) (string, bool) {
	p := d.changeAt(r)
	i := d.playing(r, p, func(i int) bool { return d.Shapeable(i) && d.s.parts[i].bars >= longSource })
	if i < 0 {
		return "", false
	}
	jump := PhraseBars * float64(1+r.IntN(int(d.s.parts[i].bars/PhraseBars)-1))
	for q := p; q < d.Phrases(); q++ {
		d.cells[i][q].Jump = jump
	}
	return line(d.Name(i), "skips", "skip", " to somewhere else."), true
}

// column copies phrase p of every part.
func (d *Draft) column(p int) []Cell {
	out := make([]Cell, len(d.cells))
	for i := range d.cells {
		out[i] = d.cells[i][p].clone()
	}
	return out
}

func moveReorder(d *Draft, r *rand.Rand) (string, bool) {
	n := d.Phrases()
	if n < 2 {
		return "", false
	}
	a := r.IntN(n)
	b := (a + 1 + r.IntN(n-1)) % n
	if d.phraseLen(a) != d.phraseLen(b) {
		return "", false
	}
	x, y := d.column(a), d.column(b)
	same := true
	for i := range d.cells {
		same = same && x[i].On == y[i].On && x[i].Stage == y[i].Stage && x[i].Speed == y[i].Speed && len(x[i].Moves) == len(y[i].Moves)
		d.cells[i][a], d.cells[i][b] = y[i], x[i]
	}
	if same {
		return "", false
	}
	return "Two stretches trade places.", true
}

func moveCut(d *Draft, r *rand.Rand) (string, bool) {
	n := d.Phrases()
	if n < 3 || d.s.r.Exact || len(d.s.fixed) > 0 || d.phraseLen(n-1) != PhraseBars {
		return "", false
	}
	p := r.IntN(n)
	for i := range d.cells {
		d.cells[i] = slices.Delete(d.cells[i], p, p+1)
	}
	d.silent = slices.Delete(d.silent, p, p+1)
	d.bars -= PhraseBars
	return "Four bars gone. Nobody will miss them.", true
}

func moveExtend(d *Draft, r *rand.Rand) (string, bool) {
	n := d.Phrases()
	longest := d.s.r.Bars + 16
	if len(d.s.r.Lengths) > 0 {
		longest = slices.Max(d.s.r.Lengths)
	}
	if d.s.r.Exact || d.bars+PhraseBars > longest+1e-9 || len(d.s.fixed) > 0 || d.phraseLen(n-1) != PhraseBars {
		return "", false
	}
	p := r.IntN(n)
	col := d.column(p)
	for i := range d.cells {
		c := col[i]
		c.Bloom = c.BloomTo
		if d.Shapeable(i) && d.loop(i) && d.Class(i) != ClassSung {
			c.BloomTo = clamp(c.BloomTo+1.2*(r.Float64()-0.5), 0.5, 4)
		}
		c.Early, c.FadeIn, c.Moves = 0, 0, nil
		d.cells[i] = slices.Insert(d.cells[i], p+1, c)
	}
	d.silent = slices.Insert(d.silent, p+1, false)
	d.bars += PhraseBars
	return "Stay a little longer. It's nice here.", true
}

func moveCallback(d *Draft, r *rand.Rand) (string, bool) {
	pin := d.s.in.Pin
	if pin == nil || len(pin.Parts) == 0 {
		return "", false
	}
	p := d.changeAt(r)
	faded := r.IntN(2) == 0
	var is []int
	for i := range d.cells {
		if d.loop(i) && d.Pinned(i) {
			is = append(is, i)
		}
	}
	if len(is) == 0 {
		return "", false
	}
	changed := false
	for q := p; q < min(d.Phrases(), p+2); q++ {
		for i := range d.cells {
			if !d.loop(i) || !d.Free(i) {
				continue
			}
			on := slices.Contains(is, i)
			c := &d.cells[i][q]
			changed = changed || c.On != on
			c.On = on
			if on && d.Shapeable(i) {
				c.Bloom, c.BloomTo, c.Stage = arrange.DialBloom, arrange.DialBloom, ""
				if faded && len(d.s.parts[i].stages) > 0 {
					c.Stage, changed = arrange.StagePressed, true
				}
			}
		}
	}
	if !changed {
		return "", false
	}
	if faded {
		return "The part you loved, remembered badly.", true
	}
	return "The part you loved comes back.", true
}
