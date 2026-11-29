package flipbook

import (
	"archive/zip"
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"unicode"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/media"
	"toolbox/core/par"
	"toolbox/core/proc"
)

// PackageFormat is the .flipbook file's format tag; the number is its version.
const (
	PackageFormatPrefix = "toolbox-flipbook/"
	PackageVersion      = 1
)

// exportResult is the job result of an MP4/GIF export or step.
type exportResult struct {
	Frames  int     `json:"frames"`
	Seconds float64 `json:"seconds"`
}

// frameSource is what the exporters render from: the project's frames, or the
// pipeline step's pictures.
type frameSource struct {
	// Doc carries the geometry, speed and paper; Doc.Frames are the frames to
	// export (the chosen range).
	Doc FlipDoc
	// Render composites frame i at 1x.
	Render func(i int) (*image.RGBA, error)
	// Ink returns frame i's decoded layers; non-nil only when no frame has a
	// photo (the pure-Go GIF writer needs nothing else).
	Ink func(i int) (map[string]InkBitmap, error)
	// Photos reports whether any frame has a photo or picture backdrop.
	Photos bool
}

// exporter runs one export from a frameSource.
type exporter struct {
	m       *Module
	job     *core.JobContext
	src     frameSource
	o       ExportOptions
	stem    string
	audio   func() (AudioPlan, error) // nil = no sound track
	sources []string                  // lineage inputs of every output
	workDir string                    // FFmpeg's cwd; "" = the job's TempDir
}

// exportStem is the output's base name: the chosen name or the fallback,
// cleaned for use as a file name.
func exportStem(name, fallback string) string {
	pick := strings.TrimSpace(name)
	if pick == "" {
		pick = fallback
	}
	pick = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, pick)
	pick = strings.Trim(strings.Join(strings.Fields(pick), " "), " .")
	if r := []rune(pick); len(r) > 100 {
		pick = strings.TrimRight(string(r[:100]), " .")
	}
	if pick == "" {
		pick = "Flipbook"
	}
	return pick
}

// moveFile renames src to dst, copying across volumes when needed.
func moveFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return fmt.Errorf("create output folder: %w", err)
	}
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	if err := copyFileAtomic(src, dst, 0); err != nil {
		return fmt.Errorf("save the export: %w", err)
	}
	return os.Remove(src)
}

// finish moves tmp into the library as <stem><ext> (never overwriting) and
// registers it with the lineage inputs.
func (e *exporter) finish(tmp, ext string) (string, error) {
	final := core.UniquePath(e.job.OutputDir, e.stem, ext)
	if err := moveFile(tmp, final); err != nil {
		return "", err
	}
	if _, err := e.job.OutputFrom(final, e.sources...); err != nil {
		return "", err
	}
	return final, nil
}

func writePNG(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return fmt.Errorf("write frame: %w", err)
	}
	w := bufio.NewWriterSize(f, 1<<16)
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(w, img); err != nil {
		f.Close()
		return fmt.Errorf("encode frame: %w", err)
	}
	if err := w.Flush(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// scaleNearest enlarges img by an integer factor, nearest neighbour.
func scaleNearest(img *image.RGBA, s int) *image.RGBA {
	if s <= 1 {
		return img
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, w*s, h*s))
	for y := 0; y < h; y++ {
		row := dst.Pix[(y*s)*dst.Stride : (y*s)*dst.Stride+w*s*4]
		for x := 0; x < w; x++ {
			src := img.Pix[y*img.Stride+x*4 : y*img.Stride+x*4+4]
			for k := 0; k < s; k++ {
				copy(row[(x*s+k)*4:], src)
			}
		}
		for k := 1; k < s; k++ {
			copy(dst.Pix[(y*s+k)*dst.Stride:], row)
		}
	}
	return dst
}

// renderPNGs composites every frame to TempDir/f%04d.png at 1x.
func (e *exporter) renderPNGs(ctx context.Context, from, to float64) ([]string, error) {
	n := len(e.src.Doc.Frames)
	names := make([]string, n)
	var done atomic.Int64
	err := par.ForEach(ctx, n, par.CPUHalf(), func(_ context.Context, i int) error {
		img, err := e.src.Render(i)
		if err != nil {
			return err
		}
		names[i] = FrameFileName(i)
		if err := writePNG(filepath.Join(e.job.TempDir, names[i]), img); err != nil {
			return err
		}
		e.job.Progress(from+(to-from)*float64(done.Add(1))/float64(n), fmt.Sprintf("Drawing frames · %d of %d", done.Load(), n))
		return nil
	})
	if err != nil {
		return nil, err
	}
	return names, nil
}

// renderBatches renders frames in order, handing each scaled frame to use
// (called in index order), a few at a time so memory stays small.
func (e *exporter) renderBatches(ctx context.Context, scale int, from, to float64, use func(i int, img *image.RGBA) error) error {
	n := len(e.src.Doc.Frames)
	batch := max(par.CPUHalf()*2, 2)
	for start := 0; start < n; start += batch {
		cnt := min(batch, n-start)
		imgs, err := par.Map(ctx, cnt, par.CPUHalf(), func(_ context.Context, k int) (*image.RGBA, error) {
			img, err := e.src.Render(start + k)
			if err != nil {
				return nil, err
			}
			return scaleNearest(img, scale), nil
		})
		if err != nil {
			return err
		}
		for k, img := range imgs {
			if err := use(start+k, img); err != nil {
				return err
			}
		}
		e.job.Progress(from+(to-from)*float64(start+cnt)/float64(n), fmt.Sprintf("Drawing frames · %d of %d", start+cnt, n))
	}
	return nil
}

// ---- running FFmpeg ----------------------------------------------------------

// runFF runs ffmpeg with TempDir as its working directory. Its log lines go to
// the job log (the last 20 are the useful ones when it fails); a failure's
// error names what was being made.
func (e *exporter) runFF(ctx context.Context, ffmpeg string, args []string, durSec float64, label, failed string, from, to float64) error {
	job := e.job.Scoped(from, to)
	tracker := &media.ProgressTracker{Duration: durSec, Label: label}
	var (
		mu   sync.Mutex
		last string
	)
	res, err := proc.Run(ctx, proc.Spec{
		Path: ffmpeg, Args: args, Dir: e.dir(),
		OnStdout: func(l string) {
			if durSec <= 0 {
				return
			}
			mu.Lock()
			pct, msg, changed := tracker.Apply(l)
			mu.Unlock()
			if changed {
				job.Progress(pct, msg)
			}
		},
		OnStderr: func(l string) {
			job.Log(core.StreamStderr, l)
			mu.Lock()
			last = strings.TrimSpace(l)
			mu.Unlock()
		},
	})
	if cerr := ctx.Err(); cerr != nil {
		return fmt.Errorf("export cancelled: %w", cerr)
	}
	if err != nil {
		var ee interface{ ExitCode() int }
		if !errors.As(err, &ee) {
			return fmt.Errorf("%s: %w", failed, err)
		}
		mu.Lock()
		hint := last
		mu.Unlock()
		if hint == "" {
			hint = fmt.Sprintf("FFmpeg exited with code %d", res.ExitCode)
		}
		return core.Errorf(core.CodeToolFailed, "%s", failed).WithHint(hint).WithCause(err)
	}
	return nil
}

// ---- formats -----------------------------------------------------------------

func (e *exporter) holds() []int { return Holds(e.src.Doc) }

// dir is the directory FFmpeg runs in and writes to.
func (e *exporter) dir() string {
	if e.workDir != "" {
		return e.workDir
	}
	return e.job.TempDir
}

func (e *exporter) run(ctx context.Context) error {
	switch e.o.Format {
	case FormatMP4:
		return e.mp4(ctx)
	case FormatGIF:
		return e.gif(ctx)
	case FormatPNGZip:
		return e.pngZip(ctx)
	case FormatSheet:
		return e.sheet(ctx)
	}
	return core.ValidationError(fmt.Sprintf("Unknown export format %q", e.o.Format), nil)
}

func (e *exporter) mp4(ctx context.Context) error {
	ffmpeg, err := e.job.Tool(deps.FFmpeg)
	if err != nil {
		return err
	}
	d := e.src.Doc
	scale := e.o.Scale
	if scale == 0 {
		scale = AutoScaleMP4(d.Width, d.Height)
	}
	if d.Width*scale > 8192 || d.Height*scale > 8192 {
		return core.ValidationError("That scale makes a picture too large for a video; choose a smaller scale", nil)
	}
	loops := max(e.o.Loops, 1)
	holds := e.holds()
	rate := MP4Rate(d.FPS)
	total := TotalSeconds(holds, d.FPS, loops)
	totalSec := TotalMs(holds, d.FPS) * float64(loops) / 1000

	files, err := e.renderPNGs(ctx, 0, 0.3)
	if err != nil {
		return err
	}
	list := ConcatList(files, holds, d.FPS, loops)
	if err := os.WriteFile(filepath.Join(e.job.TempDir, "frames.ffconcat"), []byte(list), 0o644); err != nil {
		return fmt.Errorf("write frame list: %w", err)
	}

	audioFile := ""
	if e.o.Sound && e.audio != nil {
		plan, err := e.audio()
		if err != nil {
			return err
		}
		if !plan.Empty() {
			graph, label, err := BuildAudioGraph(plan)
			if err != nil {
				return err
			}
			if err := os.WriteFile(filepath.Join(e.job.TempDir, "audio.txt"), []byte(graph), 0o644); err != nil {
				return fmt.Errorf("write audio graph: %w", err)
			}
			if err := e.runFF(ctx, ffmpeg, AudioMixArgs(plan.Files, "audio.txt", label, total, "mix.m4a"), totalSec, "Mixing sound", "Mixing the sound failed", 0.3, 0.4); err != nil {
				return err
			}
			audioFile = "mix.m4a"
		}
	}
	padShape := e.o.Pad
	vf := MP4VideoFilter(rate, d.Width, d.Height, scale, padShape, d.Paper)
	args := MP4VideoArgs("frames.ffconcat", vf, total, audioFile, !e.src.Photos, "out.mp4")
	if err := e.runFF(ctx, ffmpeg, args, totalSec, "Making the video", "Making the video failed", 0.4, 1); err != nil {
		return err
	}
	if _, err := e.finish(filepath.Join(e.job.TempDir, "out.mp4"), ".mp4"); err != nil {
		return err
	}
	return e.job.SetResult(exportResult{Frames: len(files) * loops, Seconds: totalSec})
}

// gifPalette is the exact colour table of an ink-only GIF.
type gifPalette struct {
	pal   color.Palette
	index map[[3]uint8]uint8
}

func (p *gifPalette) add(r, g, b uint8) error {
	k := [3]uint8{r, g, b}
	if _, ok := p.index[k]; ok {
		return nil
	}
	if len(p.pal) >= 256 {
		return core.ValidationError("This flipbook uses too many colours for a GIF; export an MP4 instead", nil)
	}
	p.index[k] = uint8(len(p.pal))
	p.pal = append(p.pal, color.RGBA{r, g, b, 255})
	return nil
}

func (p *gifPalette) idx(hex string) uint8 {
	r, g, b, _ := ParseHex(hex)
	return p.index[[3]uint8{r, g, b}]
}

// buildGIFPalette collects the paper colours and the inks actually drawn.
func buildGIFPalette(d FlipDoc, ink func(i int) (map[string]InkBitmap, error)) (*gifPalette, error) {
	gp := &gifPalette{index: map[[3]uint8]uint8{}}
	addHex := func(h string) error {
		r, g, b, _ := ParseHex(h)
		return gp.add(r, g, b)
	}
	if err := addHex(d.Paper); err != nil {
		return nil, err
	}
	used := [MaxInkIndex + 1]bool{}
	for i, f := range d.Frames {
		if f.Paper != "" {
			if err := addHex(f.Paper); err != nil {
				return nil, err
			}
		}
		layers, err := ink(i)
		if err != nil {
			return nil, err
		}
		for _, l := range d.Layers {
			if l.Hidden {
				continue
			}
			if bmp, ok := layers[l.ID]; ok {
				for _, v := range bmp.Data {
					used[v] = true
				}
			}
		}
	}
	for v := 1; v <= MaxInkIndex; v++ {
		if used[v] {
			if err := addHex(d.Inks[v-1]); err != nil {
				return nil, err
			}
		}
	}
	return gp, nil
}

// compositeIndexed is Composite for an ink-only frame straight into palette
// indexes, enlarged by scale (nearest neighbour).
func compositeIndexed(d FlipDoc, f FlipFrame, layers map[string]InkBitmap, gp *gifPalette, scale int) *image.Paletted {
	w, h := d.Width, d.Height
	paper := d.Paper
	if f.Paper != "" {
		paper = f.Paper
	}
	px := make([]uint8, w*h)
	if pi := gp.idx(paper); pi != 0 {
		for i := range px {
			px[i] = pi
		}
	}
	for _, l := range d.Layers {
		if l.Hidden {
			continue
		}
		bmp, ok := layers[l.ID]
		if !ok || bmp.W < 1 || bmp.H < 1 || len(bmp.Data) < bmp.W*bmp.H {
			continue
		}
		cw, ch := min(w, bmp.W), min(h, bmp.H)
		for y := 0; y < ch; y++ {
			for x := 0; x < cw; x++ {
				if v := bmp.Data[y*bmp.W+x]; v != 0 && v <= MaxInkIndex {
					px[y*w+x] = gp.idx(d.Inks[v-1])
				}
			}
		}
	}
	out := image.NewPaletted(image.Rect(0, 0, w*scale, h*scale), gp.pal)
	for y := 0; y < h*scale; y++ {
		src := px[(y/scale)*w : (y/scale)*w+w]
		row := out.Pix[y*out.Stride : y*out.Stride+w*scale]
		for x := 0; x < w*scale; x++ {
			row[x] = src[x/scale]
		}
	}
	return out
}

func (e *exporter) gifScale() int {
	if e.o.Scale != 0 {
		return e.o.Scale
	}
	return AutoScaleGIF(e.src.Doc.Width, e.src.Doc.Height)
}

func (e *exporter) gif(ctx context.Context) error {
	d := e.src.Doc
	scale := e.gifScale()
	if d.Width*scale > 4096 || d.Height*scale > 4096 {
		return core.ValidationError("That scale makes a GIF too large; choose a smaller scale", nil)
	}
	delays := GIFDelaysCs(e.holds(), d.FPS)
	if e.src.Ink != nil && !e.src.Photos {
		return e.gifPure(ctx, scale, delays)
	}
	ffmpeg, err := e.job.Tool(deps.FFmpeg)
	if err != nil {
		return err
	}
	if _, err := e.renderPNGs(ctx, 0, 0.4); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(e.job.TempDir, "gif.txt"), []byte(GIFGraph(scale)), 0o644); err != nil {
		return fmt.Errorf("write GIF graph: %w", err)
	}
	totalSec := TotalMs(e.holds(), d.FPS) / 1000
	if err := e.runFF(ctx, ffmpeg, GIFArgs("gif.txt", d.Loop, "out.gif"), 0, "Making the GIF", "Making the GIF failed", 0.4, 0.95); err != nil {
		return err
	}
	out := filepath.Join(e.job.TempDir, "out.gif")
	raw, err := os.ReadFile(out)
	if err != nil {
		return fmt.Errorf("read the GIF: %w", err)
	}
	patched, n := PatchGIFDelays(raw, delays)
	if n == len(delays) {
		if err := os.WriteFile(out, patched, 0o644); err != nil {
			return fmt.Errorf("write the GIF: %w", err)
		}
	} else {
		e.job.Logf("GIF has %d frames, expected %d; leaving FFmpeg's delays", n, len(delays))
	}
	if _, err := e.finish(out, ".gif"); err != nil {
		return err
	}
	return e.job.SetResult(exportResult{Frames: len(delays), Seconds: totalSec})
}

func (e *exporter) gifPure(ctx context.Context, scale int, delays []int) error {
	d := e.src.Doc
	gp, err := buildGIFPalette(d, e.src.Ink)
	if err != nil {
		return err
	}
	n := len(d.Frames)
	var done atomic.Int64
	frames, err := par.Map(ctx, n, par.CPUHalf(), func(_ context.Context, i int) (*image.Paletted, error) {
		layers, err := e.src.Ink(i)
		if err != nil {
			return nil, err
		}
		img := compositeIndexed(d, d.Frames[i], layers, gp, scale)
		e.job.Progress(0.9*float64(done.Add(1))/float64(n), fmt.Sprintf("Drawing frames · %d of %d", done.Load(), n))
		return img, nil
	})
	if err != nil {
		return err
	}
	g := &gif.GIF{Image: frames, Delay: delays, Disposal: make([]byte, n), LoopCount: -1}
	if d.Loop {
		g.LoopCount = 0
	}
	tmp := filepath.Join(e.job.TempDir, "out.gif")
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("create the GIF: %w", err)
	}
	w := bufio.NewWriterSize(f, 1<<16)
	if err := gif.EncodeAll(w, g); err != nil {
		f.Close()
		return fmt.Errorf("encode the GIF: %w", err)
	}
	if err := w.Flush(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if _, err := e.finish(tmp, ".gif"); err != nil {
		return err
	}
	return e.job.SetResult(exportResult{Frames: n, Seconds: TotalMs(e.holds(), d.FPS) / 1000})
}

// TimingFile is timing.json inside a PNG zip.
type TimingFile struct {
	FPS    int           `json:"fps"`
	Frames []TimingFrame `json:"frames"`
}

// TimingFrame is one frame of timing.json.
type TimingFrame struct {
	File      string `json:"file"`
	HoldTicks int    `json:"holdTicks"`
	StartMs   int    `json:"startMs"`
}

func (e *exporter) scaleOrOne() int {
	if e.o.Scale == 0 {
		return 1
	}
	return e.o.Scale
}

func (e *exporter) pngZip(ctx context.Context) error {
	d := e.src.Doc
	scale := e.scaleOrOne()
	if d.Width*scale > 8192 || d.Height*scale > 8192 {
		return core.ValidationError("That scale makes pictures too large; choose a smaller scale", nil)
	}
	tmp := filepath.Join(e.job.TempDir, "frames.zip")
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("create the zip: %w", err)
	}
	zw := zip.NewWriter(f)
	holds := e.holds()
	starts := FrameStartsMs(holds, d.FPS)
	tf := TimingFile{FPS: d.FPS, Frames: make([]TimingFrame, len(holds))}
	err = e.renderBatches(ctx, scale, 0, 0.95, func(i int, img *image.RGBA) error {
		name := fmt.Sprintf("%04d.png", i+1)
		w, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
		if err != nil {
			return fmt.Errorf("add %s: %w", name, err)
		}
		enc := png.Encoder{CompressionLevel: png.BestSpeed}
		if err := enc.Encode(w, img); err != nil {
			return fmt.Errorf("encode %s: %w", name, err)
		}
		tf.Frames[i] = TimingFrame{File: name, HoldTicks: holds[i], StartMs: int(math.Round(starts[i]))}
		return nil
	})
	if err == nil {
		var raw []byte
		raw, err = json.MarshalIndent(tf, "", "  ")
		if err == nil {
			var w io.Writer
			if w, err = zw.Create("timing.json"); err == nil {
				_, err = w.Write(raw)
			}
		}
	}
	if err == nil {
		err = zw.Close()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	_, err = e.finish(tmp, ".zip")
	return err
}

// SheetFile is the sprite sheet's JSON.
type SheetFile struct {
	FrameW int          `json:"frameW"`
	FrameH int          `json:"frameH"`
	Cols   int          `json:"cols"`
	Frames []SheetFrame `json:"frames"`
}

// SheetFrame is one cell of the sprite sheet.
type SheetFrame struct {
	X          int `json:"x"`
	Y          int `json:"y"`
	DurationMs int `json:"durationMs"`
}

// maxSheetPixels caps the sprite sheet (RGBA in memory).
const maxSheetPixels = 100_000_000

// SheetLayout returns the grid of a sprite sheet of n frames of fw x fh.
func SheetLayout(n, fw, fh int, holds []int, fps int) SheetFile {
	cols := int(math.Ceil(math.Sqrt(float64(n))))
	s := SheetFile{FrameW: fw, FrameH: fh, Cols: cols, Frames: make([]SheetFrame, n)}
	for i := 0; i < n; i++ {
		s.Frames[i] = SheetFrame{X: (i % cols) * fw, Y: (i / cols) * fh, DurationMs: int(math.Round(float64(holds[i]) * 1000 / float64(fps)))}
	}
	return s
}

func (e *exporter) sheet(ctx context.Context) error {
	d := e.src.Doc
	scale := e.scaleOrOne()
	n := len(d.Frames)
	holds := e.holds()
	fw, fh := d.Width*scale, d.Height*scale
	layout := SheetLayout(n, fw, fh, holds, d.FPS)
	rows := (n + layout.Cols - 1) / layout.Cols
	W, H := layout.Cols*fw, rows*fh
	if W*H > maxSheetPixels || W > 65500 || H > 65500 {
		return core.ValidationError(fmt.Sprintf("The sprite sheet would be %d x %d pixels; choose a smaller scale or fewer frames", W, H), nil)
	}
	sheet := image.NewRGBA(image.Rect(0, 0, W, H))
	err := e.renderBatches(ctx, scale, 0, 0.9, func(i int, img *image.RGBA) error {
		c := layout.Frames[i]
		for y := 0; y < fh; y++ {
			copy(sheet.Pix[(c.Y+y)*sheet.Stride+c.X*4:], img.Pix[y*img.Stride:y*img.Stride+fw*4])
		}
		return nil
	})
	if err != nil {
		return err
	}
	pngTmp := filepath.Join(e.job.TempDir, "sheet.png")
	if err := writePNG(pngTmp, sheet); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(layout, "", "  ")
	if err != nil {
		return fmt.Errorf("encode sheet json: %w", err)
	}
	jsonTmp := filepath.Join(e.job.TempDir, "sheet.json")
	if err := os.WriteFile(jsonTmp, raw, 0o644); err != nil {
		return err
	}
	// Both files share one free stem.
	stem := e.stem
	for i := 2; ; i++ {
		_, e1 := os.Lstat(filepath.Join(e.job.OutputDir, stem+".png"))
		_, e2 := os.Lstat(filepath.Join(e.job.OutputDir, stem+".json"))
		if errors.Is(e1, fs.ErrNotExist) && errors.Is(e2, fs.ErrNotExist) {
			break
		}
		stem = fmt.Sprintf("%s (%d)", e.stem, i)
	}
	e.stem = stem
	if _, err := e.finish(pngTmp, ".png"); err != nil {
		return err
	}
	_, err = e.finish(jsonTmp, ".json")
	return err
}

// ---- project export ------------------------------------------------------------

func (m *Module) readInkLayers(dir string, f FlipFrame, job *core.JobContext) map[string]InkBitmap {
	layers := make(map[string]InkBitmap, len(f.Inked))
	for _, l := range f.Inked {
		raw, err := os.ReadFile(inkPath(dir, f.ID, l))
		if err != nil {
			job.Logf("Drawing %s/%s is missing; drawn as empty", f.ID, l)
			continue
		}
		bmp, err := DecodeInk(raw)
		if err != nil {
			job.Logf("Drawing %s/%s can't be read; drawn as empty", f.ID, l)
			continue
		}
		layers[l] = bmp
	}
	return layers
}

func readPhoto(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return jpeg.Decode(f)
}

// existingSources are the imported files (music, imported sounds) that still exist.
func existingSources(d FlipDoc) []string {
	var out []string
	add := func(p string) {
		if p == "" || !filepath.IsAbs(p) {
			return
		}
		if fi, err := os.Stat(p); err == nil && fi.Mode().IsRegular() {
			out = append(out, p)
		}
	}
	if d.Music != nil {
		add(d.Music.Source)
	}
	for _, s := range d.Sounds {
		add(s.Source)
	}
	return out
}

// resolveRange turns From/To (To -1 = last) into valid indexes.
func resolveRange(o ExportOptions, n int) (from, to int, err error) {
	from, to = o.From, o.To
	if to < 0 || to >= n {
		to = n - 1
	}
	if from >= n {
		return 0, 0, core.ValidationError(fmt.Sprintf("The flipbook has %d frames; the first frame is past the end", n), map[string]string{"from": "Past the last frame"})
	}
	return from, to, nil
}

func (m *Module) projectSource(job *core.JobContext, dir string, doc FlipDoc, from, to int) frameSource {
	d := doc
	d.Frames = doc.Frames[from : to+1]
	photos := false
	for _, f := range d.Frames {
		if f.Photo != "" {
			photos = true
		}
	}
	var warn sync.Map
	photoOf := func(f FlipFrame) image.Image {
		if f.Photo == "" {
			return nil
		}
		img, err := readPhoto(photoPath(dir, f.Photo))
		if err != nil {
			if _, seen := warn.LoadOrStore(f.Photo, true); !seen {
				job.Logf("Photo %s is missing; drawn on paper", f.Photo)
			}
			return nil
		}
		return img
	}
	src := frameSource{
		Doc: d, Photos: photos,
		Render: func(i int) (*image.RGBA, error) {
			f := d.Frames[i]
			return Composite(d, f, m.readInkLayers(dir, f, job), photoOf(f)), nil
		},
	}
	if !photos {
		src.Ink = func(i int) (map[string]InkBitmap, error) { return m.readInkLayers(dir, d.Frames[i], job), nil }
	}
	return src
}

// runExport is the "export" action.
func (m *Module) runExport(ctx context.Context, job *core.JobContext, jo JobOptions) error {
	o := *jo.Export
	if err := o.Validate(); err != nil {
		return err
	}
	dir, err := m.projectDir(ctx, jo.Project)
	if err != nil {
		return err
	}
	doc, err := m.loadDoc(ctx, jo.Project)
	if err != nil {
		return err
	}
	p, err := m.docs.Load(ctx, jo.Project)
	if err != nil {
		return err
	}
	stem := exportStem(o.Name, p.Name)
	job.SetTitle(stem)
	sources := existingSources(doc)

	if o.Format == FormatFlipbook {
		return m.writePackage(ctx, job, dir, doc, p.Name, stem, sources)
	}
	from, to, err := resolveRange(o, len(doc.Frames))
	if err != nil {
		return err
	}
	e := &exporter{m: m, job: job, src: m.projectSource(job, dir, doc, from, to), o: o, stem: stem, sources: sources}
	e.audio = func() (AudioPlan, error) {
		musicPath := ""
		if doc.Music != nil && validMusicFile(doc.Music.File) {
			musicPath = filepath.Join(dir, filepath.FromSlash(doc.Music.File))
			if _, err := os.Stat(musicPath); err != nil {
				job.Logf("The music file is missing; exporting without it")
				musicPath = ""
			}
		}
		plan, err := PlanAudio(doc, from, to, max(o.Loops, 1), func(id string) string { return filepath.Join(dir, "sounds", id+".wav") }, musicPath)
		if err != nil {
			return plan, err
		}
		// Drop cues whose sound file is missing.
		return dropMissingSounds(plan, job), nil
	}
	if o.Format == FormatMP4 || (o.Format == FormatGIF && e.src.Photos) {
		if _, err := job.Tool(deps.FFmpeg); err != nil {
			return err
		}
	}
	return e.run(ctx)
}

// dropMissingSounds removes cues whose file isn't there (a missing sound
// shouldn't fail the export), keeping file indexes valid.
func dropMissingSounds(plan AudioPlan, job *core.JobContext) AudioPlan {
	missing := map[int]bool{}
	for i, f := range plan.Files {
		if _, err := os.Stat(f); err != nil {
			missing[i] = true
		}
	}
	if len(missing) == 0 {
		return plan
	}
	keep := make([]AudioCue, 0, len(plan.Cues))
	for _, c := range plan.Cues {
		if missing[c.File] {
			job.Logf("A sound file is missing; its cues are left out")
			continue
		}
		keep = append(keep, c)
	}
	plan.Cues = keep
	if plan.Music != nil && missing[plan.Music.File] {
		plan.Music = nil
	}
	return plan
}

// ---- the .flipbook package -----------------------------------------------------

// PackageFile is flipbook.json inside a .flipbook file.
type PackageFile struct {
	Format string  `json:"format"`
	Name   string  `json:"name"`
	Doc    FlipDoc `json:"doc"`
}

func (m *Module) writePackage(ctx context.Context, job *core.JobContext, dir string, doc FlipDoc, name, stem string, sources []string) error {
	tmp := filepath.Join(job.TempDir, "package.zip")
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("create the file: %w", err)
	}
	zw := zip.NewWriter(f)
	err = writePackageZip(ctx, zw, dir, doc, name)
	if err == nil {
		err = zw.Close()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	final := core.UniquePath(job.OutputDir, stem, PackageExt)
	if err := moveFile(tmp, final); err != nil {
		return err
	}
	_, err = job.OutputFrom(final, sources...)
	return err
}

func addZipFile(zw *zip.Writer, name, path string, method uint16) error {
	src, err := os.Open(path)
	if err != nil {
		return err
	}
	defer src.Close()
	w, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: method})
	if err != nil {
		return err
	}
	_, err = io.Copy(w, src)
	return err
}

func writePackageZip(ctx context.Context, zw *zip.Writer, dir string, doc FlipDoc, name string) error {
	raw, err := json.MarshalIndent(PackageFile{Format: fmt.Sprintf("%s%d", PackageFormatPrefix, PackageVersion), Name: name, Doc: doc}, "", " ")
	if err != nil {
		return fmt.Errorf("encode the flipbook: %w", err)
	}
	w, err := zw.Create("flipbook.json")
	if err != nil {
		return err
	}
	if _, err := w.Write(raw); err != nil {
		return err
	}
	optional := func(zipName, rel string, method uint16) error {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if fi, err := os.Stat(p); err != nil || !fi.Mode().IsRegular() {
			return nil
		}
		return addZipFile(zw, zipName, p, method)
	}
	if err := optional("thumb.jpg", "thumb.jpg", zip.Store); err != nil {
		return err
	}
	photos := map[string]bool{}
	for _, f := range doc.Frames {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("export cancelled: %w", err)
		}
		for _, l := range f.Inked {
			rel := "frames/" + f.ID + "/" + l + ".ink"
			if err := optional(rel, rel, zip.Store); err != nil {
				return err
			}
		}
		for _, p := range []string{f.Photo, f.Guide} {
			if p != "" && !photos[p] {
				photos[p] = true
				rel := "photos/" + p + ".jpg"
				if err := optional(rel, rel, zip.Store); err != nil {
					return err
				}
			}
		}
	}
	for _, s := range doc.Sounds {
		rel := "sounds/" + s.ID + ".wav"
		if err := optional(rel, rel, zip.Deflate); err != nil {
			return err
		}
	}
	if doc.Music != nil && validMusicFile(doc.Music.File) {
		if err := optional(doc.Music.File, doc.Music.File, zip.Store); err != nil {
			return err
		}
	}
	return nil
}
