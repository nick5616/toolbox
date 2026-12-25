package render

import (
	"math"
	"math/rand/v2"
	"sort"

	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
)

// The default edit fades (SPEC: 5 to 20 ms, equal power).
const (
	fadeInSec  = 0.005
	fadeOutSec = 0.010
	// A file read from its own start on a bar line isn't an edit: keep the attack.
	startFadeSec = 0.001
	// Mute edges inside an envelope.
	gateRamp = 0.004
)

// piece is a stretch of a block and what it reads: at and n in block bars, src
// in source bars from the file's first downbeat.
type piece struct {
	at, n   float64
	src     float64
	speed   float64 // source bars per block bar
	reverse bool
	fade    float64 // extra fade seconds at both ends (slices)
}

func (p piece) end() float64 { return p.at + p.n }

// srcEnd is where forward reading stops.
func (p piece) srcEnd() float64 { return p.src + p.n*p.speed }

type reading struct {
	audio    Audio
	first    float64 // seconds of the source's first downbeat in the file
	barSec   float64 // seconds per source bar in the file
	bars     float64 // source length in bars; 0 = one-shot
	loopFrom float64
	loopBars float64 // 0 = not looping
	oneShot  bool
}

func (r reading) inSec(srcBar float64) float64 {
	if bm := r.audio.Grid.BarsMs; !r.audio.Grid.Steady && len(bm) > 1 {
		i := int(math.Floor(srcBar))
		i = min(max(i, 0), len(bm)-2)
		return (bm[i] + (srcBar-float64(i))*(bm[i+1]-bm[i])) / 1000
	}
	return r.first + srcBar*r.barSec
}

// closeEnough is how far from its own tempo a copy may be played without a word
// about it: a tempo that moves shares copies between neighbours (a sixth of a
// semitone, and everything together).
const closeEnough = 0.0125

func (b *builder) reading(bl *arrange.Block, src *arrange.Source) reading {
	shift := src.Shift + bl.Shift
	if src.Role == arrange.RoleDrums || src.Key == "" {
		shift = src.Shift // a block's own shift is a change of notes: not for drums
	}
	audio, ok := Audio{}, false
	if b.in.Audio != nil {
		audio, ok = b.in.Audio(src.ID, shift)
	}
	if !ok {
		audio = Audio{Path: src.Path, Grid: src.Grid}
		if shift != 0 {
			b.note("%s plays in its own key: there's no shifted copy of it yet.", src.Name)
		}
	}
	r := reading{audio: audio, bars: src.Bars, oneShot: src.Bars <= 0}
	bpm := audio.Grid.BPM
	if bpm <= 0 {
		bpm = b.score.TempoBPM
	}
	r.barSec = 240 / bpm
	r.first = audio.Grid.FirstMs / 1000
	if off := b.score.TempoBPM/bpm - 1; !r.oneShot && math.Abs(off) > closeEnough {
		b.note("%s plays at %+.0f%% speed, pitch and all: there's no warped copy of it yet.", src.Name, off*100)
	}
	if !r.oneShot && bl.Loop {
		r.loopFrom = bl.Offset
		r.loopBars = bl.LoopBars
		if r.loopBars <= 0 || r.loopFrom+r.loopBars > src.Bars+1e-9 {
			r.loopBars = src.Bars - r.loopFrom
		}
		if r.loopBars <= 1e-9 {
			r.loopFrom, r.loopBars = 0, src.Bars
		}
	}
	return r
}

// pieces is the block's plain reading, one piece per pass of the loop.
func (b *builder) pieces(bl *arrange.Block, r reading) []piece {
	speed := bl.Speed
	if speed <= 0 {
		speed = 1
	}
	// Source bars per block bar. A file at another tempo plays at its own bar
	// length (varispeed keeps it on the grid).
	if r.oneShot {
		sec := r.audio.Sec - bl.Offset*b.barSec
		if sec <= 0 {
			sec = bl.Bars * b.barSec
		}
		n := sec / speed / b.barSec
		if !bl.Loop || r.audio.Sec <= 0 {
			return []piece{{at: 0, n: n, src: bl.Offset * b.barSec / r.barSec, speed: speed * b.barSec / r.barSec, reverse: bl.Reverse}}
		}
		every := bl.LoopBars
		if every <= 0 {
			every = math.Max(1, math.Ceil(n-1e-9))
		}
		var out []piece
		for at := 0.0; at < bl.Bars-1e-9; at += every {
			out = append(out, piece{at: at, n: math.Min(n, every), src: bl.Offset * b.barSec / r.barSec, speed: speed * b.barSec / r.barSec, reverse: bl.Reverse})
		}
		return out
	}
	var out []piece
	if r.loopBars <= 0 {
		n := math.Min(bl.Bars, (r.bars-bl.Offset)/speed)
		if n > 1e-9 {
			out = append(out, piece{at: 0, n: n, src: bl.Offset, speed: speed, reverse: bl.Reverse})
		}
		return out
	}
	pass := r.loopBars / speed
	if pass < 1.0/64 {
		return nil
	}
	for at := 0.0; at < bl.Bars-1e-9; at += pass {
		n := math.Min(pass, bl.Bars-at)
		p := piece{at: at, n: n, src: r.loopFrom, speed: speed, reverse: bl.Reverse}
		if bl.Reverse {
			// Backwards, a part-pass is the end of the loop.
			p.src = r.loopFrom + r.loopBars - n*speed
		}
		out = append(out, p)
	}
	return out
}

// cut splits the pieces at the given block bars.
func cut(ps []piece, at ...float64) []piece {
	for _, x := range at {
		for i := 0; i < len(ps); i++ {
			p := ps[i]
			if x > p.at+1e-9 && x < p.end()-1e-9 {
				a, z := p, p
				a.n = x - p.at
				z.at, z.n = x, p.end()-x
				if p.reverse {
					a.src = p.src + z.n*p.speed
				} else {
					z.src = p.srcEnd() - z.n*p.speed
				}
				ps = append(ps[:i], append([]piece{a, z}, ps[i+1:]...)...)
				break
			}
		}
	}
	return ps
}

// slice is what the map reads over [from, from+n), moved to `to`.
func slice(ps []piece, from, n, to, fade float64) []piece {
	cp := cut(append([]piece(nil), ps...), from, from+n)
	var out []piece
	for _, p := range cp {
		if p.at >= from-1e-9 && p.end() <= from+n+1e-9 {
			p.at = to + (p.at - from)
			p.fade = fade
			out = append(out, p)
		}
	}
	return out
}

// replace swaps the map over [from, to) for the given pieces.
func replace(ps []piece, from, to float64, with []piece) []piece {
	ps = cut(ps, from, to)
	var out []piece
	for _, p := range ps {
		if p.end() <= from+1e-9 || p.at >= to-1e-9 {
			out = append(out, p)
		}
	}
	out = append(out, with...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].at < out[j].at })
	return out
}

func span(m arrange.Move, blockBars float64) (float64, float64) {
	from := math.Min(math.Max(m.At, 0), blockBars)
	n := m.Bars
	if n <= 0 {
		n = blockBars - from
	}
	return from, math.Min(blockBars, from+n)
}

func param(m arrange.Move, name string, def float64) float64 {
	if v, ok := m.Params[name]; ok && !math.IsNaN(v) && !math.IsInf(v, 0) {
		return v
	}
	return def
}

// mute is a silent stretch of a block.
type mute struct{ from, to float64 }

// timing applies the moves that change when things play: these stay in dry stems.
func (b *builder) timing(bl *arrange.Block, ps []piece) ([]piece, []mute) {
	var mutes []mute
	for _, m := range bl.Moves {
		from, to := span(m, bl.Bars)
		if to-from <= 1e-6 {
			continue
		}
		switch m.Kind {
		case arrange.MoveStutter:
			div := math.Max(1, math.Min(64, param(m, "div", 8)))
			step := 1 / div
			first := slice(ps, from, math.Min(step, to-from), 0, 0.002)
			var rep []piece
			for at := from; at < to-1e-9 && len(first) > 0; at += step {
				for _, p := range first {
					p.at += at
					if p.at >= to-1e-9 {
						continue
					}
					if p.end() > to {
						p.n = to - p.at
					}
					rep = append(rep, p)
				}
			}
			ps = replace(ps, from, to, rep)
		case arrange.MoveChop:
			div := math.Max(1, math.Min(32, param(m, "div", 8)))
			step := 1 / div
			count := int((to - from) / step)
			if count < 2 {
				continue
			}
			rng := rand.New(rand.NewPCG(uint64(m.Seed), hash(b.score.Seed, bl.ID, m.ID)))
			amount := m.Amount
			if amount <= 0 {
				amount = 1
			}
			order := make([]int, count)
			for i := range order {
				order[i] = i
			}
			rng.Shuffle(count, func(i, j int) {
				if rng.Float64() < amount {
					order[i], order[j] = order[j], order[i]
				}
			})
			var rep []piece
			for i, j := range order {
				rep = append(rep, slice(ps, from+float64(j)*step, step, from+float64(i)*step, 0.003)...)
			}
			ps = replace(ps, from, from+float64(count)*step, rep)
		case arrange.MoveCallResponse:
			phase := int(param(m, "phase", 0))
			for i, at := 0, from; at < to-1e-9; i, at = i+1, at+1 {
				if (i+phase)%2 == 1 {
					mutes = append(mutes, mute{at, math.Min(to, at+1)})
				}
			}
		case arrange.MoveDropOut:
			mutes = append(mutes, mute{from, to})
		case arrange.MoveGate:
			div := math.Max(1, math.Min(64, param(m, "div", 8)))
			duty := 1 - 0.7*math.Max(0, math.Min(1, m.Amount))
			for at := from; at < to-1e-9; at += 1 / div {
				if a := at + duty/div; a < to {
					mutes = append(mutes, mute{a, math.Min(to, at+1/div)})
				}
			}
		case arrange.MoveTapeStop:
			const steps = 16
			step := (to - from) / steps
			base := cut(append([]piece(nil), ps...), from)
			var rep []piece
			pos, ok := 0.0, false
			speed, reverse := 1.0, false
			for _, p := range base {
				if p.at >= from-1e-9 {
					pos, speed, reverse, ok = p.src, p.speed, p.reverse, true
					if p.reverse {
						pos = p.srcEnd()
					}
					break
				}
			}
			if !ok {
				continue
			}
			for i := 0; i < steps; i++ {
				r := math.Max(0.06, 1-(float64(i)+0.5)/steps) * speed
				p := piece{at: from + float64(i)*step, n: step, src: pos, speed: r, reverse: reverse}
				if reverse {
					pos -= step * r
					p.src = pos
				} else {
					pos += step * r
				}
				rep = append(rep, p)
			}
			ps = replace(ps, from, to, rep)
		}
	}
	return ps, mutes
}

// envelope is the block's own gain over block bars (linear): level, drawn
// curve, long fades and mutes.
type envelope struct {
	gain    float64
	curve   []arrange.CurvePoint
	fadeIn  float64
	fadeOut float64
	bars    float64
	mutes   []mute
	ramp    float64 // bars
}

func (e envelope) at(x float64) float64 {
	g := e.gain
	if len(e.curve) > 0 {
		g *= dbToGain(valueAt(e.curve, x, 0))
	}
	if e.fadeIn > 0 && x < e.fadeIn {
		g *= math.Sin(math.Max(0, x/e.fadeIn) * math.Pi / 2)
	}
	if rem := e.bars - x; e.fadeOut > 0 && rem < e.fadeOut {
		g *= math.Sin(math.Max(0, rem/e.fadeOut) * math.Pi / 2)
	}
	for _, m := range e.mutes {
		switch {
		case x >= m.from && x <= m.to:
			return 0
		case x > m.from-e.ramp && x < m.from:
			g *= (m.from - x) / e.ramp
		case x > m.to && x < m.to+e.ramp:
			g *= (x - m.to) / e.ramp
		}
	}
	return g
}

// points are the block bars where the envelope bends.
func (e envelope) points(out []float64) []float64 {
	for _, p := range e.curve {
		out = append(out, p.At)
	}
	// Drawn curves are in dB: follow their shape in linear gain.
	for i := 1; i < len(e.curve); i++ {
		a, z := e.curve[i-1], e.curve[i]
		if math.Abs(z.V-a.V) > 1 {
			for k := 1; k < 8; k++ {
				out = append(out, a.At+(z.At-a.At)*float64(k)/8)
			}
		}
	}
	for k := 0; k <= 8; k++ {
		if e.fadeIn > 0 {
			out = append(out, e.fadeIn*float64(k)/8)
		}
		if e.fadeOut > 0 {
			out = append(out, e.bars-e.fadeOut*float64(k)/8)
		}
	}
	for _, m := range e.mutes {
		out = append(out, m.from-e.ramp, m.from, m.to, m.to+e.ramp)
	}
	return out
}

func (b *builder) block(bl *arrange.Block, src *arrange.Source) {
	leave := src.LeaveAs
	use := *bl
	if leave {
		// Leave as is: only fades and level.
		use.Moves, use.Effects, use.Bloom, use.Stage = nil, nil, nil, ""
		use.Speed, use.Reverse, use.Shift = 1, false, 0
		if len(bl.Moves)+len(bl.Effects)+len(bl.Bloom) > 0 || bl.Stage != "" {
			b.note("%s is left as it is: only its level and fades change.", src.Name)
		}
	}
	bl = &use
	r := b.reading(bl, src)
	ps := b.pieces(bl, r)
	ps, mutes := b.timing(bl, ps)

	saved := b.savedMoves(bl)
	mutes = append(mutes, saved.mutes...)

	blockEnd := bl.Bars
	for _, p := range ps {
		blockEnd = math.Max(blockEnd, p.end()) // one-shots ring out whole
	}
	gain := bl.Gain
	if len(saved.gain) > 0 {
		gain = append(append([]arrange.CurvePoint(nil), gain...), saved.gain...)
	}
	env := envelope{
		gain: dbToGain(bl.GainDB), curve: sortedCurve(gain), fadeIn: bl.FadeIn, fadeOut: bl.FadeOut,
		bars: blockEnd, mutes: mutes, ramp: gateRamp / b.barSec,
	}

	var inserts []arrange.SoundInsert
	if !b.in.Dry && !leave {
		inserts = append(b.moveInserts(bl), b.effectInserts(bl)...)
		inserts = append(inserts, saved.inserts...)
	}
	l := b.lane(bl, src, len(inserts) > 0)
	l.ins = append(l.ins, inserts...)

	layers := b.layers(bl, src, r)
	for _, ly := range layers {
		b.clips(l, bl, src, r, ps, env, ly)
	}
	b.reverseTails(l, bl, src, r, ps, env)
}

// reverseTails puts a reversed swell before the moment each reverse-tail move names.
func (b *builder) reverseTails(l *lane, bl *arrange.Block, src *arrange.Source, r reading, ps []piece, env envelope) {
	for _, m := range bl.Moves {
		if m.Kind != arrange.MoveReverseTail || len(ps) == 0 {
			continue
		}
		n := m.Bars
		if n <= 0 {
			n = 0.5
		}
		at := bl.Bar + math.Max(0, m.At) // the moment the swell arrives at
		n = math.Min(n, at)              // nothing before the song starts
		if n <= 1.0/32 {
			continue
		}
		var from float64
		found := false
		for _, p := range ps {
			if m.At >= p.at-1e-9 && m.At < p.end() {
				from, found = p.src+(m.At-p.at)*p.speed, true
				break
			}
		}
		if !found {
			continue
		}
		speed := ps[0].speed
		take := math.Min(n*speed, math.Max(1.0/16, r.bars-from))
		if r.oneShot && r.audio.Sec > 0 {
			take = math.Min(n*speed, r.audio.Sec/r.barSec-from)
		}
		if take <= 0 {
			continue
		}
		sec := take / speed * b.barSec
		amount := m.Amount
		if amount <= 0 {
			amount = 0.7
		}
		top := env.gain * amount
		l.clips = append(l.clips, arrange.SoundClip{
			Buffer: b.buffer(r.audio.Path), AtSec: at*b.barSec - sec, Sec: sec,
			InSec: r.inSec(from), Rate: speed * r.barSec / b.barSec, Reverse: true,
			Env:    []arrange.SoundPoint{{Sec: 0, V: 0}, {Sec: sec * 0.5, V: top * 0.25}, {Sec: sec, V: top}},
			FadeIn: fadeInSec, FadeOut: fadeInSec,
		})
	}
}

// layer is one buffer set that plays under the block's reading: a Bloom stage
// or the source itself, with its share of the sound over block bars.
type layer struct {
	stage arrange.Stage
	takes []bloom.Take // nil = the source itself
	gain  func(x float64) float64
	marks []float64 // block bars where the share bends
}

func (b *builder) layers(bl *arrange.Block, src *arrange.Source, r reading) []layer {
	one := func(float64) float64 { return 1 }
	original := layer{stage: arrange.StageBloom, gain: one}
	var set *bloom.Set
	needs := bl.Stage != "" && bl.Stage != arrange.StageBloom
	for _, p := range bl.Bloom {
		needs = needs || math.Abs(p.V-arrange.DialBloom) > 1e-6
	}
	if !needs {
		return []layer{original}
	}
	if b.in.Stages != nil {
		set = b.in.Stages(r.audio.Path)
	}
	missing := func() {
		b.note("%s hasn't grown its Bloom stages yet, so it plays as it was made.", src.Name)
		b.res.Missing = appendOnce(b.res.Missing, r.audio.Path)
	}
	if bl.Stage != "" {
		if bl.Stage == arrange.StageBloom {
			return []layer{original}
		}
		if takes := set.Takes(bl.Stage); len(takes) > 0 {
			return []layer{{stage: bl.Stage, takes: takes, gain: one}}
		}
		missing()
		return []layer{original}
	}
	curve := sortedCurve(bl.Bloom)
	lo, hi := 4, 0
	for _, p := range curve {
		v := math.Max(0, math.Min(4, p.V))
		lo, hi = min(lo, int(math.Floor(v+1e-9))), max(hi, int(math.Ceil(v-1e-9)))
	}
	// Where the dial crosses a stage, and a few points between, so the law is followed.
	var marks []float64
	for i, p := range curve {
		marks = append(marks, p.At)
		if i == 0 {
			continue
		}
		a := curve[i-1]
		if math.Abs(p.V-a.V) < 1e-9 {
			continue
		}
		for q := 0.0; q <= 4; q += 0.25 {
			if t := (q - a.V) / (p.V - a.V); t > 0 && t < 1 {
				marks = append(marks, a.At+t*(p.At-a.At))
			}
		}
	}
	takes := make([][]bloom.Take, 5)
	corr := [5]float64{1, 1, 1, 1, 1}
	have := [5]bool{}
	for k := lo; k <= hi; k++ {
		if k == int(arrange.DialBloom) {
			have[k] = true
			continue
		}
		takes[k] = set.Takes(arrange.DialStages[k])
		if len(takes[k]) == 0 {
			missing()
			return []layer{original}
		}
		have[k] = true
		corr[k] = takes[k][0].Corr
	}
	// share is stage k's gain where the dial reads d. Two neighbours are mixed so
	// their sum keeps its level, however alike they are.
	share := func(k int, x float64) float64 {
		d := math.Max(0, math.Min(4, valueAt(curve, x, arrange.DialBloom)))
		i := min(int(d), 3)
		f := d - float64(i)
		if k != i && k != i+1 {
			return 0
		}
		c := math.Max(0, math.Min(1, corr[i]*corr[i+1]))
		a, z := 1-f, f
		norm := math.Sqrt(a*a + z*z + 2*a*z*c)
		if k == i {
			return a / norm
		}
		return z / norm
	}
	var out []layer
	for k := 0; k < 5; k++ {
		if !have[k] {
			continue
		}
		stage := arrange.DialStages[k]
		out = append(out, layer{stage: stage, takes: takes[k], marks: marks, gain: func(x float64) float64 { return share(k, x) }})
	}
	return out
}

func appendOnce(list []string, s string) []string {
	for _, v := range list {
		if v == s {
			return list
		}
	}
	return append(list, s)
}

// take picks the variant for one pass: it goes round, so neighbouring passes
// differ, and the seeds turn where it starts.
func (b *builder) take(bl *arrange.Block, src *arrange.Source, r reading, ly layer, p piece) bloom.Take {
	every := r.loopBars
	if every <= 0 {
		every = math.Max(1, bl.Bars)
	}
	speed := bl.Speed
	if speed <= 0 {
		speed = 1
	}
	pass := int(math.Floor((bl.Bar+p.at)/(every/speed) + 1e-6))
	turn := int(hash(b.score.Seed, bl.Seed, src.ID, ly.stage) % 97)
	return ly.takes[(pass+turn)%len(ly.takes)]
}

type run struct {
	clip       arrange.SoundClip
	at, end    float64 // block bars
	src        float64 // source bars at the clip's start
	speed      float64
	reverse    bool
	path       string
	loopStart  bool // begins at the loop's start
	passes     bool // is made of whole passes
	sliceFade  float64
	tail       bloom.Take
	tailAtEnd  bool
	tailGainAt float64
}

// clips writes one layer's clips: pieces that read straight on are joined, so a
// plain loop is one looping clip, and every real edit gets its crossfade.
func (b *builder) clips(l *lane, bl *arrange.Block, src *arrange.Source, r reading, ps []piece, env envelope, ly layer) {
	marks := env.points(append([]float64(nil), ly.marks...))
	sort.Float64s(marks)
	g := func(x float64) float64 { return env.at(x) * ly.gain(x) }
	audible := func(p piece) bool {
		if g(p.at+p.n*0.5) > 1e-4 || g(p.at+1e-9) > 1e-4 || g(p.end()-1e-9) > 1e-4 {
			return true
		}
		for _, x := range marks {
			if x > p.at && x < p.end() && g(x) > 1e-4 {
				return true
			}
		}
		return false
	}
	var runs []run
	for _, p := range ps {
		if p.n <= 1e-9 || !audible(p) {
			continue
		}
		path, take := r.audio.Path, bloom.Take{}
		if ly.takes != nil {
			take = b.take(bl, src, r, ly, p)
			path = take.File
		}
		loopStart := r.loopBars > 0 && !p.reverse && math.Abs(p.src-r.loopFrom) < 1e-7
		whole := loopStart && math.Abs(p.n*p.speed-r.loopBars) < 1e-7
		// A pass that reaches the end of the material is where its tail rings out.
		endsMaterial := !p.reverse && ((r.loopBars > 0 && math.Abs(p.srcEnd()-(r.loopFrom+r.loopBars)) < 1e-6) ||
			(r.loopBars <= 0 && (r.oneShot || math.Abs(p.srcEnd()-r.bars) < 1e-6)))
		if n := len(runs); n > 0 {
			q := &runs[n-1]
			same := q.path == path && q.speed == p.speed && q.reverse == p.reverse && math.Abs(q.end-p.at) < 1e-7 && q.sliceFade == 0 && p.fade == 0
			straight := same && !p.reverse && math.Abs(q.src+(q.end-q.at)*q.speed-p.src) < 1e-7 && q.clip.LoopSec == 0
			loops := same && !p.reverse && q.loopStart && q.passes && loopStart && take.Tail == ""
			if straight {
				q.end = p.end()
				q.passes = false
				q.tail, q.tailAtEnd = take, endsMaterial && take.Tail != ""
				continue
			}
			if loops {
				q.clip.LoopSec = r.loopBars * r.barSec
				q.end = p.end()
				q.passes = whole
				continue
			}
		}
		runs = append(runs, run{
			at: p.at, end: p.end(), src: p.src, speed: p.speed, reverse: p.reverse, path: path,
			loopStart: loopStart, passes: whole, sliceFade: p.fade, tail: take, tailAtEnd: endsMaterial && take.Tail != "",
		})
	}
	for i, q := range runs {
		c := q.clip
		c.Buffer = b.buffer(q.path)
		c.AtSec = (bl.Bar + q.at) * b.barSec
		c.Sec = (q.end - q.at) * b.barSec
		c.InSec = r.inSec(q.src)
		c.Rate = q.speed * r.barSec / b.barSec
		c.Reverse = q.reverse
		if c.InSec < 0 {
			c.InSec = 0
		}

		// Fades: the block's own edges, and every join that isn't a straight read.
		joinedBefore := i > 0 && math.Abs(runs[i-1].end-q.at) < 1e-7
		joinedAfter := i+1 < len(runs) && math.Abs(runs[i+1].at-q.end) < 1e-7
		c.FadeIn, c.FadeOut = fadeInSec, fadeOutSec
		onBar := math.Abs(q.src-math.Round(q.src)) < 1e-7
		if !joinedBefore && onBar && math.Abs(q.src) < 1e-7 {
			c.FadeIn = startFadeSec
		}
		if joinedBefore {
			c.FadeIn = fadeInSec
		}
		if q.sliceFade > 0 {
			c.FadeIn, c.FadeOut = q.sliceFade, q.sliceFade
		}
		if joinedAfter && q.sliceFade == 0 && runs[i+1].sliceFade == 0 {
			// Overlap the next clip so the crossfade has something to fade. A run
			// of whole passes reads round to the loop's start.
			c.Sec += fadeInSec
			c.FadeOut = fadeInSec
			if q.loopStart && q.passes {
				c.LoopSec = r.loopBars * r.barSec
			}
		}
		c.FadeIn, c.FadeOut = math.Min(c.FadeIn, c.Sec/2), math.Min(c.FadeOut, c.Sec/2)
		c.Env = b.sample(g, marks, q.at, q.end)
		l.clips = append(l.clips, c)

		if q.tailAtEnd {
			level := g(math.Max(q.at, q.end-1e-6))
			if level > 1e-4 {
				l.clips = append(l.clips, b.tailClip(q.tail, (bl.Bar+q.end)*b.barSec, c.Rate, level))
			}
		}
	}
}

func (b *builder) tailClip(t bloom.Take, atSec, rate, level float64) arrange.SoundClip {
	c := arrange.SoundClip{Buffer: b.buffer(t.Tail), AtSec: atSec, Sec: t.TailSec / rate, Rate: rate, FadeOut: 0.02}
	if math.Abs(level-1) > 1e-4 {
		c.Env = []arrange.SoundPoint{{Sec: 0, V: level}}
	}
	return c
}

// sample turns the gain over block bars [from, to] into a clip envelope
// (seconds from the clip's start). Unity gives none.
func (b *builder) sample(g func(float64) float64, marks []float64, from, to float64) []arrange.SoundPoint {
	xs := []float64{from}
	i := sort.SearchFloat64s(marks, from+1e-9)
	for ; i < len(marks) && marks[i] < to-1e-9; i++ {
		if marks[i] > xs[len(xs)-1]+1e-9 {
			xs = append(xs, marks[i])
		}
	}
	xs = append(xs, to)
	pts := make([]arrange.SoundPoint, 0, len(xs))
	unity := true
	for k, x := range xs {
		at := x
		// Ends are read just inside, so a mute starting there doesn't leak back.
		if k == 0 {
			at += 1e-9
		}
		if k == len(xs)-1 {
			at -= 1e-9
		}
		v := g(at)
		unity = unity && math.Abs(v-1) < 1e-6
		pts = append(pts, arrange.SoundPoint{Sec: (x - from) * b.barSec, V: v})
	}
	if unity {
		return nil
	}
	// Drop points that add nothing.
	out := pts[:0:0]
	for k, p := range pts {
		if k > 0 && k < len(pts)-1 && math.Abs(p.V-pts[k-1].V) < 1e-6 && math.Abs(p.V-pts[k+1].V) < 1e-6 {
			continue
		}
		out = append(out, p)
	}
	return out
}
