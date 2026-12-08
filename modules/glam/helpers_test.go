package glam

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"toolbox/core"
	"toolbox/core/viz"
)

// TestMain doubles as the fake FFmpeg: a test that runs the module's FFmpeg
// commands sets GLAM_FAKE_FFMPEG and points the tool at this test binary.
func TestMain(m *testing.M) {
	if os.Getenv("GLAM_FAKE_FFMPEG") == "1" {
		args := os.Args[1:]
		if f := os.Getenv("GLAM_ARGS_LOG"); f != "" {
			if fh, err := os.OpenFile(f, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
				fmt.Fprintln(fh, strings.Join(args, "\x1f"))
				fh.Close()
			}
		}
		if len(args) > 0 {
			_ = os.WriteFile(args[len(args)-1], []byte("fake output"), 0o644)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

const testLook = `{"v":1,"id":"test-look","name":"Test look"}`

func lookNamed(id, name string) string {
	return fmt.Sprintf(`{"v":1,"id":%q,"name":%q}`, id, name)
}

// writePhoto writes a w×h JPEG and returns its path.
func writePhoto(t *testing.T, dir, name string, w, h int) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{uint8(x * 255 / w), uint8(y * 255 / h), 120, 255})
		}
	}
	p := filepath.Join(dir, name)
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := jpeg.Encode(f, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	return p
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func newModule(t *testing.T) *Module {
	t.Helper()
	root := t.TempDir()
	return New(Config{
		ModelsDir: filepath.Join(root, "models"), CacheDir: filepath.Join(root, "cache", "glam"),
		LooksFile: filepath.Join(root, "support", "glam", "looks.json"),
		MediaURL:  func(p string) (string, error) { return "/media/" + filepath.Base(p), nil },
	})
}

// facesFor is valid face data for a stage of w×h.
func facesFor(n, w, h int) (string, []byte) {
	d := synthData(n)
	d.W, d.H = w, h
	raw, _ := json.Marshal(d)
	return string(raw), nil
}

// -- fake host ------------------------------------------------------------------------------

type fakeHost struct {
	mu       sync.Mutex
	down     bool // no window
	faces    int  // faces the finder reports
	noParts  bool
	plans    []viz.RenderPlan
	finds    int
	mixes    []viz.GlamMixPlan
	mixReply string
	renderEr error
	onRender func(plan viz.RenderPlan)
}

func (f *fakeHost) WaitForHost() error {
	if f.down {
		return viz.ErrNoHost()
	}
	return nil
}

func (f *fakeHost) FindFaces(_ context.Context, _ *core.JobContext, g viz.GlamFacesPlan) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.finds++
	fh, err := os.Open(g.Image)
	if err != nil {
		return "", err
	}
	defer fh.Close()
	cfg, _, err := image.DecodeConfig(fh)
	if err != nil {
		return "", err
	}
	d := synthData(f.faces)
	d.W, d.H = cfg.Width, cfg.Height
	var buf bytes.Buffer
	_ = png.Encode(&buf, image.NewGray(image.Rect(0, 0, cfg.Width/4, cfg.Height/4)))
	parts := base64.StdEncoding.EncodeToString(buf.Bytes())
	if f.noParts {
		parts = ""
	}
	raw, _ := json.Marshal(map[string]any{"faces": d, "partsPng": parts})
	return string(raw), nil
}

func (f *fakeHost) MixLook(_ context.Context, job *core.JobContext, g viz.GlamMixPlan) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.mixes = append(f.mixes, g)
	if job.TempDir == "" {
		return "", fmt.Errorf("no temp dir")
	}
	if f.mixReply != "" {
		return f.mixReply, nil
	}
	return lookNamed(fmt.Sprintf("mix-%d", g.Seed), fmt.Sprintf("Mix %d", g.Seed)), nil
}

func (f *fakeHost) Render(_ context.Context, job *core.JobContext, plan viz.RenderPlan) (viz.RenderOutput, error) {
	f.mu.Lock()
	f.plans = append(f.plans, plan)
	f.mu.Unlock()
	if f.onRender != nil {
		f.onRender(plan)
	}
	if f.renderEr != nil {
		return viz.RenderOutput{}, f.renderEr
	}
	if plan.Still == nil {
		p := filepath.Join(job.TempDir, "stream.h264")
		if err := os.WriteFile(p, []byte("stream"), 0o644); err != nil {
			return viz.RenderOutput{}, err
		}
		return viz.RenderOutput{Path: p, Codec: "h264", Frames: int(plan.EndMs-plan.StartMs) * plan.FPS / 1000}, nil
	}
	img := image.NewNRGBA(image.Rect(0, 0, plan.Width, plan.Height))
	c := color.NRGBA{200, 80, 160, 255}
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, 255
	}
	var buf bytes.Buffer
	codec, name := "png", "still.png"
	if plan.Still.Format == "png" {
		_ = png.Encode(&buf, img)
	} else {
		_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90})
		codec, name = "jpeg", "still.jpg"
	}
	p := filepath.Join(job.TempDir, fmt.Sprintf("%d-%s", len(f.plans), name))
	if err := os.WriteFile(p, buf.Bytes(), 0o644); err != nil {
		return viz.RenderOutput{}, err
	}
	return viz.RenderOutput{Path: p, Codec: codec, Frames: 1}, nil
}

// -- job ------------------------------------------------------------------------------------

type recorder struct {
	mu      sync.Mutex
	outputs []string
	lineage map[string][]string
	logs    []string
	title   string
}

func newJob(t *testing.T, inputs []string, opts any) (*core.JobContext, *recorder) {
	t.Helper()
	raw, err := json.Marshal(opts)
	if err != nil {
		t.Fatal(err)
	}
	rec := &recorder{lineage: map[string][]string{}}
	dir := t.TempDir()
	job := core.NewJobContext(core.JobContext{
		ID: "j1", ModuleID: ModuleID, Inputs: inputs, Options: raw,
		OutputDir: filepath.Join(dir, "out"), TempDir: filepath.Join(dir, "tmp"),
	}, core.JobHooks{
		Log:   func(_ core.LogStream, l string) { rec.mu.Lock(); rec.logs = append(rec.logs, l); rec.mu.Unlock() },
		Title: func(s string) { rec.title = s },
		Output: func(p string) (core.Output, error) {
			rec.mu.Lock()
			rec.outputs = append(rec.outputs, p)
			rec.mu.Unlock()
			return core.Output{Path: p}, nil
		},
		OutputFrom: func(p string, in []string) (core.Output, error) {
			rec.mu.Lock()
			rec.outputs = append(rec.outputs, p)
			rec.lineage[p] = in
			rec.mu.Unlock()
			return core.Output{Path: p}, nil
		},
		Tool: func(id string) (string, error) {
			if id == "ffmpeg" {
				return os.Args[0], nil
			}
			return "", core.ErrDependencyMissing(id, "")
		},
	})
	for _, d := range []string{job.OutputDir, job.TempDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return job, rec
}

func saveOpts() Options {
	o := DefaultOptions()
	o.LookJSON = testLook
	return o
}
