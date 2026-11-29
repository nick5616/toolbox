package flipbook

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
)

// TestMain turns the test binary into a fake ffmpeg when FAKE_FF=1 (the
// re-exec pattern): it records its arguments and cwd, can write the frames or
// outputs a real run would, and exits with FAKE_FF_EXIT.
func TestMain(m *testing.M) {
	if os.Getenv("FAKE_FF") == "1" {
		os.Exit(fakeFF())
	}
	os.Exit(m.Run())
}

func fakeFF() int {
	args := os.Args[1:]
	cwd, _ := os.Getwd()
	if dir := os.Getenv("FAKE_FF_LOG"); dir != "" {
		entries, _ := os.ReadDir(dir)
		raw, _ := json.Marshal(map[string]any{"args": args, "cwd": cwd})
		_ = os.WriteFile(filepath.Join(dir, "call"+strconv.Itoa(len(entries))+".json"), raw, 0o644)
	}
	if s := os.Getenv("FAKE_FF_STDERR"); s != "" {
		os.Stderr.WriteString(strings.ReplaceAll(s, `\n`, "\n") + "\n")
	}
	if code, _ := strconv.Atoi(os.Getenv("FAKE_FF_EXIT")); code != 0 {
		return code
	}
	last := args[len(args)-1]
	if n, _ := strconv.Atoi(os.Getenv("FAKE_FF_FRAMES")); n > 0 && strings.Contains(last, "f%05d.png") {
		w, _ := strconv.Atoi(os.Getenv("FAKE_FF_W"))
		h, _ := strconv.Atoi(os.Getenv("FAKE_FF_H"))
		for i := 1; i <= n; i++ {
			img := image.NewRGBA(image.Rect(0, 0, max(w, 2), max(h, 2)))
			c := color.RGBA{uint8(i * 20), 100, 200, 255}
			for p := 0; p < len(img.Pix); p += 4 {
				img.Pix[p], img.Pix[p+1], img.Pix[p+2], img.Pix[p+3] = c.R, c.G, c.B, 255
			}
			f, _ := os.Create(filepath.Join(cwd, "f"+leftPad(i, 5)+".png"))
			_ = png.Encode(f, img)
			f.Close()
		}
		return 0
	}
	if !strings.Contains(last, "%") {
		_ = os.WriteFile(filepath.Join(cwd, last), []byte("fake output "+last), 0o644)
	}
	return 0
}

func leftPad(n, w int) string {
	s := strconv.Itoa(n)
	for len(s) < w {
		s = "0" + s
	}
	return s
}

// fakeCalls reads what the fake ffmpeg recorded.
type fakeCall struct {
	Args []string `json:"args"`
	Cwd  string   `json:"cwd"`
}

func readFakeCalls(t *testing.T, dir string) []fakeCall {
	t.Helper()
	var out []fakeCall
	for i := 0; ; i++ {
		raw, err := os.ReadFile(filepath.Join(dir, "call"+strconv.Itoa(i)+".json"))
		if err != nil {
			return out
		}
		var c fakeCall
		if err := json.Unmarshal(raw, &c); err != nil {
			t.Fatal(err)
		}
		out = append(out, c)
	}
}

// useFakeFFmpeg points FFmpeg at this test binary (see TestMain) and returns
// the log directory.
func useFakeFFmpeg(t *testing.T) string {
	t.Helper()
	log := t.TempDir()
	t.Setenv("FAKE_FF", "1")
	t.Setenv("FAKE_FF_LOG", log)
	return log
}

// jobRecorder collects what a job reports.
type jobRecorder struct {
	mu      sync.Mutex
	Outputs []string
	Lineage map[string][]string
	Result  json.RawMessage
	Logs    []string
	Title   string
}

func (r *jobRecorder) lineageOf(path string) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.Lineage[path]
}

// newJobCtx builds a job context for module tests. tools maps dep IDs to
// paths; an ID not in tools is "not installed".
func newJobCtx(t *testing.T, inputs []string, jo JobOptions, tools map[string]string) (*core.JobContext, *jobRecorder) {
	t.Helper()
	raw, err := json.Marshal(jo)
	if err != nil {
		t.Fatal(err)
	}
	rec := &jobRecorder{Lineage: map[string][]string{}}
	base := t.TempDir()
	job := core.NewJobContext(core.JobContext{
		ID: "job1", ModuleID: ModuleID, Inputs: inputs, Options: raw,
		OutputDir: filepath.Join(base, "lib", OutputSubdir), TempDir: filepath.Join(base, "tmp"),
	}, core.JobHooks{
		Log:   func(_ core.LogStream, line string) { rec.mu.Lock(); rec.Logs = append(rec.Logs, line); rec.mu.Unlock() },
		Title: func(s string) { rec.Title = s },
		Output: func(p string) (core.Output, error) {
			rec.mu.Lock()
			rec.Outputs = append(rec.Outputs, p)
			rec.mu.Unlock()
			return core.Output{Path: p}, nil
		},
		OutputFrom: func(p string, in []string) (core.Output, error) {
			rec.mu.Lock()
			rec.Outputs = append(rec.Outputs, p)
			rec.Lineage[p] = in
			rec.mu.Unlock()
			return core.Output{Path: p}, nil
		},
		Tool: func(id string) (string, error) {
			if p, ok := tools[id]; ok {
				return p, nil
			}
			return "", core.ErrDependencyMissing(id, "")
		},
		Result: func(b json.RawMessage) { rec.Result = b },
	})
	for _, d := range []string{job.OutputDir, job.TempDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return job, rec
}

// testModule is a module over an in-memory store with a media-URL fake.
func testModule(t *testing.T) (*Module, *memStore) {
	t.Helper()
	st := &memStore{}
	root := filepath.Join(t.TempDir(), "support", "projects")
	m := New(Deps{Store: st, ProjectsDir: root, MediaURL: func(p string) (string, error) { return "/media/tok/" + filepath.Base(p), nil }})
	return m, st
}

// testProject makes a small ink flipbook (3 frames) and returns its pieces.
func testProject(t *testing.T) (m *Module, id string, doc FlipDoc, dir string) {
	t.Helper()
	m, _ = testModule(t)
	d, err := NewDocSized(64, 64, 8, "#ffffff")
	if err != nil {
		t.Fatal(err)
	}
	d.Frames = []FlipFrame{
		{ID: "aaaaaaa1", Hold: 1, Inked: []string{}},
		{ID: "aaaaaaa2", Hold: 2, Inked: []string{}},
		{ID: "aaaaaaa3", Hold: 1, Inked: []string{}},
	}
	id, err = m.createProject(bg(), "Test book", d)
	if err != nil {
		t.Fatal(err)
	}
	return m, id, d, m.docs.Dir(id)
}

// inkBytes encodes a w x h bitmap of mostly clear pixels with the given
// (x, y) -> index points.
func inkBytes(t *testing.T, w, h int, pts map[[2]int]byte) []byte {
	t.Helper()
	b := InkBitmap{W: w, H: h, Data: make([]byte, w*h)}
	for p, v := range pts {
		b.Data[p[1]*w+p[0]] = v
	}
	raw, err := EncodeInk(b)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func b64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

// saveInkFile stores an .ink for a frame layer and lists it in the doc.
func saveInk(t *testing.T, m *Module, id string, frame, layer string, raw []byte) {
	t.Helper()
	if err := m.writeInks(bg(), id, map[string]string{frame + "/" + layer: b64(raw)}); err != nil {
		t.Fatal(err)
	}
}

func fileHash(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

// writeJPEG writes a w x h solid JPEG (with an optional EXIF orientation tag).
func writeJPEG(t *testing.T, path string, w, h int, c color.RGBA, orientation int) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for p := 0; p < len(img.Pix); p += 4 {
		img.Pix[p], img.Pix[p+1], img.Pix[p+2], img.Pix[p+3] = c.R, c.G, c.B, 255
	}
	var buf strings.Builder
	_ = buf
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if orientation > 1 {
		// SOI, a minimal Exif APP1 with one orientation tag, then the JPEG body.
		var body []byte
		enc := &sliceWriter{}
		if err := jpeg.Encode(enc, img, &jpeg.Options{Quality: 90}); err != nil {
			t.Fatal(err)
		}
		body = enc.b[2:] // drop SOI
		tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, byte(orientation), 0, 0, 0, 0, 0, 0}
		app1 := append([]byte("Exif\x00\x00"), tiff...)
		seg := []byte{0xff, 0xe1, 0, 0}
		binary.BigEndian.PutUint16(seg[2:], uint16(len(app1)+2))
		out := append([]byte{0xff, 0xd8}, seg...)
		out = append(out, app1...)
		out = append(out, body...)
		if _, err := f.Write(out); err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := jpeg.Encode(f, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
}

type sliceWriter struct{ b []byte }

func (s *sliceWriter) Write(p []byte) (int, error) { s.b = append(s.b, p...); return len(p), nil }

// wavBytes makes a 48 kHz s16le WAV of ms milliseconds of a constant tone.
func wavBytes(channels, ms int) []byte {
	n := 48 * ms * channels
	data := make([]byte, n*2)
	for i := 0; i < n; i++ {
		binary.LittleEndian.PutUint16(data[i*2:], uint16(int16(1000+i%50)))
	}
	hdr := make([]byte, 44)
	copy(hdr[0:], "RIFF")
	binary.LittleEndian.PutUint32(hdr[4:], uint32(36+len(data)))
	copy(hdr[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(hdr[16:], 16)
	binary.LittleEndian.PutUint16(hdr[20:], 1)
	binary.LittleEndian.PutUint16(hdr[22:], uint16(channels))
	binary.LittleEndian.PutUint32(hdr[24:], 48000)
	binary.LittleEndian.PutUint32(hdr[28:], uint32(48000*channels*2))
	binary.LittleEndian.PutUint16(hdr[32:], uint16(channels*2))
	binary.LittleEndian.PutUint16(hdr[34:], 16)
	copy(hdr[36:], "data")
	binary.LittleEndian.PutUint32(hdr[40:], uint32(len(data)))
	return append(hdr, data...)
}

func bg() context.Context { return context.Background() }

var colorRed = color.RGBA{200, 30, 30, 255}

func mustLocal(t *testing.T, s string) int64 {
	t.Helper()
	tm, err := time.ParseInLocation("2006-01-02 15:04:05", s, time.Local)
	if err != nil {
		t.Fatal(err)
	}
	return tm.UnixMilli()
}
