package workbench

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	stddraw "image/draw"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"golang.org/x/image/draw"

	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
	_ "image/gif"
	_ "image/jpeg"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/proc"
)

// "Make a timelapse": the wall's pictures, oldest first, as a GIF or an MP4.
// Every picture is oriented (EXIF) and fitted into one frame size, so the
// pictures can be different shapes.

// TimelapseFormat is what a timelapse is made as.
type TimelapseFormat string

const (
	FormatGIF TimelapseFormat = "gif"
	FormatMP4 TimelapseFormat = "mp4"
)

// Timelapse limits.
const (
	MinTimelapseFPS = 1
	MaxTimelapseFPS = 30
	MinTimelapseW   = 240
	MaxTimelapseW   = 1920
	MinFrames       = 2
)

// TimelapseOptions are a workbench-timelapse job's options. The inputs are
// the pictures, in order.
type TimelapseOptions struct {
	Name   string          `json:"name"` // the project's name, for the file name
	Format TimelapseFormat `json:"format"`
	FPS    int             `json:"fps"`   // pictures per second
	Width  int             `json:"width"` // px; the height follows the first picture
}

// DefaultTimelapseOptions is a 720 px GIF at 6 pictures a second.
func DefaultTimelapseOptions() TimelapseOptions {
	return TimelapseOptions{Format: FormatGIF, FPS: 6, Width: 720}
}

func checkTimelapse(o TimelapseOptions) error {
	if o.Format != FormatGIF && o.Format != FormatMP4 {
		return core.ValidationError("Choose GIF or MP4", map[string]string{"format": "Not an option"})
	}
	if o.FPS < MinTimelapseFPS || o.FPS > MaxTimelapseFPS {
		return core.ValidationError(fmt.Sprintf("Pictures per second must be %d to %d", MinTimelapseFPS, MaxTimelapseFPS), map[string]string{"fps": "Out of range"})
	}
	if o.Width < MinTimelapseW || o.Width > MaxTimelapseW {
		return core.ValidationError(fmt.Sprintf("Width must be %d to %d px", MinTimelapseW, MaxTimelapseW), map[string]string{"width": "Out of range"})
	}
	return nil
}

// MakeTimelapse submits a timelapse job over the wall's pictures (those that
// still exist), oldest first.
func (m *Module) MakeTimelapse(ctx context.Context, id string, o TimelapseOptions) ([]core.Job, error) {
	if m.d.Jobs == nil {
		return nil, core.Errorf(core.CodeInternal, "Jobs aren't available")
	}
	if err := checkTimelapse(o); err != nil {
		return nil, err
	}
	p, d, err := m.load(ctx, id)
	if err != nil {
		return nil, err
	}
	wall := slices.Clone(d.Wall)
	slices.SortStableFunc(wall, func(a, b Picture) int { return int(a.At - b.At) })
	var paths []string
	for _, w := range wall {
		if exists(w.Path) {
			paths = append(paths, w.Path)
		}
	}
	if len(paths) < MinFrames {
		return nil, core.ValidationError("Put at least two pictures on the wall first", nil)
	}
	o.Name = p.Name
	b, err := json.Marshal(o)
	if err != nil {
		return nil, fmt.Errorf("encode timelapse options: %w", err)
	}
	return m.d.Jobs.Submit(ctx, TimelapseModuleID, paths, string(b))
}

// TimelapseModule is the hidden module whose jobs make timelapses.
type TimelapseModule struct{ m *Module }

var _ core.Module = (*TimelapseModule)(nil)

// Descriptor implements core.Module.
func (t *TimelapseModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: TimelapseModuleID, Name: "Timelapse", Icon: "film", Category: core.CategoryMind,
		Status: core.StatusReady, Hidden: true, Requires: []string{"ffmpeg"},
		Accepts:      core.Accepts{Extensions: slices.Clone(pictureExts)},
		OutputSubdir: "Workbench", MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (t *TimelapseModule) Validate(inputs []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[TimelapseOptions](options)
	if err != nil {
		return err
	}
	if err := checkTimelapse(o); err != nil {
		return err
	}
	if len(inputs) < MinFrames {
		return core.ValidationError("A timelapse needs at least two pictures", nil)
	}
	return nil
}

// Run implements core.Module.
func (t *TimelapseModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[TimelapseOptions](job)
	if err != nil {
		return err
	}
	if err := checkTimelapse(o); err != nil {
		return err
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	name := safeNoteName(o.Name)
	job.SetTitle(name + " timelapse")

	w, h := 0, 0
	for i, in := range job.Inputs {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("timelapse cancelled: %w", err)
		}
		img, err := readPicture(ctx, in)
		if err != nil {
			return err
		}
		if i == 0 {
			w, h = frameSize(img.Bounds().Dx(), img.Bounds().Dy(), o.Width)
		}
		if err := writeFrame(filepath.Join(job.TempDir, fmt.Sprintf("f%04d.png", i+1)), img, w, h); err != nil {
			return err
		}
		job.Progress(0.7*float64(i+1)/float64(len(job.Inputs)), fmt.Sprintf("Preparing picture %d of %d", i+1, len(job.Inputs)))
	}

	ext := "." + string(o.Format)
	tmp := "out" + ext
	if err := runFFmpeg(ctx, job, ffmpeg, timelapseArgs(o, tmp)); err != nil {
		return err
	}
	final := core.UniquePath(job.OutputDir, name+" timelapse", ext)
	if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
		return fmt.Errorf("create output folder: %w", err)
	}
	if err := os.Rename(filepath.Join(job.TempDir, tmp), final); err != nil {
		return fmt.Errorf("move the timelapse into place: %w", err)
	}
	if _, err := job.Output(final); err != nil {
		return err
	}
	job.Progress(1, "Done")
	return nil
}

// frameSize is the video size: the width, and the height of the first picture's
// shape, both even (H.264).
func frameSize(pw, ph, width int) (int, int) {
	w := width &^ 1
	h := 0
	if pw > 0 {
		h = (ph * w / pw) &^ 1
	}
	if h < 2 {
		h = 2
	}
	return w, h
}

func timelapseArgs(o TimelapseOptions, out string) []string {
	in := []string{"-y", "-hide_banner", "-nostats", "-framerate", fmt.Sprint(o.FPS), "-i", "f%04d.png"}
	if o.Format == FormatGIF {
		return append(in, "-filter_complex", "split[a][b];[a]palettegen[p];[b][p]paletteuse", "-loop", "0", out)
	}
	return append(in, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", out)
}

// readPicture decodes a picture upright (HEIC through the engine).
func readPicture(ctx context.Context, path string) (image.Image, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "%s can't be opened", filepath.Base(path)).WithCause(err)
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "%s isn't a picture that can go in a timelapse", filepath.Base(path)).WithCause(err)
	}
	if !imaging.IsHEIC(path) {
		img = imaging.Orient(img, imaging.Orientation(readable))
	}
	return img, nil
}

// writeFrame fits img inside w × h on black and writes it as a PNG.
func writeFrame(path string, img image.Image, w, h int) error {
	canvas := image.NewNRGBA(image.Rect(0, 0, w, h))
	stddraw.Draw(canvas, canvas.Bounds(), image.NewUniform(color.Black), image.Point{}, stddraw.Src)
	sb := img.Bounds()
	sw, sh := sb.Dx(), sb.Dy()
	if sw < 1 || sh < 1 {
		return core.ValidationError("A picture has no pixels", nil)
	}
	scale := min(float64(w)/float64(sw), float64(h)/float64(sh))
	dw, dh := max(1, int(float64(sw)*scale)), max(1, int(float64(sh)*scale))
	dst := image.Rect((w-dw)/2, (h-dh)/2, (w-dw)/2+dw, (h-dh)/2+dh)
	draw.CatmullRom.Scale(canvas, dst, img, sb, draw.Over, nil)
	f, err := os.Create(path)
	if err != nil {
		return fmt.Errorf("create frame: %w", err)
	}
	if err := png.Encode(f, canvas); err != nil {
		f.Close()
		return fmt.Errorf("write frame: %w", err)
	}
	return f.Close()
}

func runFFmpeg(ctx context.Context, job *core.JobContext, ffmpeg string, args []string) error {
	var (
		mu         sync.Mutex
		lastStderr string
	)
	job.Progress(0.75, "Making the timelapse")
	res, err := proc.Run(ctx, proc.Spec{
		Path: ffmpeg, Args: args, Dir: job.TempDir,
		OnStderr: func(l string) {
			job.Log(core.StreamStderr, l)
			mu.Lock()
			lastStderr = l
			mu.Unlock()
		},
	})
	if ctxErr := ctx.Err(); ctxErr != nil {
		return fmt.Errorf("timelapse cancelled: %w", ctxErr)
	}
	if err != nil {
		var exitErr *exec.ExitError
		if !errors.As(err, &exitErr) {
			return fmt.Errorf("run ffmpeg: %w", err)
		}
		mu.Lock()
		msg := strings.TrimSpace(lastStderr)
		mu.Unlock()
		if msg == "" {
			msg = fmt.Sprintf("ffmpeg exited with code %d", res.ExitCode)
		}
		return core.Errorf(core.CodeToolFailed, "%s", msg).WithCause(err)
	}
	return nil
}
