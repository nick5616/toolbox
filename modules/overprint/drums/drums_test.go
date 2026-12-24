package drums

import (
	"math"
	"reflect"
	"testing"
)

func all() map[string]bool { return map[string]bool{Kick: true, Snare: true, Hat: true} }

func TestSameSeedSamePattern(t *testing.T) {
	for _, s := range Styles {
		if s.ID == Auto {
			continue
		}
		o := Options{Style: s.ID, Bars: 16, BPM: 120, Humanise: 0.6, Fills: true, Have: all(), Seed: 9}
		a, b := Pattern(o), Pattern(o)
		if len(a) == 0 || !reflect.DeepEqual(a, b) {
			t.Errorf("%s: %d hits, equal %v", s.ID, len(a), reflect.DeepEqual(a, b))
		}
		for _, h := range a {
			if h.Kind == Clap || h.Kind == Perc || h.Bar < 0 || h.Bar >= 16 || h.Vel <= 0 || h.Vel > 1 {
				t.Fatalf("%s: bad hit %+v", s.ID, h)
			}
			late := (h.Bar*16 - math.Round(h.Bar*16)) * 15000 / 120
			if math.Abs(late) > 8.01 {
				t.Fatalf("%s: %v ms off the grid", s.ID, late)
			}
		}
	}
}

func TestFillsAndSwing(t *testing.T) {
	o := Options{Style: "floor", Bars: 8, BPM: 120, Fills: true, Have: all(), Seed: 1}
	count := func(h []Hit, bar int) (n int) {
		for _, x := range h {
			if int(x.Bar) == bar && x.Kind == Snare {
				n++
			}
		}
		return
	}
	h := Pattern(o)
	if count(h, 7) <= count(h, 3) {
		t.Error("no fill in the eighth bar")
	}
	o.Style, o.Swing = "back", 1
	o.Have = map[string]bool{Hat: true}
	f := Feel{}
	f.Swing = 0
	for _, x := range Pattern(o) {
		if k := x.Bar * 16; math.Abs(k-math.Round(k)) > 1e-9 && int(math.Floor(k))%2 != 1 {
			t.Fatalf("an even step swung: %v", k)
		}
	}
}

func TestFollowsTheSongsOwnFeet(t *testing.T) {
	var bars, amt, low []float64
	for b := range 8 {
		for _, k := range []struct {
			step int
			low  float64
		}{{0, 1}, {3, 1}, {4, 0}, {10, 1}, {12, 0}} {
			at := float64(k.step)
			if k.step%2 == 1 {
				at += 0.2
			}
			bars, amt, low = append(bars, float64(b)+at/16), append(amt, 0.9), append(low, k.low)
		}
		for _, s := range []int{1, 5, 7} {
			bars, amt, low = append(bars, float64(b)+(float64(s)+0.2)/16), append(amt, 0.4), append(low, 0)
		}
	}
	f := FeelOf(bars, amt, low)
	if f.Swing < 0.15 || f.Swing > 0.25 {
		t.Errorf("swing %v", f.Swing)
	}
	got := map[int]string{}
	for _, h := range Pattern(Options{Style: "follow", Feel: f, Bars: 1, BPM: 100, Have: all()}) {
		got[int(math.Floor(h.Bar*16+1e-6))] = h.Kind
	}
	for step, kind := range map[int]string{0: Kick, 3: Kick, 4: Snare, 10: Kick, 12: Snare} {
		if got[step] != kind {
			t.Errorf("step %d is %q, want %q (%v)", step, got[step], kind, got)
		}
	}
}

// Less is more: with room a pattern stops now and then, never at the start and
// never for long, and plays clearly less than without.
func TestRoomLeavesBreaks(t *testing.T) {
	for seed := int64(1); seed <= 20; seed++ {
		play := func(room float64) (n int, empty []bool) {
			empty = make([]bool, 32)
			for i := range empty {
				empty[i] = true
			}
			for _, h := range Pattern(Options{Style: "back", Bars: 32, BPM: 120, Fills: true, Have: all(), Seed: seed, Room: room}) {
				n++
				empty[int(h.Bar)] = false
			}
			return
		}
		full, holes := play(0)
		for bar, e := range holes {
			if e {
				t.Fatalf("seed %d: bar %d rests without room", seed, bar)
			}
		}
		some, holes := play(0.5)
		rests, run := 0, 0
		for bar, e := range holes {
			if !e {
				run = 0
				continue
			}
			rests++
			if run++; run > 2 || bar < 2 {
				t.Errorf("seed %d: silent for %d bars at bar %d", seed, run, bar)
			}
		}
		if rests < 4 || float64(some) > 0.8*float64(full) {
			t.Errorf("seed %d: %d bars rest, %d of %d hits left", seed, rests, some, full)
		}
		if least, _ := play(1); least >= some {
			t.Errorf("seed %d: more room, more hits (%d, %d)", seed, least, some)
		}
	}
}
