package overprint

// A clip to share: a stretch of a print as a short video, with its sound. The
// window paints the frames (frontend/src/blocks/press-clip) from a spec it
// staged; the sound is the print's own export, cut to the same stretch.

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/deps"
	"toolbox/core/proc"
	"toolbox/core/viz"
)

// ClipChoice is what to film: a stretch of the print, in seconds, and a shape.
type ClipChoice struct {
	Format string  `json:"format"` // tall | square | wide
	FPS    int     `json:"fps"`    // 30 | 60
	From   float64 `json:"from"`   // seconds into the print
	// Frames long; the sound is cut to exactly these.
	Frames int `json:"frames"`
	// Spec is the staged picture data (StageClip).
	Spec string `json:"spec"`
}

const (
	minClipSec  = 3
	maxClipSec  = 60
	maxClipSpec = 8 << 20
)

var clipSizes = map[string][2]int{"tall": {1080, 1920}, "square": {1080, 1080}, "wide": {1920, 1080}}

// filmer is the window's renderer (*viz.RenderBroker).
type filmer interface {
	Render(ctx context.Context, job *core.JobContext, plan viz.RenderPlan) (viz.RenderOutput, error)
}

// seconds is how long the clip runs.
func (c ClipChoice) seconds() float64 { return float64(c.Frames) / float64(c.FPS) }

func (c ClipChoice) check() error {
	if _, ok := clipSizes[c.Format]; !ok {
		return core.ValidationError("Pick tall, square or wide", nil)
	}
	if c.FPS != 30 && c.FPS != 60 {
		return core.ValidationError("A clip runs at 30 or 60 frames a second", nil)
	}
	if !(c.From >= 0) || c.From > 3600 {
		return core.ValidationError("The clip starts outside the print", nil)
	}
	if c.Frames < 1 || c.seconds() > maxClipSec+0.05 || c.seconds() < minClipSec-0.05 {
		return core.ValidationError(fmt.Sprintf("A clip lasts %d to %d seconds", minClipSec, maxClipSec), nil)
	}
	return nil
}

func (m *Module) clipDir() string { return filepath.Join(m.cfg.StateDir, "overprint-clips") }

// StageClip keeps what the window says a clip looks like until its job takes it.
func (s *Service) StageClip(spec string) (string, error) {
	if len(spec) > maxClipSpec || !json.Valid([]byte(spec)) {
		return "", core.ValidationError("That clip can't be read", nil)
	}
	dir := s.m.clipDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("stage clip: %w", err)
	}
	// what a cancelled or failed clip left behind
	sweepClips(dir, time.Now().Add(-24*time.Hour))
	p := filepath.Join(dir, core.NewID()+".json")
	if err := os.WriteFile(p, []byte(spec), 0o600); err != nil {
		return "", fmt.Errorf("stage clip: %w", err)
	}
	return p, nil
}

func sweepClips(dir string, before time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if info, err := e.Info(); err == nil && filepath.Ext(e.Name()) == ".json" && info.ModTime().Before(before) {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// stagedClip reports whether a path is one of our own staged specs.
func (m *Module) stagedClip(path string) bool {
	return filepath.Dir(path) == m.clipDir() && filepath.Ext(path) == ".json"
}

// Clip queues filming a stretch of a print into <library>/Overprint.
func (s *Service) Clip(doc Document, id, name string, c ClipChoice) ([]core.Job, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	if err := c.check(); err != nil {
		return nil, err
	}
	built := BuildScore(doc, doc.Prints[i], s.m.look)
	var inputs []string
	for _, src := range built.Score.Sources {
		if !slices.Contains(inputs, src.Path) {
			inputs = append(inputs, src.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("There's nothing on this print to film", nil)
	}
	raw, err := json.Marshal(Options{Action: "clip", Name: name, Doc: &doc, Print: id, Clip: &c})
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

func (m *Module) runClip(ctx context.Context, job *core.JobContext, o Options) error {
	if o.Doc == nil || o.Clip == nil {
		return core.ValidationError("There's nothing to film", nil)
	}
	c := *o.Clip
	if err := c.check(); err != nil {
		return err
	}
	i := slices.IndexFunc(o.Doc.Prints, func(p Print) bool { return p.ID == o.Print })
	if i < 0 {
		return core.ValidationError("That print is gone", nil)
	}
	p := o.Doc.Prints[i]
	if !m.stagedClip(c.Spec) {
		return core.ValidationError("That clip's picture is gone: make it again", nil)
	}
	if _, err := os.Stat(c.Spec); err != nil {
		return core.ValidationError("That clip's picture is gone: make it again", nil)
	}
	host, ok := m.cfg.Host.(filmer)
	if !ok {
		return core.Errorf(core.CodeInternal, "There's nothing to draw the clip with")
	}
	if err := m.cfg.Host.HostError(); err != nil {
		return err
	}
	name := strings.TrimSpace(o.Name)
	if name == "" {
		name = p.Name
	}
	job.SetTitle("Filming " + name)
	if m.cfg.Resolve == nil {
		return core.ErrDependencyMissing("ffmpeg", "FFmpeg")
	}
	ffmpeg, err := m.cfg.Resolve(ctx, deps.FFmpeg)
	if err != nil {
		return err
	}
	mix, err := m.clipMix(ctx, job.Scoped(0, 0.25), *o.Doc, clipped(p, c.From, c.From+c.seconds()))
	if err != nil {
		return err
	}
	sound := filepath.Join(job.TempDir, "clip.wav")
	if _, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: cutArgs(mix, sound, c.From, c.seconds())}); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't cut the sound").WithCause(err)
	}
	size := clipSizes[c.Format]
	out, err := host.Render(ctx, job.Scoped(0.25, 0.92), viz.RenderPlan{
		Width: size[0], Height: size[1], FPS: c.FPS, EndMs: int64(math.Round(c.seconds() * 1000)),
		Mode: viz.ModeOpaque, Clip: &viz.ClipPlan{SpecPath: c.Spec},
	})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
		return core.ValidationError("The Library folder can't be written to", nil).WithCause(err)
	}
	tmp := filepath.Join(job.TempDir, "clip.mp4")
	job.Progress(0.92, "Finishing the video")
	if _, err := proc.Run(ctx, proc.Spec{
		Path: ffmpeg, Args: muxArgs(out, sound, tmp, c),
		OnStdout: func(line string) {
			var n int
			if _, err := fmt.Sscanf(line, "frame=%d", &n); err == nil {
				job.Progress(0.92+0.07*float64(n)/float64(c.Frames), "Finishing the video")
			}
		},
		OnStderr: func(line string) { job.Log(core.StreamStderr, line) },
	}); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't make the video").WithCause(err)
	}
	to := core.UniquePath(job.OutputDir, export.SafeName(name)+" clip "+c.Format, ".mp4")
	if err := copyFile(tmp, to); err != nil {
		return fmt.Errorf("save the clip: %w", err)
	}
	if _, err := job.OutputFrom(to, job.Inputs...); err != nil {
		return err
	}
	_ = os.Remove(c.Spec)
	return job.SetResult(ExportResult{Dir: job.OutputDir, Seconds: c.seconds(), Notes: []string{}})
}

// muxArgs joins the painted stream and the sound into an MP4 a phone plays:
// H.264 4:2:0 in video range and BT.709, and AAC. The stream is encoded again
// because the window's has no timestamps (copied, FFmpeg can't place its
// frames), and a JPEG stream has a still picture's colours.
func muxArgs(out viz.RenderOutput, sound, to string, c ClipChoice) []string {
	format, from := "h264", ""
	if out.Codec == "mjpeg" {
		format, from = "mjpeg", "in_color_matrix=bt601:in_range=pc:"
	}
	fps := strconv.Itoa(c.FPS)
	return []string{
		"-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-progress", "pipe:1", "-nostats",
		"-f", format, "-framerate", fps, "-i", out.Path, "-i", sound, "-map", "0:v:0", "-map", "1:a:0",
		"-vf", "setpts=N/(" + fps + "*TB),scale=" + from + "out_color_matrix=bt709:out_range=tv,format=yuv420p",
		"-r", fps, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
		"-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
		"-c:a", "aac", "-b:a", "192k", "-t", strconv.FormatFloat(c.seconds(), 'f', 6, 64),
		"-movflags", "+faststart", to,
	}
}

// cutArgs takes a stretch out of the mix, sample-accurate, with a short fade at
// each end.
func cutArgs(mix, to string, from, seconds float64) []string {
	f := func(v float64) string { return strconv.FormatFloat(v, 'f', 6, 64) }
	out := math.Min(1.2, seconds/4)
	return []string{
		"-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", mix,
		"-af", fmt.Sprintf("atrim=start=%s:duration=%s,asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st=%s:d=%s,apad=whole_dur=%s",
			f(from), f(seconds), f(seconds-out), f(out), f(seconds)),
		"-c:a", "pcm_s24le", to,
	}
}

// Bars of the print kept ahead of a clip, so echoes and fades are already going.
const leadBars = 8

// barAtSec is the other way round from secAt.
func barAtSec(legs []Leg, sec float64) float64 {
	if len(legs) == 0 {
		return 0
	}
	l := legs[0]
	for _, x := range legs {
		if x.Sec > sec+1e-9 {
			break
		}
		l = x
	}
	return l.Bar + (sec-l.Sec)*l.BPM/240
}

// clipped is the print with only what a stretch of it can hear, ending just
// after the stretch: everything keeps its place, and the rest isn't rendered.
func clipped(p Print, from, to float64) Print {
	legs := legsOf(p)
	first := barAtSec(legs, from) - leadBars
	end := math.Ceil(barAtSec(legs, to)) + 1
	if end >= math.Max(p.Bars, endOfPrint(p)) {
		end = math.Max(p.Bars, endOfPrint(p))
	}
	out := p
	out.Blocks = []arrange.Block{}
	for _, b := range p.Blocks {
		if b.Bar+b.Bars > first && b.Bar < end {
			b.Bars = math.Min(b.Bars, end-b.Bar)
			out.Blocks = append(out.Blocks, b)
		}
	}
	// Sections past the end stay, empty: a gliding tempo reads the next one's.
	out.Sections = slices.Clone(p.Sections)
	for i, s := range out.Sections {
		out.Sections[i].Bar = math.Min(s.Bar, end)
		out.Sections[i].Bars = math.Max(0, math.Min(s.Bars, end-s.Bar))
	}
	out.Bars = end
	return out
}

// clipMix is the print as it would be exported (the mastered mix), kept in the
// job's own folder: nothing of it reaches the Library.
func (m *Module) clipMix(ctx context.Context, job *core.JobContext, doc Document, p Print) (string, error) {
	built := BuildScore(doc, p, m.look)
	if len(built.Missing) > 0 {
		return "", core.Errorf(core.CodeNotFound, "A sound has moved or been deleted: %s", filepath.Base(built.Missing[0])).
			WithHint("Relink it, then try again")
	}
	if warps := m.warps(p, built.Score); len(warps) > 0 {
		if err := m.cfg.Work.Warp(ctx, job.Scoped(0, 0.3), warps); err != nil {
			return "", err
		}
	}
	ffmpeg, err := m.cfg.Resolve(ctx, deps.FFmpeg)
	if err != nil {
		return "", err
	}
	inner := job.Scoped(0.3, 1)
	quiet := core.NewJobContext(core.JobContext{ID: job.ID, ModuleID: job.ModuleID, Inputs: job.Inputs, OutputDir: job.TempDir, TempDir: job.TempDir}, core.JobHooks{
		Progress: inner.Progress,
		Log:      inner.Log,
		Output:   func(path string) (core.Output, error) { return core.Output{Path: path}, nil },
	})
	res, err := export.Run(ctx, quiet, m.input(p, built), m.cfg.Host, ffmpeg, export.Options{
		Dir: job.TempDir, Name: "mix", Mix: []string{"wav"}, AskUsed: doc.AskUsed, TargetLUFS: m.hostLoudness(doc),
	})
	if err != nil {
		return "", err
	}
	for _, f := range res.Files {
		if f.Kind == export.KindMix {
			return f.Path, nil
		}
	}
	return "", core.Errorf(core.CodeInternal, "The sound didn't come out")
}
