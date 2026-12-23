// Package material is what the three page-and-kit steps (Loop kit, Living
// page, Print and fold) share: which of the incoming files are sounds, what
// each one is, its tempo, its samples and how to cut it into loops.
package material

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
	"toolbox/core/proc"
	"toolbox/modules/arrangework"
)

// Rate is the sample rate everything is decoded to.
const Rate = 44100

// Exts are what the steps take: sounds, sheets and pictures.
var Exts = append(slices.Clone(core.AudioExtensions), ".json", ".png")

// Sound is one incoming sound.
type Sound struct {
	Path  string
	Name  string // a short name for people: the part, else the file
	Piece string // the piece it belongs to ("" = a loose sound)
	Role  arrange.Role
	Track *arrange.Track // nil until Listen
}

// Set is everything a step was given.
type Set struct {
	Sounds   []Sound
	Sheets   []export.Sheet
	Pictures []string
	BPM      float64
	Key      string
}

// exportName is "<piece> <tempo>bpm <part>", the way exports name files.
var exportName = regexp.MustCompile(`^(.*?)\s*(\d+(?:\.\d+)?)bpm\s*(.*)$`)

// Split reads a file name into the piece it belongs to, the tempo it says (0 =
// none) and the part.
func Split(path string) (piece string, bpm float64, part string) {
	n := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	if m := exportName.FindStringSubmatch(n); m != nil {
		bpm, _ = strconv.ParseFloat(m[2], 64)
		return strings.TrimSpace(m[1]), bpm, strings.TrimSpace(m[3])
	}
	return "", 0, n
}

// PieceName is what to call something made from these files when nobody named
// it: the piece an export file belongs to, else the folder they came in, else
// the file itself.
func PieceName(paths []string) string {
	if len(paths) == 0 {
		return ""
	}
	piece, _, part := Split(paths[0])
	if piece != "" {
		return piece
	}
	if len(paths) == 1 {
		return part
	}
	// two folders of stems are two songs: name both
	var from []string
	for _, p := range paths {
		n := strings.TrimSpace(strings.TrimSuffix(filepath.Base(filepath.Dir(p)), "stems"))
		if !slices.Contains(from, n) {
			from = append(from, n)
		}
	}
	if len(from) > 2 {
		return part
	}
	return strings.Join(from, " and ")
}

// Read sorts the files a step was given. The unmastered mix of an export is
// left out when its stems came with it.
func Read(paths []string) (Set, error) {
	var s Set
	for _, p := range paths {
		if _, err := os.Stat(p); err != nil {
			return s, core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(p))
		}
		switch strings.ToLower(filepath.Ext(p)) {
		case ".png":
			s.Pictures = append(s.Pictures, p)
		case ".json":
			b, err := os.ReadFile(p)
			if err != nil {
				return s, core.Errorf(core.CodeNotFound, "Couldn't read %s", filepath.Base(p))
			}
			var sh export.Sheet
			if json.Unmarshal(b, &sh) == nil && (sh.TempoBPM > 0) {
				s.Sheets = append(s.Sheets, sh)
			}
		default:
			if !slices.Contains(core.AudioExtensions, strings.ToLower(filepath.Ext(p))) {
				continue
			}
			piece, bpm, part := Split(p)
			name := part
			if name == "" {
				name = piece
			}
			s.Sounds = append(s.Sounds, Sound{Path: p, Name: name, Piece: piece, Role: tracks.GuessRole(part + ".wav")})
			if bpm > 0 && s.BPM == 0 {
				s.BPM = bpm
			}
		}
	}
	for _, sh := range s.Sheets {
		if s.BPM == 0 {
			s.BPM = sh.TempoBPM
		}
		if s.Key == "" {
			s.Key = sh.Key
		}
	}
	return s, nil
}

// Stems drops whole mixes when there are parts to work with.
func (s Set) Stems() []Sound {
	var parts []Sound
	for _, x := range s.Sounds {
		n := strings.ToLower(x.Name)
		if x.Piece != "" && (n == "" || n == strings.ToLower(x.Piece) || n == "unmastered" || n == "hook") {
			continue
		}
		parts = append(parts, x)
	}
	if len(parts) == 0 {
		return s.Sounds
	}
	return parts
}

// Listen prepares every sound (cached), then fills in tracks, roles, tempo and key.
func (s *Set) Listen(ctx context.Context, job *core.JobContext, work *arrangework.Module) error {
	if work == nil {
		return core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	if len(s.Sounds) == 0 {
		return core.ValidationError("There are no sounds here", nil)
	}
	if len(s.Sounds) > arrangework.MaxPrepare {
		return core.ValidationError("At most 64 sounds at a time", nil)
	}
	d := arrangework.PrepareData{}
	for _, x := range s.Sounds {
		d.Files = append(d.Files, arrangework.PrepareFile{Path: x.Path, Role: x.Role})
	}
	if err := work.EnsurePrepared(ctx, job, d); err != nil {
		return err
	}
	var drum, any float64
	for i := range s.Sounds {
		x := &s.Sounds[i]
		t, err := work.Tracks().Track(x.Path)
		if err != nil || t == nil {
			return core.Errorf(core.CodeNotFound, "Couldn't listen to %s", filepath.Base(x.Path))
		}
		x.Track = t
		if x.Role == "" {
			x.Role = Guess(t)
		}
		if t.Grid.BPM > 0 {
			if any == 0 {
				any = t.Grid.BPM
			}
			if x.Role == arrange.RoleDrums && drum == 0 {
				drum = t.Grid.BPM
			}
		}
		if s.Key == "" && x.Role != arrange.RoleDrums {
			s.Key = t.Key
		}
	}
	for _, v := range []float64{s.BPM, drum, any, 100} {
		if v > 0 {
			s.BPM = math.Round(v*100) / 100
			break
		}
	}
	return nil
}

// Guess reads a role from how a sound is made, when its name says nothing.
func Guess(t *arrange.Track) arrange.Role {
	mean := func(v []float32) float64 {
		s := 0.0
		for _, x := range v {
			s += float64(x)
		}
		return s / math.Max(1, float64(len(v)))
	}
	switch {
	case t.DurationMs < 1500:
		return arrange.RoleOneShot
	case mean(t.Body.Low) > 0.6 && mean(t.Body.Noise) < 0.3:
		return arrange.RoleBass
	case mean(t.Body.Noise) > 0.4:
		return arrange.RoleDrums
	case len(t.Notes) > 4:
		return arrange.RoleLead
	}
	return arrange.RoleMusic
}

// PCM is stereo sound at Rate.
type PCM [2][]float64

// Len is its length in frames.
func (p PCM) Len() int { return len(p[0]) }

// Decode reads any audio file as stereo at Rate.
func Decode(ctx context.Context, ffmpeg, path, tmp string) (PCM, error) {
	f, err := os.CreateTemp(tmp, "dec-*.wav")
	if err != nil {
		return PCM{}, core.Errorf(core.CodeInternal, "Couldn't make a scratch file").WithCause(err)
	}
	out := f.Name()
	_ = f.Close()
	defer os.Remove(out)
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{
		"-hide_banner", "-nostdin", "-v", "error", "-y", "-i", path, "-vn", "-ac", "2", "-ar", strconv.Itoa(Rate), "-c:a", "pcm_f32le", out,
	}})
	if err != nil {
		if ctx.Err() != nil {
			return PCM{}, ctx.Err()
		}
		return PCM{}, core.Errorf(core.CodeToolFailed, "FFmpeg couldn't read %s", filepath.Base(path)).WithHint(strings.Join(res.StderrTail, "\n")).WithCause(err)
	}
	l, r, _, err := wav.ReadAll(out)
	if err != nil {
		return PCM{}, core.Errorf(core.CodeInternal, "Couldn't read the decoded sound").WithCause(err)
	}
	return PCM{l, r}, nil
}

// Cut copies n frames from `from`, going round the sound if it is shorter.
func (p PCM) Cut(from, n int) PCM {
	var out PCM
	length := p.Len()
	for c := range 2 {
		out[c] = make([]float64, n)
		if length == 0 {
			continue
		}
		for i := range n {
			out[c][i] = p[c][((from+i)%length+length)%length]
		}
	}
	return out
}

// Declick fades the first and last few milliseconds so a cut never ticks.
func (p PCM) Declick() PCM {
	n := min(Rate*4/1000, p.Len()/2)
	for c := range 2 {
		for i := range n {
			g := float64(i) / float64(n)
			p[c][i] *= g
			p[c][p.Len()-1-i] *= g
		}
	}
	return p
}

// Level is the RMS of both sides.
func (p PCM) Level() float64 {
	s := 0.0
	for c := range 2 {
		for _, v := range p[c] {
			s += v * v
		}
	}
	return math.Sqrt(s / math.Max(1, float64(2*p.Len())))
}

// Peak is the largest sample.
func (p PCM) Peak() float64 {
	m := 0.0
	for c := range 2 {
		for _, v := range p[c] {
			m = math.Max(m, math.Abs(v))
		}
	}
	return m
}

// Gain multiplies every sample.
func (p PCM) Gain(g float64) PCM {
	for c := range 2 {
		for i := range p[c] {
			p[c][i] *= g
		}
	}
	return p
}

// Write saves it as a 24-bit WAV.
func Write(path string, p PCM) error {
	if err := wav.Write(path, Rate, wav.PCM24, p[0], p[1]); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the file; is the disk full?").WithCause(err)
	}
	return nil
}

// Envelope is n peak values, 0..1 of the loudest.
func (p PCM) Envelope(n int) []float64 {
	out := make([]float64, n)
	top := 0.0
	for i := range n {
		a, b := i*p.Len()/n, (i+1)*p.Len()/n
		for k := a; k < b; k++ {
			out[i] = math.Max(out[i], math.Max(math.Abs(p[0][k]), math.Abs(p[1][k])))
		}
		top = math.Max(top, out[i])
	}
	if top > 0 {
		for i := range out {
			out[i] /= top
		}
	}
	return out
}

// Loop is one stretch of a sound, a whole number of bars long.
type Loop struct {
	Sound int // index in the list it was cut from
	At    int // which stretch of the sound (0 = the first)
	Audio PCM
}

// BarFrames is one bar at bpm.
func BarFrames(bpm float64) float64 { return 240 / bpm * Rate }

// sketch is a loop in a few numbers, to tell loops apart.
func sketch(p PCM) []float64 {
	out := p.Envelope(32)
	lv := p.Level()
	cross := 0.0
	for i := 1; i < p.Len(); i++ {
		if (p[0][i] >= 0) != (p[0][i-1] >= 0) {
			cross++
		}
	}
	return append(out, lv*4, cross/math.Max(1, float64(p.Len()))*20)
}

func apart(a, b []float64) float64 {
	s := 0.0
	for i := range a {
		s += (a[i] - b[i]) * (a[i] - b[i])
	}
	return math.Sqrt(s)
}

// Loops cuts a sound on its bars into `bars`-long loops and keeps up to `keep`
// that are unlike each other, in song order. A sound shorter than one loop is
// filled by going round. Silence is never kept.
func Loops(p PCM, track *arrange.Track, bpm float64, bars, keep int) []Loop {
	n := int(math.Round(BarFrames(bpm) * float64(bars)))
	if p.Len() == 0 || n <= 0 {
		return nil
	}
	first := 0
	if track != nil && track.Grid.FirstMs > 0 {
		first = int(track.Grid.FirstMs / 1000 * Rate)
	}
	count := int(math.Round(float64(p.Len()-first)/float64(n) + 0.3))
	count = max(1, min(count, 96))
	var all []Loop
	var sk [][]float64
	top := 0.0
	for i := range count {
		c := p.Cut(first+i*n, n)
		lv := c.Level()
		if lv < 0.002 {
			continue
		}
		top = math.Max(top, lv)
		all = append(all, Loop{At: i, Audio: c.Declick()})
		sk = append(sk, sketch(c))
	}
	if len(all) == 0 {
		return nil
	}
	// the fullest first, then whatever is furthest from everything kept
	best := 0
	for i := range all {
		if all[i].Audio.Level() > all[best].Audio.Level() {
			best = i
		}
	}
	got := []int{best}
	for len(got) < keep && len(got) < len(all) {
		far, at := 0.12, -1 // nearer than this is the same loop again
		for i := range all {
			near := math.Inf(1)
			for _, k := range got {
				near = math.Min(near, apart(sk[i], sk[k]))
			}
			if near > far && all[i].Audio.Level() > top*0.15 {
				far, at = near, i
			}
		}
		if at < 0 {
			break
		}
		got = append(got, at)
	}
	slices.Sort(got)
	out := make([]Loop, len(got))
	for i, k := range got {
		out[i] = all[k]
	}
	return out
}

// StepItems are the items a together step reads. When an earlier step already
// gathered the files into one, the members carry nothing for this step and the
// gathered item holds it all.
func StepItems(req core.StepRequest) []core.StepItem {
	for _, it := range req.Items {
		if len(it.Files) > 0 {
			return req.Items
		}
	}
	return []core.StepItem{req.Item}
}
