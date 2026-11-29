package flipbook

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"toolbox/core"
)

// Pure builders for the FFmpeg inputs of an export (SPEC §6). Everything here
// returns text or argument lists; nothing runs a process. FFmpeg runs with the
// job's TempDir as its working directory, so file names in lists and graphs are
// plain relative names (never Windows paths).

// FrameFileName is the temp PNG of frame i (0-based).
func FrameFileName(i int) string { return fmt.Sprintf("f%04d.png", i+1) }

// ConcatList writes the ffconcat file for the picture track: each frame lasts
// its hold (ticks / fps seconds), repeated loops times. Frame timing follows
// the spike-(d) rule (docs/DECISIONS.md): `option framerate 1000` after every
// `file` line and the last file repeated once; the filter must then be
// `fps=<rate>:round=near` with `-fps_mode cfr -t <total>`.
func ConcatList(files []string, holds []int, fps, loops int) string {
	if loops < 1 {
		loops = 1
	}
	var b strings.Builder
	b.WriteString("ffconcat version 1.0\n")
	last := ""
	for l := 0; l < loops; l++ {
		for i, f := range files {
			fmt.Fprintf(&b, "file '%s'\noption framerate 1000\nduration %s\n", f, durationSeconds(holds[i], fps))
			last = f
		}
	}
	if last != "" {
		fmt.Fprintf(&b, "file '%s'\noption framerate 1000\n", last)
	}
	return b.String()
}

// durationSeconds is ticks/fps with microsecond precision.
func durationSeconds(ticks, fps int) string {
	return strconv.FormatFloat(float64(ticks)/float64(fps), 'f', 6, 64)
}

// TotalSeconds is the length of loops repeats of the animation, as an
// FFmpeg -t value.
func TotalSeconds(holds []int, fps, loops int) string {
	return durationSeconds(TotalTicks(holds)*max(loops, 1), fps)
}

// PadSize returns the size of the padded picture for a pad shape ("16:9",
// "9:16", "1:1"): the smallest even size of that shape that holds w x h.
// "" returns w x h unchanged.
func PadSize(w, h int, shape string) (pw, ph int) {
	var an, ad int
	switch shape {
	case "16:9":
		an, ad = 16, 9
	case "9:16":
		an, ad = 9, 16
	case "1:1":
		an, ad = 1, 1
	default:
		return w, h
	}
	pw, ph = w, h
	if w*ad < h*an { // too narrow: widen
		pw = (h*an + ad - 1) / ad
	} else if w*ad > h*an { // too wide: heighten
		ph = (w*ad + an - 1) / an
	}
	pw += pw % 2
	ph += ph % 2
	return pw, ph
}

// AutoScaleMP4 is the largest integer scale that keeps w x h inside 1920 x 1080 (min 1).
func AutoScaleMP4(w, h int) int { return max(1, min(1920/w, 1080/h)) }

// AutoScaleGIF is the largest integer scale whose long side stays within 640 px (min 1).
func AutoScaleGIF(w, h int) int { return max(1, 640/max(w, h)) }

func ffColor(hex string) string {
	r, g, b, ok := ParseHex(hex)
	if !ok {
		return "0xffffff"
	}
	return fmt.Sprintf("0x%02x%02x%02x", r, g, b)
}

// MP4VideoFilter is the -vf chain: frame-exact fps, nearest-neighbour scale,
// optional pad with the paper colour, then yuv420p. pw x ph is the padded
// size (equal to w*scale x h*scale for no pad).
func MP4VideoFilter(rate, w, h, scale int, padShape, paper string) string {
	parts := []string{
		fmt.Sprintf("fps=%d:round=near", rate),
		fmt.Sprintf("scale=iw*%d:ih*%d:flags=neighbor", scale, scale),
	}
	cw, ch := w*scale, h*scale
	if padShape != "" {
		if pw, ph := PadSize(cw, ch, padShape); pw != cw || ph != ch {
			x, y := ((pw-cw)/2)&^1, ((ph-ch)/2)&^1
			parts = append(parts, fmt.Sprintf("pad=%d:%d:%d:%d:color=%s", pw, ph, x, y, ffColor(paper)))
		}
	}
	parts = append(parts, "format=yuv420p")
	return strings.Join(parts, ",")
}

// MP4VideoArgs builds the picture-track encode: the ffconcat list is input 0.
// audio is "" for a silent video, else a prepared audio file copied in.
func MP4VideoArgs(list, vf, total, audio string, tuneAnimation bool, out string) []string {
	args := []string{"-hide_banner", "-nostdin", "-y", "-nostats", "-progress", "pipe:1",
		"-fflags", "+bitexact", "-f", "concat", "-safe", "0", "-i", list}
	if audio != "" {
		args = append(args, "-i", audio)
	}
	args = append(args, "-map", "0:v:0")
	if audio != "" {
		args = append(args, "-map", "1:a:0", "-c:a", "copy")
	} else {
		args = append(args, "-an")
	}
	args = append(args, "-vf", vf, "-fps_mode", "cfr",
		"-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-flags:v", "+bitexact")
	if tuneAnimation {
		args = append(args, "-tune", "animation")
	}
	args = append(args, "-map_metadata", "-1", "-movflags", "+faststart", "-t", total, out)
	return args
}

// ---- audio ------------------------------------------------------------------

// AudioCue is one sound to play: an index into AudioPlan.Files, a start in ms,
// a gain in dB and CutMs, the time until the next cue on its lane (0 = play it
// out).
type AudioCue struct {
	File   int
	AtMs   int
	GainDB float64
	CutMs  int
	Lane   int
}

// AudioMusic is the song: an index into AudioPlan.Files, where in the file to
// start, and its gain.
type AudioMusic struct {
	File     int
	OffsetMs int
	GainDB   float64
}

// AudioPlan is everything the mix needs.
type AudioPlan struct {
	Files []string // inputs, in order (sound files then the music)
	Cues  []AudioCue
	Music *AudioMusic
}

// Empty reports whether there's nothing to mix.
func (p AudioPlan) Empty() bool { return len(p.Cues) == 0 && p.Music == nil }

// maxAudioCues keeps the graph a size FFmpeg handles.
const maxAudioCues = 3000

// PlanAudio turns a document's cues and music into an AudioPlan for frames
// [from, to] repeated loops times. dir resolves files: soundPath(id) and
// musicPath. Cues repeat every loop; music runs on through the loops (it is cut
// by the run length). A cue is cut off where the next cue on its lane starts.
func PlanAudio(doc FlipDoc, from, to, loops int, soundPath func(id string) string, musicPath string) (AudioPlan, error) {
	if loops < 1 {
		loops = 1
	}
	frames := doc.Frames[from : to+1]
	holds := make([]int, len(frames))
	idx := map[string]int{}
	for i, f := range frames {
		holds[i] = f.Hold
		idx[f.ID] = i
	}
	sounds := map[string]FlipSound{}
	for _, s := range doc.Sounds {
		sounds[s.ID] = s
	}
	var plan AudioPlan
	fileOf := map[string]int{}
	type inst struct {
		cue FlipCue
		at  int
	}
	var insts []inst
	starts := FrameStartsMs(holds, doc.FPS)
	total := TotalMs(holds, doc.FPS)
	for l := 0; l < loops; l++ {
		for _, c := range doc.Cues {
			i, ok := idx[c.Frame]
			if !ok {
				continue
			}
			if _, ok := sounds[c.Sound]; !ok {
				continue
			}
			insts = append(insts, inst{c, int(math.Round(starts[i] + float64(l)*total))})
		}
	}
	if len(insts) > maxAudioCues {
		return AudioPlan{}, core.ValidationError(fmt.Sprintf("This flipbook has %d sound cues in the export; the limit is %d. Use fewer loops.", len(insts), maxAudioCues), nil)
	}
	// Cut-offs per lane, in time order (later in the document wins ties).
	order := make([]int, len(insts))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool { return insts[order[a]].at < insts[order[b]].at })
	cutAt := make([]int, len(insts)) // 0 = none, -1 = silenced (a later cue starts at the same time)
	for pos, i := range order {
		for _, j := range order[pos+1:] {
			if insts[j].cue.Lane != insts[i].cue.Lane {
				continue
			}
			if insts[j].at == insts[i].at {
				cutAt[i] = -1
			} else {
				cutAt[i] = insts[j].at - insts[i].at
			}
			break
		}
	}
	for i, in := range insts {
		if cutAt[i] < 0 {
			continue
		}
		s := sounds[in.cue.Sound]
		f, ok := fileOf[s.ID]
		if !ok {
			f = len(plan.Files)
			fileOf[s.ID] = f
			plan.Files = append(plan.Files, soundPath(s.ID))
		}
		cut := cutAt[i]
		if cut > 0 && s.DurationMs > 0 && s.DurationMs <= cut {
			cut = 0 // it finishes before the next cue
		}
		plan.Cues = append(plan.Cues, AudioCue{File: f, AtMs: in.at, GainDB: in.cue.Gain, CutMs: cut, Lane: in.cue.Lane})
	}
	if doc.Music != nil && musicPath != "" {
		// A range export starts the song where that range starts.
		rangeStart := int(math.Round(TotalMs(Holds(FlipDoc{Frames: doc.Frames[:from]}), doc.FPS)))
		plan.Music = &AudioMusic{File: len(plan.Files), OffsetMs: doc.Music.OffsetMs + rangeStart, GainDB: doc.Music.Gain}
		plan.Files = append(plan.Files, musicPath)
	}
	return plan, nil
}

const audioFormat = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo"

func gainText(db float64) string { return strconv.FormatFloat(db, 'f', -1, 64) + "dB" }

func msSeconds(ms int) string { return strconv.FormatFloat(float64(ms)/1000, 'f', 3, 64) }

// BuildAudioGraph writes the -/filter_complex text for plan and the label of
// its output. A sound with k cues is split with asplit=k; each cue is trimmed
// when the next cue on its lane cuts it off, delayed (adelay all=1) and set to
// its gain; the song is offset and set to its gain; everything is mixed with
// amix=normalize=0 and limited at 0.95. Input i of the graph is plan.Files[i].
func BuildAudioGraph(plan AudioPlan) (graph, out string, err error) {
	if plan.Empty() {
		return "", "", fmt.Errorf("no audio to mix")
	}
	perFile := map[int][]int{} // file -> cue indexes
	for i, c := range plan.Cues {
		perFile[c.File] = append(perFile[c.File], i)
	}
	files := make([]int, 0, len(perFile))
	for f := range perFile {
		files = append(files, f)
	}
	sort.Ints(files)
	var lines []string
	for _, f := range files {
		cues := perFile[f]
		outs := make([]string, len(cues))
		for k, ci := range cues {
			outs[k] = fmt.Sprintf("[s%d_%d]", f, k)
			_ = ci
		}
		lines = append(lines, fmt.Sprintf("[%d:a]asplit=%d%s", f, len(cues), strings.Join(outs, "")))
		for k, ci := range cues {
			c := plan.Cues[ci]
			chain := []string{}
			if c.CutMs > 0 {
				chain = append(chain, "atrim=end="+msSeconds(c.CutMs))
			}
			chain = append(chain, fmt.Sprintf("adelay=%d:all=1", max(c.AtMs, 0)), "volume="+gainText(c.GainDB), audioFormat)
			lines = append(lines, fmt.Sprintf("%s%s[c%d]", outs[k], strings.Join(chain, ","), ci))
		}
	}
	var mix []string
	for i := range plan.Cues {
		mix = append(mix, fmt.Sprintf("[c%d]", i))
	}
	if m := plan.Music; m != nil {
		chain := []string{}
		if m.OffsetMs > 0 {
			chain = append(chain, "atrim=start="+msSeconds(m.OffsetMs), "asetpts=PTS-STARTPTS")
		}
		chain = append(chain, "volume="+gainText(m.GainDB), audioFormat)
		lines = append(lines, fmt.Sprintf("[%d:a]%s[mus]", m.File, strings.Join(chain, ",")))
		mix = append(mix, "[mus]")
	}
	lines = append(lines, fmt.Sprintf("%samix=inputs=%d:normalize=0:duration=longest,alimiter=limit=0.95[aout]", strings.Join(mix, ""), len(mix)))
	return strings.Join(lines, ";\n") + "\n", "[aout]", nil
}

// AudioMixArgs renders the graph in graphFile (relative to cwd) to an AAC file.
func AudioMixArgs(files []string, graphFile, label, total, out string) []string {
	args := []string{"-hide_banner", "-nostdin", "-y", "-nostats", "-progress", "pipe:1", "-fflags", "+bitexact"}
	for _, f := range files {
		args = append(args, "-i", f)
	}
	return append(args, "-/filter_complex", graphFile, "-map", label,
		"-c:a", "aac", "-b:a", "192k", "-flags:a", "+bitexact", "-map_metadata", "-1", "-t", total, out)
}

// ---- GIF with photos --------------------------------------------------------

// GIFGraph is the palette graph for a GIF made from PNG frames: nearest scale,
// one palette per animation (diff stats), Bayer dither.
func GIFGraph(scale int) string {
	return fmt.Sprintf("[0:v]scale=iw*%d:ih*%d:flags=neighbor,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3[out]\n", scale, scale)
}

// GIFArgs reads f%04d.png frames and writes the GIF with the loop setting;
// the delays are patched in afterwards (PatchGIFDelays) so they're exact.
func GIFArgs(graphFile string, loop bool, out string) []string {
	loopN := "-1"
	if loop {
		loopN = "0"
	}
	return []string{"-hide_banner", "-nostdin", "-y", "-nostats", "-progress", "pipe:1", "-fflags", "+bitexact",
		"-framerate", "10", "-i", "f%04d.png", "-/filter_complex", graphFile, "-map", "[out]",
		"-fps_mode", "passthrough", "-loop", loopN, "-map_metadata", "-1", out}
}

// PatchGIFDelays sets the delay (centiseconds) of the n-th graphic control
// extension to delays[n]. It returns the patched copy and how many frames it
// found.
func PatchGIFDelays(b []byte, delays []int) ([]byte, int) {
	out := append([]byte(nil), b...)
	if len(out) < 13 || (string(out[:6]) != "GIF87a" && string(out[:6]) != "GIF89a") {
		return out, 0
	}
	pos := 13
	if out[10]&0x80 != 0 {
		pos += 3 * (1 << (int(out[10]&7) + 1))
	}
	skipSub := func(p int) int {
		for p < len(out) {
			n := int(out[p])
			p += 1 + n
			if n == 0 {
				break
			}
		}
		return p
	}
	frames := 0
	for pos < len(out) {
		switch out[pos] {
		case 0x3b:
			return out, frames
		case 0x21:
			if pos+2 >= len(out) {
				return out, frames
			}
			label := out[pos+1]
			if label == 0xf9 && pos+7 < len(out) && out[pos+2] == 4 {
				if frames < len(delays) {
					d := delays[frames]
					out[pos+4], out[pos+5] = byte(d), byte(d>>8)
				}
				frames++
			}
			pos = skipSub(pos + 2)
		case 0x2c:
			if pos+10 > len(out) {
				return out, frames
			}
			flags := out[pos+9]
			pos += 10
			if flags&0x80 != 0 {
				pos += 3 * (1 << (int(flags&7) + 1))
			}
			pos = skipSub(pos + 1) // LZW minimum code size, then the data
		default:
			return out, frames
		}
	}
	return out, frames
}
