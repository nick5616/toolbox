package flipbook

// Timing (SPEC §2.5). Mirrored by frontend/src/flipbook/timing.ts; both read
// core/testdata/flipbook-timing.json. One tick is 1000/FPS ms; frame i starts
// at the sum of the holds before it; the animation is the sum of all holds.

// Holds returns each frame's hold in ticks.
func Holds(doc FlipDoc) []int {
	h := make([]int, len(doc.Frames))
	for i, f := range doc.Frames {
		h[i] = f.Hold
	}
	return h
}

// TotalTicks is the animation's length in ticks.
func TotalTicks(holds []int) int {
	n := 0
	for _, h := range holds {
		n += h
	}
	return n
}

// StartTicks returns each frame's start in ticks.
func StartTicks(holds []int) []int {
	out := make([]int, len(holds))
	n := 0
	for i, h := range holds {
		out[i] = n
		n += h
	}
	return out
}

func ticksToMs(ticks, fps int) float64 { return float64(ticks) * 1000 / float64(fps) }

// FrameStartsMs returns each frame's start in milliseconds.
func FrameStartsMs(holds []int, fps int) []float64 {
	st := StartTicks(holds)
	out := make([]float64, len(st))
	for i, t := range st {
		out[i] = ticksToMs(t, fps)
	}
	return out
}

// TotalMs is the animation's length in milliseconds.
func TotalMs(holds []int, fps int) float64 { return ticksToMs(TotalTicks(holds), fps) }

// FrameAtMs returns the frame showing at ms: frame i covers
// [start_i, start_i+hold_i). Times before 0 give frame 0 and times at or past
// the end give the last frame. Integer arithmetic only, so boundaries are exact.
func FrameAtMs(holds []int, fps int, ms int) int {
	if len(holds) == 0 || ms <= 0 {
		return 0
	}
	n := 0
	for i, h := range holds {
		if (n+h)*1000 > ms*fps {
			return i
		}
		n += h
	}
	return len(holds) - 1
}

// MP4Rate is the output frame rate of an MP4 export: the smallest multiple of
// fps that is at least 24, so every frame lasts a whole number of output frames.
func MP4Rate(fps int) int {
	if fps < 1 {
		return 24
	}
	return (24 + fps - 1) / fps * fps
}

// OutputFramesPerTick is how many MP4 frames one tick lasts.
func OutputFramesPerTick(fps int) int { return MP4Rate(fps) / fps }

// MinGIFDelayCs is the shortest GIF delay browsers honour.
const MinGIFDelayCs = 2

// roundCs is round(ticks x 100 / fps) with halves up, in integers.
func roundCs(ticks, fps int) int { return (2*ticks*100 + fps) / (2 * fps) }

// GIFDelaysCs returns each frame's GIF delay in centiseconds, assigned with
// cumulative rounding (delay_i = round(end_i) - round(start_i)) so the total
// drifts by under 10 ms, then raised to MinGIFDelayCs where shorter.
func GIFDelaysCs(holds []int, fps int) []int {
	out := make([]int, len(holds))
	n := 0
	for i, h := range holds {
		d := roundCs(n+h, fps) - roundCs(n, fps)
		if d < MinGIFDelayCs {
			d = MinGIFDelayCs
		}
		out[i] = d
		n += h
	}
	return out
}

// CueTimesMs returns, for each loop in turn and each cue in order, the cue's
// time in ms: its frame's start plus loop x the animation length. cueFrames
// are frame indexes. Cues repeat on every loop (music is mixed separately).
func CueTimesMs(holds []int, fps int, cueFrames []int, loops int) []float64 {
	if loops < 1 {
		loops = 1
	}
	starts := FrameStartsMs(holds, fps)
	total := TotalMs(holds, fps)
	out := make([]float64, 0, len(cueFrames)*loops)
	for l := 0; l < loops; l++ {
		for _, f := range cueFrames {
			if f < 0 || f >= len(starts) {
				continue
			}
			out = append(out, starts[f]+float64(l)*total)
		}
	}
	return out
}

// DocCueTimesMs is CueTimesMs for a document's cues (cues whose frame is
// missing are skipped).
func DocCueTimesMs(doc FlipDoc, loops int) []float64 {
	idx := make(map[string]int, len(doc.Frames))
	for i, f := range doc.Frames {
		idx[f.ID] = i
	}
	cf := make([]int, 0, len(doc.Cues))
	for _, c := range doc.Cues {
		if i, ok := idx[c.Frame]; ok {
			cf = append(cf, i)
		}
	}
	return CueTimesMs(Holds(doc), doc.FPS, cf, loops)
}
