package glam

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	xdraw "golang.org/x/image/draw"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/viz"
)

// The face data store (SPEC §4.3): cache/glam/<photoKey>/{stage.<ext>,
// faces.json, parts.png}. Face data never goes to the DB, job options or logs
// (SPEC §0.3).

// Store limits.
const (
	MaxStageLong   = 8192
	maxPartsLong   = 1024
	maxPartsBytes  = 8 << 20
	cacheMaxAge    = 60 * 24 * time.Hour
	cacheMaxBytes  = 2 << 30
	stageBaseName  = "stage"
	minStagePixels = 64
)

// storeMu serialises writes to the face store (one process, small files).
var storeMu sync.Mutex

func (m *Module) dirFor(path string) (string, error) {
	if m.cfg.CacheDir == "" {
		return "", core.Errorf(core.CodeInternal, "The face data folder isn't available")
	}
	key, err := viz.FileKey(path)
	if err != nil {
		return "", core.Errorf(core.CodeNotFound, "This photo doesn't exist any more").WithHint(filepath.Base(path)).WithCause(err)
	}
	return filepath.Join(m.cfg.CacheDir, key), nil
}

// stage is the staged copy of a photo.
type stage struct {
	Dir  string
	Path string
	W, H int
}

func fitSize(w, h, maxLong int) (int, int) {
	if long := max(w, h); long > maxLong {
		s := float64(maxLong) / float64(long)
		w, h = int(math.Round(float64(w)*s)), int(math.Round(float64(h)*s))
	}
	even := func(v int) int { return max(2, v/2*2) }
	return even(w), even(h)
}

func touch(dir string) {
	now := time.Now()
	_ = os.Chtimes(dir, now, now)
}

// ensureStage returns the photo's staged copy, making it when missing.
func (m *Module) ensureStage(ctx context.Context, input string) (stage, error) {
	dir, err := m.dirFor(input)
	if err != nil {
		return stage{}, err
	}
	// Two callers (the view's FaceState and a job, or two FaceStates) must not
	// stage the same photo at once: on Windows the second rename onto a stage
	// another reader has open fails with "Access is denied".
	lk, _ := m.dirLocks.LoadOrStore(dir, &sync.Mutex{})
	mu := lk.(*sync.Mutex)
	mu.Lock()
	defer mu.Unlock()
	for _, ext := range []string{".jpg", ".png"} {
		p := filepath.Join(dir, stageBaseName+ext)
		if f, err := os.Open(p); err == nil {
			cfg, _, derr := image.DecodeConfig(f)
			f.Close()
			if derr == nil {
				touch(dir)
				return stage{Dir: dir, Path: p, W: cfg.Width, H: cfg.Height}, nil
			}
			_ = os.Remove(p)
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return stage{}, core.Errorf(core.CodeInternal, "Couldn't make the face data folder").WithCause(err)
	}
	return stagePicture(ctx, input, dir)
}

// stagePicture writes an upright copy of the photo (long side ≤ 8192, even
// sizes) as dir/stage.jpg (stage.png when it has transparency).
func stagePicture(ctx context.Context, input, dir string) (stage, error) {
	readable, err := imaging.ToReadable(ctx, input)
	if err != nil {
		return stage{}, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return stage{}, core.Errorf(core.CodeNotFound, "This photo doesn't exist any more").WithCause(err)
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return stage{}, core.Errorf(core.CodeValidation, "Couldn't read this photo").WithHint(filepath.Base(input)).WithCause(err)
	}
	if int64(cfg.Width)*int64(cfg.Height) > imaging.MaxPixels {
		return stage{}, core.Errorf(core.CodeValidation, "This photo is too large").WithHint(filepath.Base(input))
	}
	if _, err := f.Seek(0, 0); err != nil {
		return stage{}, fmt.Errorf("rewinding %s: %w", filepath.Base(input), err)
	}
	src, _, err := image.Decode(f)
	if err != nil {
		return stage{}, core.Errorf(core.CodeValidation, "Couldn't read this photo").WithHint(filepath.Base(input)).WithCause(err)
	}
	if err := ctx.Err(); err != nil {
		return stage{}, err
	}
	img := imaging.Orient(src, imaging.Orientation(readable))
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if max(w, h) > MaxStageLong {
		nw, nh := fitSize(w, h, MaxStageLong)
		dst := image.NewNRGBA(image.Rect(0, 0, nw, nh))
		xdraw.CatmullRom.Scale(dst, dst.Bounds(), img, b, xdraw.Src, nil)
		img, w, h = dst, nw, nh
	}
	if w%2 != 0 || h%2 != 0 {
		w, h = w/2*2, h/2*2
		img = cropTo(img, w, h)
	}
	if w < minStagePixels || h < minStagePixels {
		return stage{}, core.ValidationError("This photo is too small for Glam (under 64 px)", nil)
	}
	opaque := true
	if o, ok := img.(interface{ Opaque() bool }); ok {
		opaque = o.Opaque()
	}
	ext := ".jpg"
	if !opaque {
		ext = ".png"
	}
	path := filepath.Join(dir, stageBaseName+ext)
	var buf bytes.Buffer
	if ext == ".png" {
		err = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, img)
	} else {
		err = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 98})
	}
	if err != nil {
		return stage{}, core.Errorf(core.CodeInternal, "Couldn't stage the photo").WithCause(err)
	}
	if err := writeAtomic(path, buf.Bytes()); err != nil {
		return stage{}, core.Errorf(core.CodeInternal, "Couldn't stage the photo").WithCause(err)
	}
	return stage{Dir: dir, Path: path, W: w, H: h}, nil
}

// cropTo returns img's top-left w×h part.
func cropTo(img image.Image, w, h int) image.Image {
	b := img.Bounds()
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	xdraw.Draw(dst, dst.Bounds(), img, b.Min, xdraw.Src)
	return dst
}

// writeAtomic writes data to a temp file beside path and renames it over.
func writeAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	_, err = tmp.Write(data)
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		_ = os.Remove(name)
		return err
	}
	return nil
}

// loadFaces reads and checks a photo's stored face data against its stage. A
// corrupt or mismatching pair is deleted (it will be found again).
func loadFaces(st stage) (StoredFaceData, bool) {
	fp, pp := filepath.Join(st.Dir, FacesFile), filepath.Join(st.Dir, PartsFile)
	raw, err := os.ReadFile(fp)
	if err != nil {
		return StoredFaceData{}, false
	}
	d, err := ParseFaceData(raw)
	if err == nil && (d.W != st.W || d.H != st.H) {
		err = fmt.Errorf("size mismatch")
	}
	if err == nil {
		if _, serr := os.Stat(pp); serr != nil {
			err = serr
		}
	}
	if err != nil {
		_ = os.Remove(fp)
		_ = os.Remove(pp)
		return StoredFaceData{}, false
	}
	return d, true
}

// FaceState implements the view's first look at a photo.
func (m *Module) FaceState(path string) (FaceState, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return FaceState{}, core.Errorf(core.CodeNotFound, "This photo doesn't exist any more").WithHint(filepath.Base(path)).WithCause(err)
	}
	st, err := m.ensureStage(context.Background(), path)
	if err != nil {
		return FaceState{}, err
	}
	res := FaceState{State: "missing", Moods: []MoodInfo{}, StageW: st.W, StageH: st.H, Date: fi.ModTime().Format("2006-01-02")}
	url := func(p string) (string, error) {
		if m.cfg.MediaURL == nil {
			return "", nil
		}
		return m.cfg.MediaURL(p)
	}
	if res.StageURL, err = url(st.Path); err != nil {
		return FaceState{}, fmt.Errorf("stage url: %w", err)
	}
	storeMu.Lock()
	d, ok := loadFaces(st)
	storeMu.Unlock()
	if !ok {
		return res, nil
	}
	res.State, res.Faces = "ready", len(d.Faces)
	for i, f := range d.Faces {
		ov := map[string]bool{}
		for k, v := range f.Moods {
			ov[k] = v
		}
		res.Moods = append(res.Moods, MoodInfo{Face: i, Overrides: ov})
	}
	if res.FacesURL, err = url(filepath.Join(st.Dir, FacesFile)); err != nil {
		return FaceState{}, fmt.Errorf("faces url: %w", err)
	}
	if res.PartsURL, err = url(filepath.Join(st.Dir, PartsFile)); err != nil {
		return FaceState{}, fmt.Errorf("parts url: %w", err)
	}
	return res, nil
}

// storeFaces validates and writes a photo's face data (parts first, so
// faces.json never refers to a missing file).
func storeFaces(st stage, facesJSON []byte, partsPNG []byte) error {
	d, err := ParseFaceData(facesJSON)
	if err != nil {
		return err
	}
	if d.W != st.W || d.H != st.H {
		return core.ValidationError("The face data is for a different picture size",
			map[string]string{"faces": fmt.Sprintf("%dx%d, expected %dx%d", d.W, d.H, st.W, st.H)})
	}
	if len(partsPNG) == 0 || len(partsPNG) > maxPartsBytes {
		return core.ValidationError("The hair and skin map is missing or too big", nil)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(partsPNG))
	if err != nil {
		return core.ValidationError("The hair and skin map isn't a PNG", nil)
	}
	if cfg.Width < 1 || cfg.Height < 1 || max(cfg.Width, cfg.Height) > maxPartsLong {
		return core.ValidationError("The hair and skin map has a bad size", nil)
	}
	expH := float64(cfg.Width) * float64(st.H) / float64(st.W)
	expW := float64(cfg.Height) * float64(st.W) / float64(st.H)
	if math.Abs(expH-float64(cfg.Height)) > 1 && math.Abs(expW-float64(cfg.Width)) > 1 {
		return core.ValidationError("The hair and skin map doesn't match the picture's shape", nil)
	}
	// Re-marshal what was validated so only known fields reach the disk.
	out, err := json.Marshal(d)
	if err != nil {
		return fmt.Errorf("encode face data: %w", err)
	}
	storeMu.Lock()
	defer storeMu.Unlock()
	if err := writeAtomic(filepath.Join(st.Dir, PartsFile), partsPNG); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the face data").WithCause(err)
	}
	if err := writeAtomic(filepath.Join(st.Dir, FacesFile), out); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the face data").WithCause(err)
	}
	return nil
}

// SaveFaces stores the faces the view found.
func (m *Module) SaveFaces(path, facesJSON, partsB64 string) error {
	st, err := m.ensureStage(context.Background(), path)
	if err != nil {
		return err
	}
	b64 := partsB64
	if i := strings.Index(b64, "base64,"); i >= 0 && strings.HasPrefix(b64, "data:") {
		b64 = b64[i+len("base64,"):]
	}
	if base64.StdEncoding.DecodedLen(len(b64)) > maxPartsBytes+8 {
		return core.ValidationError("The hair and skin map is too big", nil)
	}
	parts, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return core.ValidationError("The hair and skin map isn't valid base64", nil)
	}
	return storeFaces(st, []byte(facesJSON), parts)
}

// SetMood sets (or, with on == nil, clears) a face's mood override.
func (m *Module) SetMood(path string, face int, mood string, on *bool) error {
	if !slices.Contains(Moods, mood) {
		return core.ValidationError("Unknown mood", map[string]string{"mood": mood})
	}
	st, err := m.ensureStage(context.Background(), path)
	if err != nil {
		return err
	}
	storeMu.Lock()
	defer storeMu.Unlock()
	d, ok := loadFaces(st)
	if !ok {
		return core.Errorf(core.CodeNotFound, "This photo's faces haven't been found yet")
	}
	if face < 0 || face >= len(d.Faces) {
		return core.ValidationError("This photo has no such face", map[string]string{"face": fmt.Sprint(face)})
	}
	f := &d.Faces[face]
	if on == nil {
		delete(f.Moods, mood)
		if len(f.Moods) == 0 {
			f.Moods = nil
		}
	} else {
		if f.Moods == nil {
			f.Moods = map[string]bool{}
		}
		f.Moods[mood] = *on
	}
	out, err := json.Marshal(d)
	if err != nil {
		return fmt.Errorf("encode face data: %w", err)
	}
	if err := writeAtomic(filepath.Join(st.Dir, FacesFile), out); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the mood").WithCause(err)
	}
	return nil
}

// ForgetFaces deletes one photo's face data (the staged copy stays), or every
// Glam cache file with "".
func (m *Module) ForgetFaces(path string) error {
	if m.cfg.CacheDir == "" {
		return nil
	}
	storeMu.Lock()
	defer storeMu.Unlock()
	if path == "" {
		if err := os.RemoveAll(m.cfg.CacheDir); err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't delete the face data").WithCause(err)
		}
		return nil
	}
	key, err := viz.FileKey(path)
	if err != nil {
		return nil // the photo is gone: its key can't be known, nothing to forget by name
	}
	dir := filepath.Join(m.cfg.CacheDir, key)
	for _, f := range []string{FacesFile, PartsFile} {
		if err := os.Remove(filepath.Join(dir, f)); err != nil && !os.IsNotExist(err) {
			return core.Errorf(core.CodeInternal, "Couldn't delete the face data").WithCause(err)
		}
	}
	return nil
}

// faceDataFor returns a photo's face data paths ("" when none), finding the
// faces through the host when they aren't cached.
func (m *Module) faceDataFor(ctx context.Context, job *core.JobContext, host Host, st stage) (facesPath, partsPath string, err error) {
	for attempt := 0; attempt < 2; attempt++ {
		storeMu.Lock()
		_, ok := loadFaces(st)
		storeMu.Unlock()
		if ok {
			return filepath.Join(st.Dir, FacesFile), filepath.Join(st.Dir, PartsFile), nil
		}
		if err := host.WaitForHost(); err != nil {
			return "", "", core.Errorf(core.CodeToolFailed, "Open Toolbox's window to find the faces").WithHint("Glam finds faces in the app's window")
		}
		reply, err := host.FindFaces(ctx, job, viz.GlamFacesPlan{Image: st.Path, MaxFaces: MaxFaces})
		if err != nil {
			return "", "", err
		}
		var r struct {
			Faces    json.RawMessage `json:"faces"`
			PartsPNG string          `json:"partsPng"`
		}
		if err := json.Unmarshal([]byte(reply), &r); err != nil || len(r.Faces) == 0 {
			return "", "", &core.AppError{Code: "glam.faces", Message: "Couldn't read the faces in this photo"}
		}
		parts, derr := base64.StdEncoding.DecodeString(r.PartsPNG)
		if derr != nil || len(parts) == 0 {
			job.Logf("No hair and skin map came back, so this photo is rendered without face data")
			return "", "", nil
		}
		if err := storeFaces(st, r.Faces, parts); err != nil {
			if attempt == 1 {
				return "", "", &core.AppError{Code: "glam.faces", Message: "Couldn't read the faces in this photo", Err: err}
			}
			continue
		}
	}
	return "", "", &core.AppError{Code: "glam.faces", Message: "Couldn't read the faces in this photo"}
}

// PruneCache removes cache/glam folders older than 60 days, then the oldest
// until the cache is under 2 GB.
func (m *Module) PruneCache() { m.pruneCache(time.Now(), cacheMaxAge, cacheMaxBytes) }

func (m *Module) pruneCache(now time.Time, maxAge time.Duration, maxBytes int64) {
	if m.cfg.CacheDir == "" {
		return
	}
	entries, err := os.ReadDir(m.cfg.CacheDir)
	if err != nil {
		return
	}
	type dirInfo struct {
		path string
		mod  time.Time
		size int64
	}
	var dirs []dirInfo
	var total int64
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		p := filepath.Join(m.cfg.CacheDir, e.Name())
		fi, err := e.Info()
		if err != nil {
			continue
		}
		var size int64
		_ = filepath.WalkDir(p, func(_ string, d os.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				if i, ierr := d.Info(); ierr == nil {
					size += i.Size()
				}
			}
			return nil
		})
		if now.Sub(fi.ModTime()) > maxAge {
			_ = os.RemoveAll(p)
			continue
		}
		dirs = append(dirs, dirInfo{p, fi.ModTime(), size})
		total += size
	}
	sort.Slice(dirs, func(i, j int) bool { return dirs[i].mod.Before(dirs[j].mod) })
	for _, d := range dirs {
		if total <= maxBytes {
			break
		}
		_ = os.RemoveAll(d.path)
		total -= d.size
	}
}
