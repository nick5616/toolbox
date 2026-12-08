package glam

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/imaging"
	"toolbox/core/proc"
	"toolbox/core/viz"
	"toolbox/modules/editstudio"
)

// The glam job (SPEC §8.3). A photo is staged (upright, ≤ 8192 px), its faces
// are read from the cache or found by the main window, and the picture is
// rendered by the editor's engine as a one-clip edit with a Glam plan; the
// host compiles the look (frontend/src/glam/plan.ts). Grids, before / after
// and strips are composited here in pure Go from stills the host renders.

// Seams for tests.
var (
	copyMetaFn  = copyMetadata
	runFFmpegFn = runFFmpeg
	nowFn       = time.Now
)

func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := decodeOptions(job.Options)
	if err != nil {
		return err
	}
	if err := o.validate(len(job.Inputs)); err != nil {
		return err
	}
	for _, in := range job.Inputs {
		if _, err := os.Stat(in); err != nil {
			return core.Errorf(core.CodeNotFound, "This photo doesn't exist any more").WithHint(filepath.Base(in)).WithCause(err)
		}
	}
	host := m.host()
	if err := host.WaitForHost(); err != nil {
		return core.Errorf(core.CodeToolFailed, "Open Toolbox's window to render").WithHint("Glam draws in the app's window")
	}
	switch o.Action {
	case ActionGrid:
		return m.runGrid(ctx, job, host, o)
	case ActionMove:
		return m.runMove(ctx, job, host, o)
	case ActionCompare:
		return m.runCompare(ctx, job, host, o)
	case ActionStrip:
		return m.runStrip(ctx, job, host, o)
	}
	return m.runSave(ctx, job, host, o)
}

// prepared is a staged photo with its face data.
type prepared struct {
	stage
	Faces, Parts string
	Date         string
}

func (m *Module) prepare(ctx context.Context, job *core.JobContext, host Host, input string) (prepared, error) {
	job.Progress(0, "Preparing the photo")
	st, err := m.ensureStage(ctx, input)
	if err != nil {
		return prepared{}, err
	}
	p := prepared{stage: st, Date: nowFn().Format("2006-01-02")}
	if fi, err := os.Stat(input); err == nil {
		p.Date = fi.ModTime().Format("2006-01-02")
	}
	job.Progress(0.05, "Finding faces")
	p.Faces, p.Parts, err = m.faceDataFor(ctx, job, host, st)
	return p, err
}

// baseDoc is a one-track, one-clip edit of the staged photo.
func baseDoc(w, h, fps int, endMs int64, staged string) editstudio.EditProject {
	clip := editstudio.Clip{Kind: "image", Path: staged, EndMs: endMs, ID: "c1", FxTarget: "clip", Fit: "fill", Blend: "normal", Slow: "blend", Volume: 1}
	return editstudio.EditProject{
		Version: 2, Aspect: "16:9", FPS: fps, Background: "#000000", ExportHeight: 1080,
		Markers: editstudio.MarkerState{Lanes: map[string]editstudio.LaneSettings{}, Hidden: []string{}, Moved: map[string]int64{}, Labels: map[string]string{}, Custom: []editstudio.CustomMarker{}},
		Sources: []editstudio.Source{},
		Tracks:  []editstudio.Track{{ID: "t1", Kind: "video", Name: "Video", Clips: []editstudio.Clip{clip}}},
		Size:    &editstudio.Size{W: w, H: h},
	}
}

// glamPlan is the plan's Glam part.
func glamPlan(p prepared, look string, amount float64, o Options) *viz.GlamPlan {
	return &viz.GlamPlan{
		LookJSON: look, Amount: amount, Seed: o.Seed, Faces: o.Faces.FacesString(),
		FaceData: p.Faces, Parts: p.Parts, Date: p.Date,
	}
}

// editPlan renders p's photo as a w × h picture (or as a clip of endMs for a stream).
func editPlan(p prepared, w, h, fps int, endMs int64, g *viz.GlamPlan) (viz.RenderPlan, error) {
	doc := baseDoc(w, h, fps, endMs, p.Path)
	pj, err := json.Marshal(doc)
	if err != nil {
		return viz.RenderPlan{}, fmt.Errorf("encode the edit: %w", err)
	}
	return viz.RenderPlan{
		Width: w, Height: h, FPS: fps, Mode: viz.ModeOpaque, StartMs: 0, EndMs: endMs,
		Edit: &viz.EditPlan{ProjectJSON: string(pj), Streams: map[string]viz.EditPlanStream{}, Images: map[string]string{"p:" + p.Path: p.Path}},
		Glam: g,
	}, nil
}

func stillPlan(p prepared, w, h int, g *viz.GlamPlan, format string, quality int) (viz.RenderPlan, error) {
	plan, err := editPlan(p, w, h, 30, 1000, g)
	if err != nil {
		return plan, err
	}
	plan.Still = &viz.StillPlan{AtMs: 0, Format: format, Quality: quality}
	return plan, nil
}

// renderStill renders one still and returns the file the host wrote.
func renderStill(ctx context.Context, job *core.JobContext, host Host, plan viz.RenderPlan) (viz.RenderOutput, error) {
	res, err := host.Render(ctx, job, plan)
	if err != nil {
		if ctx.Err() != nil {
			return res, fmt.Errorf("glam cancelled: %w", ctx.Err())
		}
		return res, err
	}
	if res.Path == "" {
		return res, core.Errorf(core.CodeInternal, "The renderer returned no picture")
	}
	return res, nil
}

func decodeFile(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", filepath.Base(path), err)
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		return nil, fmt.Errorf("decode %s: %w", filepath.Base(path), err)
	}
	return img, nil
}

var unsafeName = strings.NewReplacer("<", "", ">", "", ":", "", "\"", "", "/", "", "\\", "", "|", "", "?", "", "*", "")

// safeStem makes text usable in a file name.
func safeStem(s, fallback string) string {
	s = strings.TrimSpace(unsafeName.Replace(s))
	s = strings.Map(func(r rune) rune {
		if r < 32 {
			return -1
		}
		return r
	}, s)
	s = strings.Trim(s, ". ")
	if s == "" {
		return fallback
	}
	if r := []rune(s); len(r) > 80 {
		s = strings.TrimSpace(string(r[:80]))
	}
	return s
}

func outStem(input, lookJSON string) string {
	name := LookName(lookJSON)
	if name == "" {
		name = "Glam"
	}
	return safeStem(core.StemName(input)+" — "+name, "Glam")
}

// pictureExt is the output extension for the format option.
func pictureExt(input, format string) string {
	switch format {
	case "jpg":
		return ".jpg"
	case "png":
		return ".png"
	case "webp":
		return ".webp"
	}
	switch strings.ToLower(filepath.Ext(input)) {
	case ".jpg", ".jpeg":
		return ".jpg"
	case ".png", ".gif":
		return ".png"
	case ".webp":
		return ".webp"
	}
	return ".jpg" // HEIC, TIFF, BMP and the rest
}

// composedExt is the extension of pictures composed in Go (no WebP encoder).
func composedExt(input, format string) string {
	if pictureExt(input, format) == ".png" {
		return ".png"
	}
	return ".jpg"
}

func writeOutput(job *core.JobContext, dst string, data []byte, inputs ...string) error {
	if err := writeAtomic(dst, data); err != nil {
		return core.Errorf(core.CodeToolFailed, "Couldn't save the picture").WithCause(err)
	}
	if _, err := job.OutputFrom(dst, inputs...); err != nil {
		return fmt.Errorf("register output: %w", err)
	}
	return nil
}

// -- save -----------------------------------------------------------------------------------

func (m *Module) runSave(ctx context.Context, job *core.JobContext, host Host, o Options) error {
	input := job.Inputs[0]
	job.SetTitle("Glam — " + filepath.Base(input))
	p, err := m.prepare(ctx, job.Scoped(0, 0.3), host, input)
	if err != nil {
		return err
	}
	ext := pictureExt(input, o.Format)
	quality := 92
	if ext == ".webp" {
		quality = 90
	}
	plan, err := stillPlan(p, p.W, p.H, glamPlan(p, o.LookJSON, o.Amount, o), strings.TrimPrefix(ext, "."), quality)
	if err != nil {
		return err
	}
	job.Progress(0.3, "Giving the photo its look")
	res, err := renderStill(ctx, job.Scoped(0.3, 0.9), host, plan)
	if err != nil {
		return err
	}
	defer os.Remove(res.Path)
	switch res.Codec {
	case "png":
		ext = ".png"
	case "jpeg", "jpg":
		ext = ".jpg"
	case "webp":
		ext = ".webp"
	}
	dst := core.UniquePath(job.OutputDir, outStem(input, o.LookJSON), ext)
	if err := moveFile(res.Path, dst); err != nil {
		return core.Errorf(core.CodeToolFailed, "Couldn't save the picture").WithCause(err)
	}
	job.Progress(0.93, "Copying the photo's details")
	if err := copyMetaFn(ctx, job, input, dst); err != nil {
		if ctx.Err() != nil {
			_ = os.Remove(dst)
			return ctx.Err()
		}
		job.Logf("Couldn't copy the photo's details (EXIF): %v", err)
	}
	if _, err := job.OutputFrom(dst, input); err != nil {
		return fmt.Errorf("register output: %w", err)
	}
	job.Progress(1, "Saved "+filepath.Base(dst))
	return nil
}

// -- look grid ------------------------------------------------------------------------------

func (m *Module) runGrid(ctx context.Context, job *core.JobContext, host Host, o Options) error {
	input := job.Inputs[0]
	job.SetTitle("Look grid — " + filepath.Base(input))
	p, err := m.prepare(ctx, job.Scoped(0, 0.1), host, input)
	if err != nil {
		return err
	}
	g := o.Grid
	long := min(gridTileLong, 2400/g.Cols)
	tw, th := fitSize(p.W, p.H, long)
	tiles := make([]image.Image, 0, len(g.LooksJSON))
	labels := []string{}
	n := len(g.LooksJSON)
	for i, look := range g.LooksJSON {
		amount := o.Amount
		if len(g.Amounts) == n {
			amount = g.Amounts[i]
		}
		plan, err := stillPlan(p, tw, th, glamPlan(p, look, amount, o), "jpg", 95)
		if err != nil {
			return err
		}
		from, to := 0.1+0.8*float64(i)/float64(n), 0.1+0.8*float64(i+1)/float64(n)
		job.Progress(from, fmt.Sprintf("Look %d of %d", i+1, n))
		res, err := renderStill(ctx, job.Scoped(from, to), host, plan)
		if err != nil {
			return err
		}
		img, derr := decodeFile(res.Path)
		_ = os.Remove(res.Path)
		if derr != nil {
			return core.Errorf(core.CodeToolFailed, "Couldn't read a rendered tile").WithCause(derr)
		}
		tiles = append(tiles, img)
		labels = append(labels, LookName(look))
	}
	if !g.Labels {
		labels = nil
	}
	job.Progress(0.92, "Putting the grid together")
	grid := composeGrid(tiles, labels, g.Cols, tw, th)
	ext := composedExt(input, o.Format)
	data, err := encodeImage(grid, ext)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't encode the grid").WithCause(err)
	}
	dir := filepath.Join(job.OutputDir, "Grids")
	dst := core.UniquePath(dir, safeStem(core.StemName(input)+" — look grid", "look grid"), ext)
	if err := writeOutput(job, dst, data, input); err != nil {
		return err
	}
	job.Progress(1, "Saved "+filepath.Base(dst))
	return nil
}

// -- before / after -------------------------------------------------------------------------

func (m *Module) runCompare(ctx context.Context, job *core.JobContext, host Host, o Options) error {
	input := job.Inputs[0]
	job.SetTitle("Before and after — " + filepath.Base(input))
	p, err := m.prepare(ctx, job.Scoped(0, 0.25), host, input)
	if err != nil {
		return err
	}
	w, h := fitSize(p.W, p.H, compareLong)
	plan, err := stillPlan(p, w, h, glamPlan(p, o.LookJSON, o.Amount, o), "png", 0)
	if err != nil {
		return err
	}
	job.Progress(0.25, "Giving the photo its look")
	res, err := renderStill(ctx, job.Scoped(0.25, 0.8), host, plan)
	if err != nil {
		return err
	}
	after, err := decodeFile(res.Path)
	_ = os.Remove(res.Path)
	if err != nil {
		return core.Errorf(core.CodeToolFailed, "Couldn't read the rendered picture").WithCause(err)
	}
	orig, err := decodeFile(p.Path)
	if err != nil {
		return core.Errorf(core.CodeToolFailed, "Couldn't read the photo").WithCause(err)
	}
	before := scaleTo(orig, after.Bounds().Dx(), after.Bounds().Dy())
	if err := ctx.Err(); err != nil {
		return err
	}
	job.Progress(0.85, "Putting them together")
	out := composeCompare(before, after, o.Compare.Layout)
	ext := composedExt(input, o.Format)
	data, err := encodeImage(out, ext)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't encode the picture").WithCause(err)
	}
	dst := core.UniquePath(job.OutputDir, outStem(input, o.LookJSON), ext)
	if err := writeOutput(job, dst, data, input); err != nil {
		return err
	}
	job.Progress(1, "Saved "+filepath.Base(dst))
	return nil
}

// scaleTo returns img at w × h.
func scaleTo(img image.Image, w, h int) image.Image {
	if img.Bounds().Dx() == w && img.Bounds().Dy() == h {
		return img
	}
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	xdrawScale(dst, img)
	return dst
}

// -- photo strip ----------------------------------------------------------------------------

func (m *Module) runStrip(ctx context.Context, job *core.JobContext, host Host, o Options) error {
	job.SetTitle("Photo strip")
	n := len(job.Inputs)
	photos := make([]image.Image, 0, n)
	for i, input := range job.Inputs {
		from, to := float64(i)/float64(n)*0.9, float64(i+1)/float64(n)*0.9
		p, err := m.prepare(ctx, job.Scoped(from, from+(to-from)*0.3), host, input)
		if err != nil {
			return err
		}
		w, h := fitSize(p.W, p.H, 1600)
		plan, err := stillPlan(p, w, h, glamPlan(p, o.LookJSON, o.Amount, o), "png", 0)
		if err != nil {
			return err
		}
		job.Progress(from, fmt.Sprintf("Photo %d of %d", i+1, n))
		res, err := renderStill(ctx, job.Scoped(from+(to-from)*0.3, to), host, plan)
		if err != nil {
			return err
		}
		img, derr := decodeFile(res.Path)
		_ = os.Remove(res.Path)
		if derr != nil {
			return core.Errorf(core.CodeToolFailed, "Couldn't read a rendered photo").WithCause(derr)
		}
		photos = append(photos, img)
	}
	date := nowFn().Format("2006-01-02")
	text := ""
	if o.Strip != nil {
		text = strings.ReplaceAll(o.Strip.Text, "{date}", date)
	}
	job.Progress(0.92, "Making the strip")
	strip := composeStrip(photos, text)
	ext := composedExt(job.Inputs[0], o.Format)
	data, err := encodeImage(strip, ext)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't encode the strip").WithCause(err)
	}
	dst := core.UniquePath(job.OutputDir, "Photo strip "+date, ext)
	if err := writeOutput(job, dst, data, job.Inputs...); err != nil {
		return err
	}
	job.Progress(1, "Saved "+filepath.Base(dst))
	return nil
}

// -- make it move ---------------------------------------------------------------------------

// Move settings.
const (
	moveFPS      = 30
	moveLong     = 1080
	gifFPS       = 15
	gifWidth     = 480
	moveFinished = 0.8
)

// moveMuxArgs is FFmpeg's command line that turns the rendered stream into the
// MP4 (H.264, no audio). The stream is Annex-B H.264 (or MJPEG when the
// renderer fell back); frames bounds the length.
func moveMuxArgs(stream, codec string, frames, seconds int, dst string) []string {
	in := "h264"
	if codec == "mjpeg" {
		in = "mjpeg"
	}
	length := float64(seconds)
	if frames > 0 {
		length = float64(frames) / moveFPS
	}
	return []string{
		"-hide_banner", "-y", "-nostdin", "-loglevel", "error",
		"-f", in, "-framerate", fmt.Sprint(moveFPS), "-i", stream,
		"-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
		"-an", "-t", fmt.Sprintf("%.3f", length), "-movflags", "+faststart", dst,
	}
}

// moveGIFArgs makes the GIF from the MP4 with the two-pass palette. Both names
// are relative to FFmpeg's working directory (the job's TempDir).
func moveGIFArgs(mp4, dst string) []string {
	vf := fmt.Sprintf("fps=%d,scale=%d:-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5", gifFPS, gifWidth)
	return []string{"-hide_banner", "-y", "-nostdin", "-loglevel", "error", "-i", mp4, "-vf", vf, "-loop", "0", dst}
}

func (m *Module) runMove(ctx context.Context, job *core.JobContext, host Host, o Options) error {
	input := job.Inputs[0]
	job.SetTitle("Making it move — " + filepath.Base(input))
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	p, err := m.prepare(ctx, job.Scoped(0, 0.1), host, input)
	if err != nil {
		return err
	}
	secs := o.Move.Seconds
	w, h := fitSize(p.W, p.H, moveLong)
	plan, err := editPlan(p, w, h, moveFPS, int64(secs)*1000, glamPlan(p, o.LookJSON, o.Amount, o))
	if err != nil {
		return err
	}
	job.Progress(0.1, "Rendering the moving photo")
	res, err := renderStill(ctx, job.Scoped(0.1, moveFinished), host, plan)
	if err != nil {
		return err
	}
	defer os.Remove(res.Path)

	stem := outStem(input, o.LookJSON)
	tmpMP4 := "move.mp4"
	job.Progress(moveFinished, "Finishing the video")
	if err := runFFmpegFn(ctx, ffmpeg, moveMuxArgs(res.Path, res.Codec, res.Frames, secs, tmpMP4), job.TempDir); err != nil {
		return cancelledOr(ctx, "Couldn't make the video", err)
	}
	dir := filepath.Join(job.OutputDir, "Moving")
	dst := core.UniquePath(dir, stem, ".mp4")
	if err := moveFile(filepath.Join(job.TempDir, tmpMP4), dst); err != nil {
		return core.Errorf(core.CodeToolFailed, "Couldn't save the video").WithCause(err)
	}
	if _, err := job.OutputFrom(dst, input); err != nil {
		return fmt.Errorf("register output: %w", err)
	}
	if o.Move.GIF {
		job.Progress(0.92, "Making the GIF")
		// A GIF's palette is made from the MP4 in the TempDir (relative names).
		if err := runFFmpegFn(ctx, ffmpeg, moveGIFArgs(tmpMP4, "move.gif"), job.TempDir); err != nil {
			return cancelledOr(ctx, "Couldn't make the GIF", err)
		}
		gdst := core.UniquePath(dir, strings.TrimSuffix(filepath.Base(dst), ".mp4"), ".gif")
		if err := moveFile(filepath.Join(job.TempDir, "move.gif"), gdst); err != nil {
			return core.Errorf(core.CodeToolFailed, "Couldn't save the GIF").WithCause(err)
		}
		if _, err := job.OutputFrom(gdst, input); err != nil {
			return fmt.Errorf("register output: %w", err)
		}
	}
	job.Progress(1, "Saved "+filepath.Base(dst))
	return nil
}

func cancelledOr(ctx context.Context, msg string, err error) error {
	if ctx.Err() != nil {
		return fmt.Errorf("cancelled: %w", ctx.Err())
	}
	return core.Errorf(core.CodeToolFailed, "%s", msg).WithCause(err)
}

func runFFmpeg(ctx context.Context, ffmpeg string, args []string, dir string) error {
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: args, Dir: dir})
	if err != nil {
		return fmt.Errorf("ffmpeg: %w (%s)", err, strings.Join(res.StderrTail, " "))
	}
	return nil
}

// -- files ----------------------------------------------------------------------------------

// moveFile renames, falling back to a copy across volumes.
func moveFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	in, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	if err := os.WriteFile(dst, in, 0o644); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return os.Remove(src)
}

// copyMetadata copies the input's metadata to the saved file with ExifTool,
// except orientation (the pixels are upright already). Without ExifTool it
// logs that and does nothing.
func copyMetadata(ctx context.Context, job *core.JobContext, src, dst string) error {
	exiftool, err := job.Tool(deps.ExifTool)
	if err != nil {
		job.Logf("ExifTool isn't installed, so the saved photo has no copy of the original's details")
		return nil
	}
	if _, err := imaging.ToReadable(ctx, src); err != nil {
		return err
	}
	args := []string{"-m", "-overwrite_original", "-P", "-tagsFromFile", src, "-all:all", "-Orientation#=1", "-ThumbnailImage=", "-PreviewImage="}
	argFile := filepath.Join(job.TempDir, "exif-args.txt")
	if err := os.WriteFile(argFile, []byte(strings.Join(args, "\n")+"\n"), 0o600); err != nil {
		return fmt.Errorf("write exiftool arguments: %w", err)
	}
	res, err := proc.Run(ctx, proc.Spec{
		Path: exiftool, Args: []string{"-charset", "filename=utf8", "-@", argFile, dst}, Dir: job.TempDir,
	})
	if err != nil {
		return fmt.Errorf("exiftool: %w (%s)", err, strings.Join(res.StderrTail, " "))
	}
	return nil
}
