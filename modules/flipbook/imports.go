package flipbook

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/image/bmp"
	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/tiff"
	"golang.org/x/image/webp"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/imaging"
	"toolbox/core/media"
	"toolbox/core/par"
	"toolbox/core/projectdocs"
)

// jpegQuality is the photo quality (SPEC §4.2).
const jpegQuality = 92

// maxImportPixels refuses absurd pictures (decoded size).
const maxImportPixels = 200_000_000

// ---- decoding and fitting ---------------------------------------------------

// decodePicture reads any picture Toolbox can read (HEIC through the converter)
// upright (EXIF orientation applied).
func decodePicture(ctx context.Context, path string) (image.Image, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(readable)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	r := bytes.NewReader(raw)
	var cfg image.Config
	switch strings.ToLower(filepath.Ext(readable)) {
	case ".jpg", ".jpeg":
		cfg, err = jpeg.DecodeConfig(r)
	case ".png":
		cfg, err = png.DecodeConfig(r)
	case ".gif":
		cfg, err = gif.DecodeConfig(r)
	case ".webp":
		cfg, err = webp.DecodeConfig(r)
	case ".bmp":
		cfg, err = bmp.DecodeConfig(r)
	case ".tif", ".tiff":
		cfg, err = tiff.DecodeConfig(r)
	default:
		return nil, core.ValidationError("Flipbook can't read this kind of picture", nil)
	}
	if err != nil {
		return nil, core.ValidationError("This picture is damaged or unsupported", nil).WithCause(err)
	}
	if cfg.Width*cfg.Height > maxImportPixels {
		return nil, core.ValidationError("This picture is too large", nil)
	}
	_, _ = r.Seek(0, io.SeekStart)
	var img image.Image
	switch strings.ToLower(filepath.Ext(readable)) {
	case ".jpg", ".jpeg":
		img, err = jpeg.Decode(r)
	case ".png":
		img, err = png.Decode(r)
	case ".gif":
		img, err = gif.Decode(r)
	case ".webp":
		img, err = webp.Decode(r)
	case ".bmp":
		img, err = bmp.Decode(r)
	default:
		img, err = tiff.Decode(r)
	}
	if err != nil {
		return nil, core.ValidationError("This picture is damaged or unsupported", nil).WithCause(err)
	}
	return imaging.Orient(img, imaging.Orientation(readable)), nil
}

// fitRects returns where a w x h picture goes on a cw x ch canvas: the source
// rectangle to take and the destination rectangle to fill. cover fills the
// canvas (cropping the centre); contain fits inside (centred, the rest is
// padding).
func fitRects(sw, sh, cw, ch int, fit string) (src, dst image.Rectangle) {
	if fit == FitContain {
		// Largest size inside the canvas with the picture's shape.
		dw, dh := cw, ch
		if sw*ch > sh*cw { // wider than the canvas
			dh = max(1, int(float64(sh)*float64(cw)/float64(sw)+0.5))
		} else {
			dw = max(1, int(float64(sw)*float64(ch)/float64(sh)+0.5))
		}
		x, y := (cw-dw)/2, (ch-dh)/2
		return image.Rect(0, 0, sw, sh), image.Rect(x, y, x+dw, y+dh)
	}
	// cover: crop the source to the canvas's shape, centred.
	cropW, cropH := sw, sh
	if sw*ch > sh*cw { // wider: trim the sides
		cropW = max(1, int(float64(sh)*float64(cw)/float64(ch)+0.5))
	} else {
		cropH = max(1, int(float64(sw)*float64(ch)/float64(cw)+0.5))
	}
	cropW, cropH = min(cropW, sw), min(cropH, sh)
	x, y := (sw-cropW)/2, (sh-cropH)/2
	return image.Rect(x, y, x+cropW, y+cropH), image.Rect(0, 0, cw, ch)
}

// fitPicture draws img onto a cw x ch canvas filled with paper (so
// transparency and contain-fit padding show the paper), CatmullRom scaled.
func fitPicture(img image.Image, cw, ch int, fit, paperHex string) *image.RGBA {
	out := image.NewRGBA(image.Rect(0, 0, cw, ch))
	r, g, b, _ := ParseHex(paperHex)
	draw.Draw(out, out.Bounds(), &image.Uniform{color.RGBA{r, g, b, 255}}, image.Point{}, draw.Src)
	sb := img.Bounds()
	src, dst := fitRects(sb.Dx(), sb.Dy(), cw, ch, fit)
	src = src.Add(sb.Min)
	xdraw.CatmullRom.Scale(out, dst, img, src, xdraw.Over, nil)
	return out
}

func encodeJPEG(img image.Image) ([]byte, error) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: jpegQuality}); err != nil {
		return nil, fmt.Errorf("encode photo: %w", err)
	}
	return buf.Bytes(), nil
}

// ---- sorting ------------------------------------------------------------------

var digitRun = regexp.MustCompile(`\d+|\D+`)

// naturalLess orders names so IMG_2 comes before IMG_10, case-insensitively.
func naturalLess(a, b string) bool {
	pa, pb := digitRun.FindAllString(strings.ToLower(a), -1), digitRun.FindAllString(strings.ToLower(b), -1)
	for i := 0; i < len(pa) && i < len(pb); i++ {
		x, y := pa[i], pb[i]
		if unicode.IsDigit(rune(x[0])) && unicode.IsDigit(rune(y[0])) {
			nx, ex := strconv.ParseUint(x, 10, 64)
			ny, ey := strconv.ParseUint(y, 10, 64)
			if ex == nil && ey == nil && nx != ny {
				return nx < ny
			}
		}
		if x != y {
			return x < y
		}
	}
	return len(pa) < len(pb)
}

type picInput struct {
	Path  string
	Taken int64 // EXIF capture time (Unix ms), 0 = unknown
	Mod   int64 // file modification time (Unix ms)
	Order int
}

func sortPictures(in []picInput, how string) {
	switch how {
	case SortName:
		sort.SliceStable(in, func(i, j int) bool {
			bi, bj := filepath.Base(in[i].Path), filepath.Base(in[j].Path)
			if bi != bj {
				return naturalLess(bi, bj)
			}
			return in[i].Order < in[j].Order
		})
	case SortTaken:
		key := func(p picInput) int64 {
			if p.Taken != 0 {
				return p.Taken
			}
			return p.Mod
		}
		sort.SliceStable(in, func(i, j int) bool {
			ki, kj := key(in[i]), key(in[j])
			if ki != kj {
				return ki < kj
			}
			return naturalLess(filepath.Base(in[i].Path), filepath.Base(in[j].Path))
		})
	default: // given
		sort.SliceStable(in, func(i, j int) bool { return in[i].Order < in[j].Order })
	}
}

func gatherPictures(paths []string) []picInput {
	out := make([]picInput, 0, len(paths))
	for i, p := range paths {
		pi := picInput{Path: p, Order: i}
		if fi, err := os.Stat(p); err == nil {
			pi.Mod = fi.ModTime().UnixMilli()
		}
		ext := strings.ToLower(filepath.Ext(p))
		if ext == ".jpg" || ext == ".jpeg" {
			pi.Taken = exifTakenMs(p)
		}
		out = append(out, pi)
	}
	return out
}

// ---- import results (kept in memory: 999 frames outgrow a job result) -----------

const maxKeptResults = 32

func (m *Module) keepResult(jobID string, r ImportResult) {
	m.resMu.Lock()
	defer m.resMu.Unlock()
	if m.results == nil {
		m.results = map[string]ImportResult{}
	}
	if _, ok := m.results[jobID]; !ok {
		m.resultKeys = append(m.resultKeys, jobID)
	}
	m.results[jobID] = r
	for len(m.resultKeys) > maxKeptResults {
		delete(m.results, m.resultKeys[0])
		m.resultKeys = m.resultKeys[1:]
	}
}

func (m *Module) keptResult(jobID string) (ImportResult, bool) {
	m.resMu.Lock()
	defer m.resMu.Unlock()
	r, ok := m.results[jobID]
	return r, ok
}

// reportImport remembers the result and records it on the job when it fits.
func (m *Module) reportImport(job *core.JobContext, r ImportResult) {
	if r.Frames == nil {
		r.Frames = []ImportedFrame{}
	}
	if r.Skipped == nil {
		r.Skipped = []SkippedFile{}
	}
	m.keepResult(job.ID, r)
	_ = job.SetResult(r) // too large at 999 frames: the in-memory copy answers
}

// ---- photos ---------------------------------------------------------------------

// runImportPhotos is the "import-photos" action.
func (m *Module) runImportPhotos(ctx context.Context, job *core.JobContext, jo JobOptions) error {
	o := *jo.Photos
	dir, err := m.projectDir(ctx, jo.Project)
	if err != nil {
		return err
	}
	doc, err := m.loadDoc(ctx, jo.Project)
	if err != nil {
		return err
	}
	job.SetTitle(fmt.Sprintf("Adding %d pictures", len(job.Inputs)))
	pics := gatherPictures(job.Inputs)
	sortPictures(pics, o.Sort)

	room := MaxFrames - len(doc.Frames)
	var res ImportResult
	if room < len(pics) {
		for _, p := range pics[max(room, 0):] {
			res.Skipped = append(res.Skipped, SkippedFile{Path: p.Path, Reason: fmt.Sprintf("A flipbook holds at most %d frames", MaxFrames)})
		}
		pics = pics[:max(room, 0)]
	}
	type outcome struct {
		id  string
		err error
	}
	out, err := par.Map(ctx, len(pics), par.CPUHalf(), func(ctx context.Context, i int) (outcome, error) {
		id, err := m.importOnePhoto(ctx, dir, doc, pics[i].Path, o.Fit)
		job.Progress(float64(i+1)/float64(len(pics)), fmt.Sprintf("Adding pictures · %d of %d", i+1, len(pics)))
		if ctx.Err() != nil {
			return outcome{}, ctx.Err()
		}
		return outcome{id, err}, nil // a bad picture is skipped, not fatal
	})
	if err != nil {
		return fmt.Errorf("import cancelled: %w", err)
	}
	for i, oc := range out {
		if oc.err != nil {
			res.Skipped = append(res.Skipped, SkippedFile{Path: pics[i].Path, Reason: reasonOf(oc.err)})
			continue
		}
		res.Frames = append(res.Frames, ImportedFrame{PhotoID: oc.id, Source: pics[i].Path, TakenMs: pics[i].Taken})
	}
	m.reportImport(job, res)
	return nil
}

func reasonOf(err error) string {
	if ae := core.AsAppError(err); ae != nil && ae.Message != "" {
		return ae.Message
	}
	return "Couldn't read this picture"
}

func (m *Module) importOnePhoto(ctx context.Context, dir string, doc FlipDoc, path, fit string) (string, error) {
	img, err := decodePicture(ctx, path)
	if err != nil {
		return "", err
	}
	raw, err := encodeJPEG(fitPicture(img, doc.Width, doc.Height, fit, doc.Paper))
	if err != nil {
		return "", err
	}
	id := NewID()
	if err := writeFileAtomic(photoPath(dir, id), raw); err != nil {
		return "", err
	}
	return id, nil
}

// ---- video ----------------------------------------------------------------------

// VideoFrames is how many frames a range of a video makes at the flipbook's
// speed divided by every (rounded down, at least 1).
func VideoFrames(startMs, endMs, fps, every int) int {
	n := (endMs - startMs) * fps / (1000 * every)
	return max(n, 1)
}

// LongestVideoRangeMs is the longest range (ms) that makes at most room frames.
func LongestVideoRangeMs(room, fps, every int) int { return room * 1000 * every / fps }

// CheckVideoRange refuses a range that would make more frames than the
// flipbook has room for, naming the longest range that fits.
func CheckVideoRange(doc FlipDoc, o ImportVideoOptions) error {
	room := MaxFrames - len(doc.Frames)
	if room < 1 {
		return core.ValidationError(fmt.Sprintf("This flipbook is full (%d frames)", MaxFrames), nil)
	}
	n := VideoFrames(o.StartMs, o.EndMs, doc.FPS, o.Every)
	if n > room {
		longest := LongestVideoRangeMs(room, doc.FPS, o.Every)
		return core.ValidationError(
			fmt.Sprintf("That range makes %d frames at %s, but only %d fit. The longest range that fits is %.1f seconds.",
				n, rateText(doc.FPS, o.Every), room, float64(longest)/1000),
			map[string]string{"endMs": fmt.Sprintf("At most %.1f seconds from the start", float64(longest)/1000)})
	}
	return nil
}

func rateText(fps, every int) string {
	if every == 1 {
		return fmt.Sprintf("%d frames per second", fps)
	}
	return fmt.Sprintf("%d/%d frames per second", fps, every)
}

// VideoImportArgs is the FFmpeg command that cuts a range into f%05d.png at
// canvas size: seek, rate, scale to cover (crop), written to the cwd.
func VideoImportArgs(input string, startMs, endMs, fps, every, w, h int) []string {
	rate := strconv.Itoa(fps)
	if every > 1 {
		rate = fmt.Sprintf("%d/%d", fps, every)
	}
	vf := fmt.Sprintf("fps=%s,scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d", rate, w, h, w, h)
	args := []string{"-hide_banner", "-nostdin", "-y", "-nostats", "-progress", "pipe:1", "-ss", msSeconds(startMs)}
	if endMs > startMs { // 0 = to the end of the video
		args = append(args, "-to", msSeconds(endMs))
	}
	return append(args, "-i", input,
		"-an", "-sn", "-vf", vf, "-fps_mode", "cfr", "-start_number", "1", "f%05d.png")
}

// extractVideoFrames runs FFmpeg for one range and returns the PNG names, in order.
func (e *exporter) extractVideoFrames(ctx context.Context, ffmpeg, input string, startMs, endMs, fps, every, w, h int, maxFrames int, from, to float64) ([]string, error) {
	args := VideoImportArgs(input, startMs, endMs, fps, every, w, h)
	if err := e.runFF(ctx, ffmpeg, args, float64(endMs-startMs)/1000, "Cutting frames", "Cutting the video into frames failed", from, to); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(e.dir())
	if err != nil {
		return nil, err
	}
	var names []string
	for _, en := range entries {
		if n := en.Name(); strings.HasPrefix(n, "f") && strings.HasSuffix(n, ".png") && len(n) == len("f00001.png") {
			names = append(names, n)
		}
	}
	sort.Strings(names)
	if len(names) > maxFrames {
		names = names[:maxFrames]
	}
	return names, nil
}

// runImportVideo is the "import-video" action.
func (m *Module) runImportVideo(ctx context.Context, job *core.JobContext, jo JobOptions) error {
	o := *jo.Video
	dir, err := m.projectDir(ctx, jo.Project)
	if err != nil {
		return err
	}
	doc, err := m.loadDoc(ctx, jo.Project)
	if err != nil {
		return err
	}
	if err := CheckVideoRange(doc, o); err != nil {
		return err
	}
	ffmpeg, err := job.Tool(deps.FFmpeg)
	if err != nil {
		return err
	}
	input := job.Inputs[0]
	job.SetTitle(filepath.Base(input))
	endMs := o.EndMs
	if ffprobe, err := job.Tool(deps.FFprobe); err == nil {
		if info, err := media.Probe(ctx, ffprobe, input); err == nil {
			if info.Video == nil {
				return core.ValidationError("This file has no video", nil)
			}
			if info.DurationMs > 0 && int64(o.StartMs) >= info.DurationMs {
				return core.ValidationError("The start is past the end of the video", nil)
			}
			if info.DurationMs > 0 {
				endMs = int(min(int64(endMs), info.DurationMs))
			}
		}
	}
	room := MaxFrames - len(doc.Frames)
	e := &exporter{m: m, job: job}
	names, err := e.extractVideoFrames(ctx, ffmpeg, input, o.StartMs, endMs, doc.FPS, o.Every, doc.Width, doc.Height, room, 0, 0.7)
	if err != nil {
		return err
	}
	if len(names) == 0 {
		return core.ValidationError("No frames came out of that range", nil)
	}
	var res ImportResult
	frames, err := par.Map(ctx, len(names), par.CPUHalf(), func(ctx context.Context, i int) (ImportedFrame, error) {
		f, err := os.Open(filepath.Join(job.TempDir, names[i]))
		if err != nil {
			return ImportedFrame{}, err
		}
		defer f.Close()
		img, err := png.Decode(f)
		if err != nil {
			return ImportedFrame{}, fmt.Errorf("read frame: %w", err)
		}
		raw, err := encodeJPEG(fitPicture(img, doc.Width, doc.Height, FitCover, doc.Paper))
		if err != nil {
			return ImportedFrame{}, err
		}
		id := NewID()
		if err := writeFileAtomic(photoPath(dir, id), raw); err != nil {
			return ImportedFrame{}, err
		}
		job.Progress(0.7+0.3*float64(i+1)/float64(len(names)), fmt.Sprintf("Saving frames · %d of %d", i+1, len(names)))
		return ImportedFrame{PhotoID: id, Source: input}, nil
	})
	if err != nil {
		return err
	}
	res.Frames = frames
	m.reportImport(job, res)
	return nil
}

// ---- package import ---------------------------------------------------------------

// Package limits (SPEC §6).
const (
	maxPackageBytes   = 2 << 30
	maxPackageEntries = 20000
	maxPackageDocSize = 8 << 20
)

// packageEntry classifies a zip entry name: kind is "doc", "thumb", "ink",
// "photo", "sound" or "music" ("" = not allowed) and rel is the cleaned
// slash path inside the project. Names are rebuilt from validated pieces, so
// the result never contains "..", a drive, a leading slash or a backslash.
func packageEntry(name string) (kind, rel string) {
	if name == "" || strings.ContainsAny(name, "\\:\x00") || strings.HasPrefix(name, "/") {
		return "", ""
	}
	parts := strings.Split(name, "/")
	for _, p := range parts {
		if p == "" || p == "." || p == ".." {
			return "", ""
		}
	}
	switch {
	case name == "flipbook.json":
		return "doc", name
	case name == "thumb.jpg":
		return "thumb", name
	case len(parts) == 3 && parts[0] == "frames" && ValidID(parts[1]):
		if layer, ok := strings.CutSuffix(parts[2], ".ink"); ok && (layer == LayerBottom || layer == LayerMiddle || layer == LayerTop) {
			return "ink", name
		}
	case len(parts) == 2 && parts[0] == "photos":
		if id, ok := strings.CutSuffix(parts[1], ".jpg"); ok && ValidID(id) {
			return "photo", name
		}
	case len(parts) == 2 && parts[0] == "sounds":
		if id, ok := strings.CutSuffix(parts[1], ".wav"); ok && ValidID(id) {
			return "sound", name
		}
	case len(parts) == 2 && parts[0] == "music":
		if validMusicFile(name) {
			return "music", name
		}
	}
	return "", ""
}

func notAFlipbook(cause error) error {
	e := core.ValidationError("This isn't a flipbook file", nil)
	if cause != nil {
		return e.WithCause(cause)
	}
	return e
}

// runImportPackage is the "import-package" action: it always makes a new project.
func (m *Module) runImportPackage(ctx context.Context, job *core.JobContext, jo JobOptions) error {
	path := job.Inputs[0]
	job.SetTitle(filepath.Base(path))
	zr, err := zip.OpenReader(path)
	if err != nil {
		return notAFlipbook(err)
	}
	defer zr.Close()
	if len(zr.File) > maxPackageEntries {
		return core.ValidationError("This flipbook file has too many parts", nil)
	}
	var total uint64
	byName := map[string]*zip.File{}
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if f.Mode()&fs.ModeSymlink != 0 || !f.Mode().IsRegular() {
			return notAFlipbook(errors.New("links aren't allowed"))
		}
		kind, rel := packageEntry(f.Name)
		if kind == "" {
			return notAFlipbook(fmt.Errorf("unexpected entry %q", f.Name))
		}
		if _, dup := byName[rel]; dup {
			return notAFlipbook(fmt.Errorf("duplicate entry %q", f.Name))
		}
		total += f.UncompressedSize64
		if total > maxPackageBytes {
			return core.ValidationError("This flipbook file is too large (2 GB at most unpacked)", nil)
		}
		byName[rel] = f
	}
	docFile := byName["flipbook.json"]
	if docFile == nil {
		return notAFlipbook(nil)
	}
	raw, err := readZipLimited(docFile, maxPackageDocSize)
	if err != nil {
		return notAFlipbook(err)
	}
	var pf PackageFile
	if err := json.Unmarshal(raw, &pf); err != nil {
		return notAFlipbook(err)
	}
	ver, ok := strings.CutPrefix(pf.Format, PackageFormatPrefix)
	if !ok {
		return notAFlipbook(nil)
	}
	if n, err := strconv.Atoi(ver); err != nil {
		return notAFlipbook(err)
	} else if n > PackageVersion {
		return core.ValidationError("This flipbook was made by a newer Toolbox", nil).WithHint("Update Toolbox to open it")
	}
	doc := pf.Doc
	doc.Normalize()
	if err := doc.Validate(); err != nil {
		return err
	}

	stage := filepath.Join(job.TempDir, "package")
	var res ImportResult
	missing := func(rel string) {
		res.Skipped = append(res.Skipped, SkippedFile{Path: rel, Reason: fmt.Sprintf("Part of this flipbook is missing (%s)", rel)})
	}
	extract := func(rel string, check func([]byte) bool, limit int64) bool {
		f := byName[rel]
		if f == nil {
			return false
		}
		data, err := readZipLimited(f, limit)
		if err != nil || (check != nil && !check(data)) {
			return false
		}
		return writeFileAtomic(filepath.Join(stage, filepath.FromSlash(rel)), data) == nil
	}
	inkOK := func(data []byte) bool {
		b, err := DecodeInk(data)
		return err == nil && b.W == doc.Width && b.H == doc.Height
	}
	photoOK := func(data []byte) bool {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
		return err == nil && cfg.Width == doc.Width && cfg.Height == doc.Height
	}
	for i := range doc.Frames {
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("import cancelled: %w", err)
		}
		f := &doc.Frames[i]
		kept := make([]string, 0, len(f.Inked))
		for _, l := range f.Inked {
			rel := "frames/" + f.ID + "/" + l + ".ink"
			if extract(rel, inkOK, 64<<20) {
				kept = append(kept, l)
			} else {
				missing(rel)
			}
		}
		f.Inked = kept
		for _, p := range []*string{&f.Photo, &f.Guide} {
			if *p == "" {
				continue
			}
			rel := "photos/" + *p + ".jpg"
			if _, done := os.Stat(filepath.Join(stage, filepath.FromSlash(rel))); done == nil || extract(rel, photoOK, maxPhotoBytes) {
				continue
			}
			missing(rel)
			*p = ""
		}
		job.Progress(0.8*float64(i+1)/float64(len(doc.Frames)), "Unpacking")
	}
	if doc.Cover != "" {
		// cover is validated to exist
	}
	sounds := doc.Sounds[:0]
	gone := map[string]bool{}
	for _, s := range doc.Sounds {
		rel := "sounds/" + s.ID + ".wav"
		if extract(rel, func(b []byte) bool { _, err := ParseWAV(b); return err == nil }, maxSoundBytes) {
			sounds = append(sounds, s)
		} else {
			missing(rel)
			gone[s.ID] = true
		}
	}
	doc.Sounds = sounds
	if len(gone) > 0 {
		cues := doc.Cues[:0]
		for _, c := range doc.Cues {
			if !gone[c.Sound] {
				cues = append(cues, c)
			}
		}
		doc.Cues = cues
	}
	if doc.Music != nil {
		if !extract(doc.Music.File, nil, maxMusicBytes) {
			missing(doc.Music.File)
			doc.Music = nil
		}
	}
	extract("thumb.jpg", func(b []byte) bool { return checkJPEG(b, maxThumbDim, maxThumbDim, 0, 0) == nil }, maxThumbBytes)
	doc.Normalize()
	if err := doc.Validate(); err != nil {
		return err
	}

	name := jo.Package.Name
	if name == "" {
		name = pf.Name
	}
	id, err := m.createProject(ctx, projectdocs.CleanName(name), doc)
	if err != nil {
		return err
	}
	if err := moveTree(stage, m.docs.Dir(id)); err != nil {
		_ = m.docs.Delete(context.Background(), id)
		return fmt.Errorf("unpack the flipbook: %w", err)
	}
	res.Project = id
	m.reportImport(job, res)
	return nil
}

func readZipLimited(f *zip.File, limit int64) ([]byte, error) {
	if int64(f.UncompressedSize64) > limit {
		return nil, errors.New("entry is too large")
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("entry is larger than it says")
	}
	return data, nil
}

// moveTree moves the staged files into dst (renaming, or copying across volumes).
func moveTree(src, dst string) error {
	if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
		return os.MkdirAll(dst, 0o755)
	}
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := os.Rename(p, target); err != nil {
			return copyFileAtomic(p, target, 0)
		}
		return nil
	})
}
