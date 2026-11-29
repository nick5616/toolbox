package flipbook

import (
	"archive/zip"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/imaging"
)

func writeSplitJPEG(t *testing.T, path string, w, h int, left, right color.RGBA) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := left
			if x >= w/2 {
				c = right
			}
			img.SetRGBA(x, y, c)
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := jpeg.Encode(f, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatal(err)
	}
}

func near(a, b [3]uint8) bool {
	for i := range a {
		d := int(a[i]) - int(b[i])
		if d < -12 || d > 12 {
			return false
		}
	}
	return true
}

func readPhotoFile(t *testing.T, dir, id string) image.Image {
	t.Helper()
	img, err := readPhoto(photoPath(dir, id))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

func runPhotos(t *testing.T, m *Module, id string, paths []string, o ImportPhotoOptions) (ImportResult, error) {
	t.Helper()
	job, _ := newJobCtx(t, paths, JobOptions{Action: ActionImportPhotos, Project: id, Photos: &o}, nil)
	err := m.Run(context.Background(), job)
	res, _ := m.keptResult("job1")
	return res, err
}

var (
	red  = color.RGBA{220, 30, 30, 255}
	blue = color.RGBA{30, 30, 220, 255}
)

func TestFitRects(t *testing.T) {
	cases := []struct {
		name     string
		sw, sh   int
		cw, ch   int
		fit      string
		src, dst image.Rectangle
	}{
		{"cover wide", 128, 64, 64, 64, FitCover, image.Rect(32, 0, 96, 64), image.Rect(0, 0, 64, 64)},
		{"cover tall", 64, 128, 64, 64, FitCover, image.Rect(0, 32, 64, 96), image.Rect(0, 0, 64, 64)},
		{"cover same shape", 200, 100, 64, 32, FitCover, image.Rect(0, 0, 200, 100), image.Rect(0, 0, 64, 32)},
		{"contain wide", 128, 64, 64, 64, FitContain, image.Rect(0, 0, 128, 64), image.Rect(0, 16, 64, 48)},
		{"contain tall", 64, 128, 64, 64, FitContain, image.Rect(0, 0, 64, 128), image.Rect(16, 0, 48, 64)},
	}
	for _, c := range cases {
		src, dst := fitRects(c.sw, c.sh, c.cw, c.ch, c.fit)
		if src != c.src || dst != c.dst {
			t.Errorf("%s: src %v dst %v, want %v %v", c.name, src, dst, c.src, c.dst)
		}
	}
}

func TestPhotoImportFitAndInputsUntouched(t *testing.T) {
	m, id, doc, dir := testProject(t)
	in := t.TempDir()
	wide := filepath.Join(in, "wide.jpg")
	writeSplitJPEG(t, wide, 128, 64, red, blue)
	hash := fileHash(t, wide)

	res, err := runPhotos(t, m, id, []string{wide}, ImportPhotoOptions{Fit: FitCover, Sort: SortName, As: AsPhoto, Hold: 1})
	if err != nil || len(res.Frames) != 1 || len(res.Skipped) != 0 {
		t.Fatalf("%+v %v", res, err)
	}
	img := readPhotoFile(t, dir, res.Frames[0].PhotoID)
	if b := img.Bounds(); b.Dx() != doc.Width || b.Dy() != doc.Height {
		t.Fatalf("size %v", b)
	}
	// Cover crops the centre: the left of the result is red, the right blue.
	if !near(pickColor(img, 4, 32), [3]uint8{220, 30, 30}) || !near(pickColor(img, 60, 32), [3]uint8{30, 30, 220}) {
		t.Errorf("cover: %v %v", pickColor(img, 4, 32), pickColor(img, 60, 32))
	}
	if res.Frames[0].Source != wide {
		t.Errorf("source %q", res.Frames[0].Source)
	}

	res, err = runPhotos(t, m, id, []string{wide}, ImportPhotoOptions{Fit: FitContain, Sort: SortName, As: AsPhoto, Hold: 1})
	if err != nil {
		t.Fatal(err)
	}
	img = readPhotoFile(t, dir, res.Frames[0].PhotoID)
	paper := hexRGB(doc.Paper)
	// Contain pads with the paper colour above and below.
	if !near(pickColor(img, 32, 2), paper) || !near(pickColor(img, 32, 61), paper) || !near(pickColor(img, 8, 32), [3]uint8{220, 30, 30}) {
		t.Errorf("contain: top %v middle %v", pickColor(img, 32, 2), pickColor(img, 8, 32))
	}
	if fileHash(t, wide) != hash {
		t.Error("the input picture was modified")
	}
}

func TestPhotoImportAppliesOrientation(t *testing.T) {
	m, id, _, dir := testProject(t)
	// 40 x 20 with orientation 6 (turn 90 degrees): it's really a 20 x 40 portrait.
	p := filepath.Join(t.TempDir(), "turned.jpg")
	writeJPEG(t, p, 40, 20, colorRed, 6)
	if o := imaging.Orientation(p); o != 6 {
		t.Fatalf("test file's orientation reads %d", o)
	}
	res, err := runPhotos(t, m, id, []string{p}, ImportPhotoOptions{Fit: FitContain, Sort: SortName, As: AsPhoto, Hold: 1})
	if err != nil || len(res.Frames) != 1 {
		t.Fatalf("%+v %v", res, err)
	}
	img := readPhotoFile(t, dir, res.Frames[0].PhotoID)
	paper := hexRGB("#ffffff")
	// A portrait picture contained in a square leaves paper at the left and right.
	if !near(pickColor(img, 3, 32), paper) || near(pickColor(img, 32, 3), paper) {
		t.Errorf("not upright: left %v top %v", pickColor(img, 3, 32), pickColor(img, 32, 3))
	}
}

type fakeHEIC struct{ png string }

func (f fakeHEIC) ToPNG(_ context.Context, _ string) (string, error) { return f.png, nil }
func (f fakeHEIC) Available() bool                                   { return true }

func TestPhotoImportHEICThroughConverter(t *testing.T) {
	m, id, _, dir := testProject(t)
	conv := filepath.Join(t.TempDir(), "converted.png")
	img := image.NewRGBA(image.Rect(0, 0, 64, 64))
	for p := 0; p < len(img.Pix); p += 4 {
		img.Pix[p], img.Pix[p+3] = 250, 255
	}
	f, _ := os.Create(conv)
	_ = png.Encode(f, img)
	f.Close()
	imaging.SetHEICConverter(fakeHEIC{conv})
	defer imaging.SetHEICConverter(nil)

	heic := filepath.Join(t.TempDir(), "IMG_1.HEIC")
	_ = os.WriteFile(heic, []byte("heic bytes"), 0o644)
	hash := fileHash(t, heic)
	res, err := runPhotos(t, m, id, []string{heic}, ImportPhotoOptions{Fit: FitCover, Sort: SortName, As: AsPhoto, Hold: 1})
	if err != nil || len(res.Frames) != 1 {
		t.Fatalf("%+v %v", res, err)
	}
	if c := pickColor(readPhotoFile(t, dir, res.Frames[0].PhotoID), 10, 10); !near(c, [3]uint8{250, 0, 0}) {
		t.Errorf("colour %v", c)
	}
	if fileHash(t, heic) != hash {
		t.Error("the HEIC was modified")
	}
	// Without a converter the picture is skipped with a reason, not fatal.
	imaging.SetHEICConverter(nil)
	res, err = runPhotos(t, m, id, []string{heic}, ImportPhotoOptions{Fit: FitCover, Sort: SortName, As: AsPhoto, Hold: 1})
	if err != nil || len(res.Frames) != 0 || len(res.Skipped) != 1 || res.Skipped[0].Path != heic || res.Skipped[0].Reason == "" {
		t.Errorf("no converter: %+v %v", res, err)
	}
}

func TestPhotoImportSkipsBadAndStopsAtTheLimit(t *testing.T) {
	m, id, doc, _ := testProject(t)
	dir := t.TempDir()
	good1, bad, good2 := filepath.Join(dir, "a.jpg"), filepath.Join(dir, "b.jpg"), filepath.Join(dir, "c.jpg")
	writeJPEG(t, good1, 30, 30, colorRed, 1)
	writeJPEG(t, good2, 30, 30, colorRed, 1)
	_ = os.WriteFile(bad, []byte("not a jpeg"), 0o644)
	res, err := runPhotos(t, m, id, []string{good1, bad, good2}, DefaultImportPhotoOptions())
	if err != nil || len(res.Frames) != 2 || len(res.Skipped) != 1 || res.Skipped[0].Path != bad {
		t.Fatalf("%+v %v", res, err)
	}

	// A flipbook with 998 frames has room for one more.
	for len(doc.Frames) < 998 {
		doc.Frames = append(doc.Frames, FlipFrame{ID: NewID(), Hold: 1, Inked: []string{}})
	}
	full, err := m.createProject(bg(), "Nearly full", doc)
	if err != nil {
		t.Fatal(err)
	}
	res, err = runPhotos(t, m, full, []string{good1, good2, good1}, DefaultImportPhotoOptions())
	if err != nil || len(res.Frames) != 1 || len(res.Skipped) != 2 || !strings.Contains(res.Skipped[0].Reason, "999") {
		t.Fatalf("limit: %+v %v", res, err)
	}
	_ = id
}

func TestSortPictures(t *testing.T) {
	mk := func(names ...string) []picInput {
		out := make([]picInput, len(names))
		for i, n := range names {
			out[i] = picInput{Path: "/x/" + n, Order: i}
		}
		return out
	}
	names := func(in []picInput) []string {
		out := []string{}
		for _, p := range in {
			out = append(out, filepath.Base(p.Path))
		}
		return out
	}
	in := mk("IMG_10.jpg", "img_2.jpg", "IMG_1.jpg", "b.jpg", "A.jpg")
	sortPictures(in, SortName)
	if want := []string{"A.jpg", "b.jpg", "IMG_1.jpg", "img_2.jpg", "IMG_10.jpg"}; !reflect.DeepEqual(names(in), want) {
		t.Errorf("name: %v", names(in))
	}
	in = mk("c", "a", "b")
	sortPictures(in, SortGiven)
	if !reflect.DeepEqual(names(in), []string{"c", "a", "b"}) {
		t.Errorf("given: %v", names(in))
	}
	in = mk("c", "a", "b", "d")
	in[0].Taken, in[1].Taken, in[2].Mod, in[3].Taken = 300, 100, 200, 0 // d: no EXIF and the oldest file
	in[3].Mod = 50
	sortPictures(in, SortTaken)
	if !reflect.DeepEqual(names(in), []string{"d", "a", "b", "c"}) {
		t.Errorf("taken: %v", names(in))
	}
}

func TestExifTakenTime(t *testing.T) {
	// A JPEG with an Exif block holding DateTimeOriginal in an Exif sub-IFD.
	date := "2024:05:06 07:08:09\x00"
	// TIFF (big endian): IFD0 at 8 with one entry (ExifIFD pointer -> 26); ExifIFD at 26 with one entry (0x9003 ASCII, 20 bytes -> offset 44); date at 44.
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8,
		0, 1, 0x87, 0x69, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0,
		0, 1, 0x90, 0x03, 0, 2, 0, 0, 0, 20, 0, 0, 0, 44, 0, 0, 0, 0}
	tiff = append(tiff, date...)
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	seg := []byte{0xff, 0xe1, byte((len(app1) + 2) >> 8), byte(len(app1) + 2)}
	file := append([]byte{0xff, 0xd8}, seg...)
	file = append(file, app1...)
	file = append(file, 0xff, 0xd9)
	p := filepath.Join(t.TempDir(), "x.jpg")
	_ = os.WriteFile(p, file, 0o644)
	got := exifTakenMs(p)
	want := mustLocal(t, "2024-05-06 07:08:09")
	if got != want {
		t.Errorf("taken %d want %d", got, want)
	}
	if exifTakenMs(filepath.Join(t.TempDir(), "none.jpg")) != 0 {
		t.Error("missing file")
	}
}

func TestVideoRangeLimits(t *testing.T) {
	doc, _ := NewDocSized(64, 64, 8, "#ffffff")
	doc.Frames = make([]FlipFrame, 900)
	o := ImportVideoOptions{StartMs: 0, EndMs: 20000, Every: 1, As: AsGuide}
	err := CheckVideoRange(doc, o)
	if !isCode(err, core.CodeValidation) || !strings.Contains(err.Error(), "12.4 seconds") {
		t.Errorf("160 frames into 99 of room: %v", err)
	}
	o.EndMs = 12000 // 96 frames
	if err := CheckVideoRange(doc, o); err != nil {
		t.Errorf("fits: %v", err)
	}
	o.Every = 2
	o.EndMs = 24000 // 8/2 = 4 fps -> 96 frames
	if err := CheckVideoRange(doc, o); err != nil {
		t.Errorf("every 2 fits: %v", err)
	}
	doc.Frames = make([]FlipFrame, 999)
	if err := CheckVideoRange(doc, ImportVideoOptions{EndMs: 1000, Every: 1}); !isCode(err, core.CodeValidation) {
		t.Errorf("full flipbook: %v", err)
	}
	if VideoFrames(0, 1000, 8, 1) != 8 || VideoFrames(0, 1000, 8, 3) != 2 || VideoFrames(0, 10, 1, 1) != 1 {
		t.Error("VideoFrames")
	}
}

func TestVideoImportArgs(t *testing.T) {
	got := strings.Join(VideoImportArgs("C:\\v\\clip.mp4", 1500, 4000, 12, 1, 640, 360), " ")
	for _, want := range []string{"-ss 1.500", "-to 4.000", "-i C:\\v\\clip.mp4", "fps=12,scale=640:360:force_original_aspect_ratio=increase,crop=640:360", "-fps_mode cfr", "f%05d.png", "-an"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %s", want, got)
		}
	}
	if g := strings.Join(VideoImportArgs("v.mp4", 0, 0, 8, 3, 64, 64), " "); !strings.Contains(g, "fps=8/3") || strings.Contains(g, "-to") {
		t.Errorf("every 3, open end: %s", g)
	}
}

func TestVideoImportWithFakeFFmpeg(t *testing.T) {
	logDir := useFakeFFmpeg(t)
	t.Setenv("FAKE_FF_FRAMES", "5")
	t.Setenv("FAKE_FF_W", "64")
	t.Setenv("FAKE_FF_H", "64")
	m, id, _, dir := testProject(t)
	video := filepath.Join(t.TempDir(), "clip.mp4")
	_ = os.WriteFile(video, []byte("pretend video"), 0o644)
	hash := fileHash(t, video)
	o := ImportVideoOptions{StartMs: 1000, EndMs: 2000, Every: 2, As: AsGuide}
	job, _ := newJobCtx(t, []string{video}, JobOptions{Action: ActionImportVideo, Project: id, Video: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	calls := readFakeCalls(t, logDir)
	if len(calls) != 1 || calls[0].Cwd != job.TempDir {
		t.Fatalf("calls %+v (want one run in %s)", calls, job.TempDir)
	}
	a := strings.Join(calls[0].Args, " ")
	if !strings.Contains(a, "-ss 1.000 -to 2.000 -i "+video) || !strings.Contains(a, "fps=8/2,scale=64:64") {
		t.Errorf("args: %s", a)
	}
	res, _ := m.keptResult("job1")
	if len(res.Frames) != 5 || res.Frames[0].Source != video {
		t.Fatalf("%+v", res)
	}
	for _, f := range res.Frames {
		img := readPhotoFile(t, dir, f.PhotoID)
		if img.Bounds().Dx() != 64 || img.Bounds().Dy() != 64 {
			t.Errorf("frame size %v", img.Bounds())
		}
	}
	if fileHash(t, video) != hash {
		t.Error("the video was modified")
	}
}

func TestVideoImportRefusedBeforeFFmpegRuns(t *testing.T) {
	logDir := useFakeFFmpeg(t)
	m, _, doc, _ := testProject(t)
	for len(doc.Frames) < 900 {
		doc.Frames = append(doc.Frames, FlipFrame{ID: NewID(), Hold: 1, Inked: []string{}})
	}
	id, _ := m.createProject(bg(), "Big", doc)
	video := filepath.Join(t.TempDir(), "clip.mp4")
	_ = os.WriteFile(video, []byte("x"), 0o644)
	o := ImportVideoOptions{StartMs: 0, EndMs: 20000, Every: 1, As: AsPhoto}
	job, _ := newJobCtx(t, []string{video}, JobOptions{Action: ActionImportVideo, Project: id, Video: &o}, map[string]string{deps.FFmpeg: os.Args[0]})
	err := m.Run(bg(), job)
	if !isCode(err, core.CodeValidation) || !strings.Contains(err.Error(), "longest range") {
		t.Fatalf("%v", err)
	}
	if len(readFakeCalls(t, logDir)) != 0 {
		t.Error("ffmpeg ran for a refused range")
	}
	// The same refusal at submit time, with no job queued (the service has no job manager here).
	s := NewService(nil, m)
	if _, err := s.ImportVideo(id, video, o); !isCode(err, core.CodeValidation) || !strings.Contains(err.Error(), "longest range") {
		t.Errorf("service: %v", err)
	}
	// Without FFmpeg the job says so.
	o.EndMs = 2000
	job, _ = newJobCtx(t, []string{video}, JobOptions{Action: ActionImportVideo, Project: id, Video: &o}, nil)
	if err := m.Run(bg(), job); !isCode(err, core.CodeDependencyMissing) {
		t.Errorf("no ffmpeg: %v", err)
	}
}

// ---- package import refusals -------------------------------------------------

type zipItem struct {
	name string
	data []byte
	mode fs.FileMode
	size uint64 // declared uncompressed size when set (CreateRaw)
}

func makeZip(t *testing.T, items ...zipItem) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "x.flipbook")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	for _, it := range items {
		h := &zip.FileHeader{Name: it.name, Method: zip.Store}
		if it.mode != 0 {
			h.SetMode(it.mode)
		}
		if it.size > 0 {
			h.UncompressedSize64, h.CompressedSize64 = it.size, uint64(len(it.data))
			w, err := zw.CreateRaw(h)
			if err != nil {
				t.Fatal(err)
			}
			_, _ = w.Write(it.data)
			continue
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write(it.data)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	f.Close()
	return p
}

func packageDoc(t *testing.T, mut func(*PackageFile)) []byte {
	t.Helper()
	d, _ := NewDocSized(64, 64, 8, "#ffffff")
	d.Frames = []FlipFrame{{ID: "aaaaaaa1", Hold: 1, Inked: []string{"a"}}, {ID: "aaaaaaa2", Hold: 1, Inked: []string{}}}
	pf := PackageFile{Format: "toolbox-flipbook/1", Name: "Packaged", Doc: d}
	if mut != nil {
		mut(&pf)
	}
	raw, err := json.Marshal(pf)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func importPackageErr(t *testing.T, m *Module, st *memStore, path string) error {
	t.Helper()
	before := fileHash(t, path)
	job, _ := newJobCtx(t, []string{path}, JobOptions{Action: ActionImportPackage, Package: &ImportPackageOptions{}}, nil)
	err := m.Run(bg(), job)
	if fileHash(t, path) != before {
		t.Error("the package file was modified")
	}
	if err != nil && len(st.m) != 0 {
		t.Errorf("a refused package left a project behind (%d)", len(st.m))
	}
	return err
}

func TestPackageImportRefusals(t *testing.T) {
	good := inkBytes(t, 64, 64, nil)
	doc := zipItem{name: "flipbook.json", data: packageDoc(t, nil)}
	ink := zipItem{name: "frames/aaaaaaa1/a.ink", data: good}
	cases := []struct {
		name string
		path func() string
		want string
	}{
		{"not a zip", func() string {
			p := filepath.Join(t.TempDir(), "x.flipbook")
			_ = os.WriteFile(p, []byte("hello"), 0o644)
			return p
		}, "isn't a flipbook file"},
		{"no document", func() string { return makeZip(t, ink) }, "isn't a flipbook file"},
		{"zip slip", func() string { return makeZip(t, doc, ink, zipItem{name: "../evil.txt", data: []byte("x")}) }, "isn't a flipbook file"},
		{"nested slip", func() string {
			return makeZip(t, doc, ink, zipItem{name: "frames/aaaaaaa1/../../../evil.ink", data: []byte("x")})
		}, "isn't a flipbook file"},
		{"absolute", func() string { return makeZip(t, doc, ink, zipItem{name: "/etc/passwd", data: []byte("x")}) }, "isn't a flipbook file"},
		{"drive letter", func() string { return makeZip(t, doc, ink, zipItem{name: "C:/evil.txt", data: []byte("x")}) }, "isn't a flipbook file"},
		{"backslash", func() string { return makeZip(t, doc, ink, zipItem{name: `frames\aaaaaaa1\a.ink`, data: good}) }, "isn't a flipbook file"},
		{"unknown prefix", func() string { return makeZip(t, doc, ink, zipItem{name: "scripts/run.bat", data: []byte("x")}) }, "isn't a flipbook file"},
		{"bad layer", func() string { return makeZip(t, doc, zipItem{name: "frames/aaaaaaa1/d.ink", data: good}) }, "isn't a flipbook file"},
		{"bad photo name", func() string { return makeZip(t, doc, ink, zipItem{name: "photos/..jpg", data: good}) }, "isn't a flipbook file"},
		{"link", func() string {
			return makeZip(t, doc, ink, zipItem{name: "photos/pppppp01.jpg", data: []byte("/etc/passwd"), mode: fs.ModeSymlink | 0o777})
		}, "isn't a flipbook file"},
		{"duplicate", func() string { return makeZip(t, doc, ink, ink) }, "isn't a flipbook file"},
		{"oversize", func() string {
			return makeZip(t, doc, zipItem{name: "music/big.mp3", data: []byte("x"), size: 3 << 30})
		}, "too large"},
		{"newer format", func() string {
			return makeZip(t, zipItem{name: "flipbook.json", data: packageDoc(t, func(p *PackageFile) { p.Format = "toolbox-flipbook/2" })}, ink)
		}, "newer Toolbox"},
		{"other format", func() string {
			return makeZip(t, zipItem{name: "flipbook.json", data: packageDoc(t, func(p *PackageFile) { p.Format = "something/1" })}, ink)
		}, "isn't a flipbook file"},
		{"bad doc", func() string {
			return makeZip(t, zipItem{name: "flipbook.json", data: packageDoc(t, func(p *PackageFile) { p.Doc.FPS = 7 })}, ink)
		}, "speed steps"},
		{"junk doc", func() string { return makeZip(t, zipItem{name: "flipbook.json", data: []byte("{nope")}) }, "isn't a flipbook file"},
	}
	for _, c := range cases {
		m, st := testModule(t)
		err := importPackageErr(t, m, st, c.path())
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v (want %q)", c.name, err, c.want)
		}
	}
}

func TestPackageImportTooManyEntries(t *testing.T) {
	items := []zipItem{{name: "flipbook.json", data: packageDoc(t, nil)}}
	for i := 0; i < maxPackageEntries; i++ {
		items = append(items, zipItem{name: fmt.Sprintf("photos/%08d.jpg", i), data: nil})
	}
	m, st := testModule(t)
	err := importPackageErr(t, m, st, makeZip(t, items...))
	if err == nil || !strings.Contains(err.Error(), "too many") {
		t.Errorf("%v", err)
	}
}

func TestPackageImportKeepsWhatIsValid(t *testing.T) {
	m, st := testModule(t)
	wrongSize := inkBytes(t, 32, 32, nil)
	doc := packageDoc(t, func(p *PackageFile) {
		p.Doc.Frames[1].Inked = []string{"b"}
		p.Doc.Frames[1].Photo = "pppppp01"
		p.Doc.Sounds = []FlipSound{{ID: "ssssss01", Name: "gone", Kind: SoundKit, KitID: "k"}}
		p.Doc.Cues = []FlipCue{{ID: "ccccccc1", Frame: "aaaaaaa1", Sound: "ssssss01"}}
		p.Doc.Music = &FlipMusic{File: "music/a.mp3", Name: "a", DurationMs: 1000}
	})
	// Frame 1's ink is missing, frame 2's has the wrong size; the photo, sound and music are missing.
	path := makeZip(t, zipItem{name: "flipbook.json", data: doc}, zipItem{name: "frames/aaaaaaa2/b.ink", data: wrongSize})
	job, _ := newJobCtx(t, []string{path}, JobOptions{Action: ActionImportPackage, Package: &ImportPackageOptions{Name: "Kept"}}, nil)
	if err := m.Run(bg(), job); err != nil {
		t.Fatal(err)
	}
	res, _ := m.keptResult("job1")
	if res.Project == "" || len(st.m) != 1 {
		t.Fatalf("%+v", res)
	}
	var missing []string
	for _, s := range res.Skipped {
		if !strings.HasPrefix(s.Reason, "Part of this flipbook is missing (") {
			t.Errorf("reason %q", s.Reason)
		}
		missing = append(missing, s.Path)
	}
	want := []string{"frames/aaaaaaa1/a.ink", "frames/aaaaaaa2/b.ink", "photos/pppppp01.jpg", "sounds/ssssss01.wav", "music/a.mp3"}
	if !reflect.DeepEqual(missing, want) {
		t.Errorf("skipped %v", missing)
	}
	got, err := m.loadDoc(bg(), res.Project)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Frames[0].Inked) != 0 || len(got.Frames[1].Inked) != 0 || got.Frames[1].Photo != "" || len(got.Sounds) != 0 || len(got.Cues) != 0 || got.Music != nil {
		t.Errorf("document still names missing parts: %+v", got)
	}
	if p, _ := m.docs.Load(bg(), res.Project); p.Name != "Kept" {
		t.Errorf("name %q", p.Name)
	}
}
