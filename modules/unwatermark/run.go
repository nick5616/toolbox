package unwatermark

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/par"
	"toolbox/core/proc"
)

// jpegQuality is the quality of re-encoded JPEG and WebP pictures.
const jpegQuality = 95

// canFill reports whether the inpainting model is usable.
func (m *Module) canFill() bool {
	return m.d.Inpaint != nil && (m.d.InpaintReady == nil || m.d.InpaintReady())
}

func (m *Module) remover() remover {
	return remover{canFill: m.canFill(), inpaint: m.d.Inpaint}
}

// Run implements core.Module: remove the logo from every picture.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	if err := o.Validate(); err != nil {
		return err
	}
	n := len(job.Inputs)
	if n == 1 {
		job.SetTitle(filepath.Base(job.Inputs[0]))
	} else {
		job.SetTitle(fmt.Sprintf("%d pictures", n))
	}

	var t Template
	base := 0.0
	if o.Learn {
		out, err := m.estimate(ctx, job.Inputs, EstimateOptions{}, job.Scoped(0, 0.3).Progress)
		if err != nil {
			return err
		}
		if !out.Found {
			return core.ValidationError(out.Message, map[string]string{"watermark": out.Message})
		}
		t, base = out.Tpl, 0.3
		job.Logf("Learned the logo from %d pictures (quality %.2f)", out.Aligned, out.Quality)
	} else if t, err = m.store.Resolve(o.Watermark); err != nil {
		return err
	}
	rm := m.remover()
	if (t.FromMask || o.Method == MethodFill) && !rm.canFill {
		return core.ValidationError("Filling needs the Image tools pack (the inpainting model). Install it, or choose Un-blend only.", map[string]string{"method": "Fill isn't installed"})
	}

	name := cleanFolderName(o.BatchName)
	if name == "" {
		name = cleanFolderName(filepath.Base(filepath.Dir(job.Inputs[0]))) + " " + time.Now().Format("2006-01-02")
	}
	folder := core.UniquePath(job.OutputDir, name, "")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return fmt.Errorf("create output folder: %w", err)
	}

	gate := newOrderGate(n)
	slots := make([]FileResult, n)
	skipped := make([]bool, n)
	var (
		mu  sync.Mutex
		fin int
	)
	report := func(msg string) {
		mu.Lock()
		job.Progress(base+(1-base)*float64(fin)/float64(n), msg)
		mu.Unlock()
	}
	err = par.ForEach(ctx, n, min(3, par.CPUHalf()), func(ctx context.Context, i int) error {
		in := job.Inputs[i]
		defer gate.finish(i)
		report(fmt.Sprintf("%s (%d of %d)", filepath.Base(in), i+1, n))
		work := filepath.Join(job.TempDir, fmt.Sprintf("f%d", i))
		if err := os.MkdirAll(work, 0o755); err != nil {
			return fmt.Errorf("create work dir: %w", err)
		}
		defer os.RemoveAll(work)
		fr, fillSkipped, err := m.processOne(ctx, job, rm, t, o, in, folder, work, gate, i)
		if err != nil {
			var fe *fatalError
			if errors.As(err, &fe) {
				return fe.error
			}
			if ctx.Err() != nil {
				return fmt.Errorf("watermark removal cancelled: %w", ctx.Err())
			}
			why := err.Error()
			if ae := core.AsAppError(err); ae != nil {
				why = ae.Message
			}
			fr = FileResult{Input: in, Error: why}
			job.Logf("%s: %v", filepath.Base(in), err)
		}
		slots[i], skipped[i] = fr, fillSkipped
		mu.Lock()
		fin++
		mu.Unlock()
		return nil
	})
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("watermark removal cancelled: %w", ctx.Err())
		}
		return err
	}

	res := Result{Folder: folder, Files: []FileResult{}, NeedsLook: []string{}}
	ok := 0
	var firstErr string
	for i, fr := range slots {
		res.Files = append(res.Files, fr)
		if fr.Error != "" {
			if firstErr == "" {
				firstErr = fr.Error
			}
			continue
		}
		ok++
		if !fr.Found || fr.Score < o.NeedsLook {
			res.NeedsLook = append(res.NeedsLook, fr.Output)
		}
		if skipped[i] {
			res.Warning = "Some solid parts of the logo couldn't be filled because the inpainting model isn't installed; they were un-blended instead and may still show."
		}
	}
	if ok == 0 {
		return core.Errorf(core.CodeToolFailed, "%s", firstErr)
	}
	if err := job.SetResult(fitResult(res)); err != nil {
		return err
	}
	msg := fmt.Sprintf("Cleaned %d picture", ok)
	if ok != 1 {
		msg += "s"
	}
	if k := len(res.NeedsLook); k > 0 {
		msg += fmt.Sprintf(", %d need a look", k)
	}
	job.Progress(1, msg)
	return nil
}

// fatalError marks a failure that stops the whole batch.
type fatalError struct{ error }

func (f *fatalError) Unwrap() error { return f.error }

// fitResult trims a result that is over a job result's size limit: pictures
// that came out clean are dropped from the list (needsLook and the folder
// stay).
func fitResult(r Result) Result {
	if b, err := json.Marshal(r); err == nil && len(b) < core.MaxResultBytes-1024 {
		return r
	}
	slim := r
	slim.Files = []FileResult{}
	for _, f := range r.Files {
		if f.Error != "" || !f.Found {
			slim.Files = append(slim.Files, f)
		}
	}
	for len(slim.Files) > 0 {
		if b, err := json.Marshal(slim); err == nil && len(b) < core.MaxResultBytes-1024 {
			break
		}
		slim.Files = slim.Files[:len(slim.Files)/2]
	}
	if slim.Warning == "" {
		slim.Warning = "This is a long batch: only pictures with problems are listed here."
	}
	return slim
}

// cleanFolderName makes a safe single folder name ("" if nothing is left).
func cleanFolderName(s string) string {
	s = strings.TrimSpace(s)
	repl := strings.NewReplacer("/", "-", "\\", "-", ":", "-", "*", "", "?", "", "\"", "", "<", "", ">", "", "|", "-", "\x00", "")
	s = strings.Trim(repl.Replace(s), ". ")
	if len(s) > 120 {
		s = strings.TrimSpace(s[:120])
	}
	return s
}

// outExt is the output extension: jpg/jpeg/png/webp keep the input's own
// (same file names), everything else becomes PNG.
func outExt(in string) string {
	ext := filepath.Ext(in)
	switch strings.ToLower(ext) {
	case ".jpg", ".jpeg", ".png", ".webp":
		return ext
	}
	return ".png"
}

// processOne cleans one picture. Naming, moving and registering happen in
// input order through the gate.
func (m *Module) processOne(ctx context.Context, job *core.JobContext, rm remover, t Template, o Options, in, folder, work string, gate *orderGate, idx int) (FileResult, bool, error) {
	img, err := decodeNRGBA(ctx, in)
	if err != nil {
		return FileResult{}, false, err
	}
	res, err := rm.removeLogo(ctx, img, t, o, work)
	if err != nil {
		return FileResult{}, false, err
	}
	ext := outExt(in)
	if !res.Found {
		ext = filepath.Ext(in)
	}
	tmp := filepath.Join(work, "result"+ext)
	if !res.Found {
		if err := copyFile(in, tmp); err != nil {
			return FileResult{}, false, err
		}
	} else if err := m.encodePicture(ctx, job, img, in, ext, tmp, work); err != nil {
		return FileResult{}, false, err
	}
	img = nil
	if err := gate.wait(ctx, idx); err != nil {
		return FileResult{}, false, fmt.Errorf("watermark removal cancelled: %w", err)
	}
	final := core.UniquePath(folder, core.StemName(in), ext)
	if err := moveFile(tmp, final); err != nil {
		return FileResult{}, false, core.Errorf(core.CodeToolFailed, "Couldn't save %s", filepath.Base(final)).WithCause(err)
	}
	if _, err := job.OutputFrom(final, in); err != nil {
		return FileResult{}, false, &fatalError{fmt.Errorf("register output: %w", err)}
	}
	return FileResult{Input: in, Output: final, Score: res.Score, Found: res.Found, Filled: res.Filled}, res.FillSkipped, nil
}

// encodePicture writes img in the format of ext and copies the source's
// metadata into it.
func (m *Module) encodePicture(ctx context.Context, job *core.JobContext, img *image.NRGBA, src, ext, path, work string) error {
	srcExt := strings.ToLower(filepath.Ext(src))
	srcJPEG := srcExt == ".jpg" || srcExt == ".jpeg"
	reset := imaging.Orientation(src) > 1
	switch strings.ToLower(ext) {
	case ".jpg", ".jpeg":
		var buf bytes.Buffer
		rgba := &image.RGBA{Pix: img.Pix, Stride: img.Stride, Rect: img.Rect}
		if err := jpeg.Encode(&buf, rgba, &jpeg.Options{Quality: jpegQuality}); err != nil {
			return fmt.Errorf("encode jpeg: %w", err)
		}
		data := buf.Bytes()
		if srcJPEG {
			data = copyJPEGMetadata(data, src, reset)
		}
		return writeBytes(path, data)
	case ".png":
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return fmt.Errorf("encode png: %w", err)
		}
		data := buf.Bytes()
		if srcExt == ".png" {
			data = copyPNGMetadata(data, src, reset)
			return writeBytes(path, data)
		}
		if err := writeBytes(path, data); err != nil {
			return err
		}
		m.exiftool(ctx, job, src, path, reset)
		return nil
	case ".webp":
		ffmpeg, err := m.tool("ffmpeg")
		if err != nil {
			if job != nil {
				if p, err2 := job.Tool("ffmpeg"); err2 == nil {
					ffmpeg, err = p, nil
				}
			}
			if err != nil {
				return err
			}
		}
		var buf bytes.Buffer
		if err := (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, img); err != nil {
			return fmt.Errorf("encode stage png: %w", err)
		}
		if err := writeBytes(filepath.Join(work, "stage.png"), buf.Bytes()); err != nil {
			return err
		}
		args := []string{"-hide_banner", "-nostdin", "-y", "-v", "error", "-i", "stage.png", "-frames:v", "1",
			"-c:v", "libwebp", "-quality", strconv.Itoa(jpegQuality), "-compression_level", "4", filepath.Base(path)}
		if err := runFFmpeg(ctx, ffmpeg, work, args); err != nil {
			return err
		}
		m.exiftool(ctx, job, src, path, reset)
		return nil
	}
	return core.Errorf(core.CodeValidation, "Can't write %s pictures", ext)
}

func (m *Module) tool(id string) (string, error) {
	if m.d.Resolve == nil {
		return "", core.ErrDependencyMissing(id, "")
	}
	return m.d.Resolve(id)
}

func (m *Module) exiftool(ctx context.Context, job *core.JobContext, src, out string, reset bool) {
	if err := copyWithExifTool(ctx, m.d.Resolve, src, out, reset); err != nil && job != nil {
		job.Logf("Couldn't copy the picture's metadata: %v", err)
	}
}

func runFFmpeg(ctx context.Context, ffmpeg, dir string, args []string) error {
	var last string
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: args, Dir: dir, OnStderr: func(l string) { last = l }})
	if ctxErr := ctx.Err(); ctxErr != nil {
		return fmt.Errorf("watermark removal cancelled: %w", ctxErr)
	}
	if err != nil {
		var exitErr *exec.ExitError
		if !errors.As(err, &exitErr) {
			return fmt.Errorf("run ffmpeg: %w", err)
		}
		msg := strings.TrimSpace(last)
		if msg == "" {
			msg = fmt.Sprintf("ffmpeg exited with code %d", res.ExitCode)
		}
		return core.Errorf(core.CodeToolFailed, "%s", msg).WithCause(err)
	}
	return nil
}

func writeBytes(path string, data []byte) error {
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return fmt.Errorf("open %s: %w", src, err)
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return fmt.Errorf("create %s: %w", dst, err)
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return fmt.Errorf("copy %s: %w", src, err)
	}
	return out.Close()
}

// moveFile moves src to dst (never overwriting), across volumes if needed.
func moveFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return fmt.Errorf("create output dir: %w", err)
	}
	if _, err := os.Lstat(dst); err == nil {
		return fmt.Errorf("%s already exists", dst)
	}
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	if err := copyFile(src, dst); err != nil {
		os.Remove(dst)
		return err
	}
	return os.Remove(src)
}

// orderGate lets pictures finish their work in any order but enter the
// commit section strictly in index order.
type orderGate struct {
	done []chan struct{}
	once []sync.Once
}

func newOrderGate(n int) *orderGate {
	g := &orderGate{done: make([]chan struct{}, n), once: make([]sync.Once, n)}
	for i := range g.done {
		g.done[i] = make(chan struct{})
	}
	return g
}

func (g *orderGate) wait(ctx context.Context, idx int) error {
	if idx <= 0 {
		return ctx.Err()
	}
	select {
	case <-g.done[idx-1]:
		return ctx.Err()
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (g *orderGate) finish(idx int) { g.once[idx].Do(func() { close(g.done[idx]) }) }
