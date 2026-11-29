package flipbook

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/imaging"
	"toolbox/core/media"
)

// The pipeline step "Make a stop-motion" (SPEC §8): the run's pictures (and
// videos, taken as frames) fitted to one size, optionally with a flipbook's
// drawings laid over them, then the §6 exporter.

// StepSize resolves a step's Size option. first is the first picture's size
// (used for "source"): made even and capped to 1920 x 1080, keeping its shape.
func StepSize(size string, first core.Size) (w, h int, err error) {
	if size != "source" {
		w, h, ok := PresetSize(size)
		if !ok {
			return 0, 0, fieldErr("size", fmt.Sprintf("Unknown size %q", size))
		}
		return w, h, nil
	}
	if first.W < 1 || first.H < 1 {
		return 0, 0, core.ValidationError("Couldn't read the first picture's size", nil)
	}
	w, h = first.W, first.H
	if w > 1920 || h > 1080 {
		s := math.Min(1920/float64(w), 1080/float64(h))
		w, h = int(float64(w)*s), int(float64(h)*s)
	}
	w, h = max(w&^1, MinDim), max(h&^1, MinDim)
	return w, h, nil
}

// PingPong returns the play order for n pictures: forwards, then back without
// repeating the two ends (1 2 3 4 3 2), so the loop turns smoothly.
func PingPong(n int) []int {
	order := make([]int, 0, 2*n)
	for i := 0; i < n; i++ {
		order = append(order, i)
	}
	for i := n - 2; i >= 1; i-- {
		order = append(order, i)
	}
	return order
}

type stepPic struct {
	path  string // a picture file, or a PNG frame cut from a video
	video bool
}

var videoExts = map[string]bool{}

func init() {
	for _, e := range core.VideoExtensions {
		videoExts[e] = true
	}
}

func isVideo(path string) bool { return videoExts[strings.ToLower(filepath.Ext(path))] }

// overlayInk lays ink layers over dst, enlarged to cover it (nearest
// neighbour, centred): the overlay's non-zero indexes replace pixels, bottom
// layer to top; its paper and photos are never drawn.
func overlayInk(dst *image.RGBA, od FlipDoc, layers map[string]InkBitmap) {
	W, H := dst.Bounds().Dx(), dst.Bounds().Dy()
	ow, oh := od.Width, od.Height
	s := math.Max(float64(W)/float64(ow), float64(H)/float64(oh))
	offX, offY := (float64(ow)*s-float64(W))/2, (float64(oh)*s-float64(H))/2
	var pal [MaxInkIndex + 1]color.RGBA
	for i, c := range od.Inks {
		r, g, b, _ := ParseHex(c)
		pal[i+1] = color.RGBA{r, g, b, 255}
	}
	for _, l := range od.Layers {
		bmp, ok := layers[l.ID]
		if l.Hidden || !ok || bmp.W < 1 || bmp.H < 1 || len(bmp.Data) < bmp.W*bmp.H {
			continue
		}
		for y := 0; y < H; y++ {
			sy := min(max(int(math.Floor((float64(y)+0.5+offY)/s)), 0), min(oh, bmp.H)-1)
			for x := 0; x < W; x++ {
				sx := min(max(int(math.Floor((float64(x)+0.5+offX)/s)), 0), min(ow, bmp.W)-1)
				if v := bmp.Data[sy*bmp.W+sx]; v != 0 && v <= MaxInkIndex {
					c := pal[v]
					o := y*dst.Stride + x*4
					dst.Pix[o], dst.Pix[o+1], dst.Pix[o+2], dst.Pix[o+3] = c.R, c.G, c.B, 255
				}
			}
		}
	}
}

// runStep is the "step" action.
func (m *Module) runStep(ctx context.Context, job *core.JobContext, jo JobOptions) error {
	o := *jo.Step
	if err := o.Validate(); err != nil {
		return err
	}
	// Order the inputs.
	items := gatherPictures(job.Inputs)
	how := o.Sort
	if how == SortInput {
		how = SortGiven
	}
	sortPictures(items, how)

	// The overlay flipbook (read-only).
	var (
		odoc    FlipDoc
		odir    string
		overlay bool
	)
	if o.Overlay != "" {
		var err error
		if odir, err = m.projectDir(ctx, o.Overlay); err != nil {
			return core.ValidationError("The flipbook to lay over the pictures doesn't exist any more", nil).WithCause(err)
		}
		if odoc, err = m.loadDoc(ctx, o.Overlay); err != nil {
			return err
		}
		overlay = true
	}

	needFF := o.Format == FormatMP4 || o.Format == FormatGIF
	var ffmpeg, ffprobe string
	var err error
	for _, it := range items {
		if isVideo(it.Path) {
			needFF = true
		}
	}
	if needFF {
		if ffmpeg, err = job.Tool(deps.FFmpeg); err != nil {
			return err
		}
	}
	if t, err := job.Tool(deps.FFprobe); err == nil {
		ffprobe = t
	}

	// The canvas size.
	var first core.Size
	if o.Size == "source" {
		p := items[0].Path
		if isVideo(p) {
			if ffprobe == "" {
				return core.Errorf(core.CodeDependencyMissing, "FFprobe is needed to read a video's size").WithHint("Install the Media pack in Settings → Tool packs")
			}
			info, err := media.Probe(ctx, ffprobe, p)
			if err != nil || info.Video == nil {
				return core.ValidationError("Couldn't read the first video's size", nil)
			}
			first = core.Size{W: info.Video.Width, H: info.Video.Height}
		} else if first, err = imaging.Size(p); err != nil {
			return err
		}
	}
	w, h, err := StepSize(o.Size, first)
	if err != nil {
		return err
	}
	paper := o.Paper
	if paper == "" {
		paper = DefaultPaper
	}

	// The pictures: files as they are, videos cut into frames at the step's speed.
	e := &exporter{m: m, job: job}
	var pics []stepPic
	skipped := 0
	for k, it := range items {
		if len(pics) >= MaxFrames {
			skipped++
			continue
		}
		if !isVideo(it.Path) {
			pics = append(pics, stepPic{path: it.Path})
			continue
		}
		e.workDir = filepath.Join(job.TempDir, fmt.Sprintf("v%d", k))
		if err := os.MkdirAll(e.workDir, 0o755); err != nil {
			return err
		}
		endMs := 0
		if ffprobe != "" {
			if info, err := media.Probe(ctx, ffprobe, it.Path); err == nil && info.DurationMs > 0 {
				endMs = int(info.DurationMs)
				if n := VideoFrames(0, endMs, o.FPS, 1); n > MaxFrames-len(pics) {
					endMs = LongestVideoRangeMs(MaxFrames-len(pics), o.FPS, 1)
				}
			}
		}
		names, err := e.extractVideoFrames(ctx, ffmpeg, it.Path, 0, endMs, o.FPS, 1, w, h, MaxFrames-len(pics), 0, 0)
		if err != nil {
			return err
		}
		for _, n := range names {
			pics = append(pics, stepPic{path: filepath.Join(e.workDir, n), video: true})
		}
	}
	e.workDir = ""
	if skipped > 0 {
		job.Logf("%d pictures were left out: a flipbook holds at most %d frames", skipped, MaxFrames)
	}
	if len(pics) == 0 {
		return core.ValidationError("There are no pictures to animate", nil)
	}
	order := make([]int, len(pics))
	for i := range order {
		order[i] = i
	}
	if o.PingPong && len(pics) > 2 {
		order = PingPong(len(pics))
		if len(order) > MaxFrames {
			order = order[:MaxFrames]
		}
	}

	doc := FlipDoc{Version: DocVersion, Width: w, Height: h, FPS: o.FPS, Loop: true, Paper: paper, Frames: make([]FlipFrame, len(order))}
	for i := range doc.Frames {
		doc.Frames[i] = FlipFrame{ID: NewID(), Hold: o.Hold, Inked: []string{}}
	}
	var (
		ovMu     sync.Mutex
		ovLayers = map[int]map[string]InkBitmap{}
	)
	overlayLayers := func(i int) map[string]InkBitmap {
		fi := i % len(odoc.Frames)
		ovMu.Lock()
		defer ovMu.Unlock()
		if l, ok := ovLayers[fi]; ok {
			return l
		}
		l := m.readInkLayers(odir, odoc.Frames[fi], job)
		ovLayers[fi] = l
		return l
	}
	src := frameSource{
		Doc: doc, Photos: true,
		Render: func(i int) (*image.RGBA, error) {
			p := pics[order[i]]
			var img image.Image
			if p.video {
				f, err := os.Open(p.path)
				if err != nil {
					return nil, err
				}
				defer f.Close()
				if img, err = png.Decode(f); err != nil {
					return nil, fmt.Errorf("read a video frame: %w", err)
				}
			} else {
				var err error
				if img, err = decodePicture(ctx, p.path); err != nil {
					return nil, fmt.Errorf("%s: %w", filepath.Base(p.path), err)
				}
			}
			out := fitPicture(img, w, h, o.Fit, paper)
			if overlay {
				overlayInk(out, odoc, overlayLayers(i))
			}
			return out, nil
		},
	}
	job.SetTitle(exportStem(o.Name, "Stop-motion"))
	ex := ExportOptions{Format: o.Format, From: 0, To: -1, Scale: o.Scale, Pad: o.Pad, Loops: o.Loops}
	e = &exporter{m: m, job: job, src: src, o: ex, stem: exportStem(o.Name, "Stop-motion"), sources: job.Inputs}
	return e.run(ctx)
}
