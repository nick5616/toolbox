package flipbook

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image/jpeg"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode"

	"toolbox/core"
	"toolbox/core/media"
	"toolbox/core/projectdocs"
)

// Limits of the per-project file API (SPEC §4.2, §9).
const (
	maxInkKeys        = 256
	maxInksBytes      = 8 << 20
	maxPhotoBytes     = 8 << 20
	maxSoundBytes     = 16 << 20
	maxMusicBytes     = 200 << 20
	maxThumbBytes     = 2 << 20
	maxThumbDim       = 512
	maxReelW          = 160 * 16
	maxReelH          = 512
	largeProjectBytes = 3 << 29 // 1.5 GiB (SPEC §9)
	// loadGrace is how old an unreferenced file must be before Load's compact
	// removes it, so another window's unsaved capture survives a Load. Close
	// compacts with no grace.
	loadGrace = 2 * time.Minute
)

func notFound() error { return core.Errorf(core.CodeNotFound, "Flipbook not found") }

// safeProjectID refuses IDs that could name anything but a project folder.
func safeProjectID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return false
		}
	}
	return true
}

// projectDir checks that id is a flipbook project and returns its folder
// (not created).
func (m *Module) projectDir(ctx context.Context, id string) (string, error) {
	if !safeProjectID(id) {
		return "", notFound()
	}
	if m.d.Store == nil {
		return "", core.Errorf(core.CodeInternal, "Flipbook has no store")
	}
	if kr, ok := m.d.Store.(projectdocs.KindReader); ok {
		k, err := kr.ProjectKind(ctx, id)
		if err != nil {
			return "", err
		}
		if k != core.ProjectFlipbook {
			return "", notFound()
		}
	} else if _, err := m.docs.Load(ctx, id); err != nil {
		return "", err
	}
	return m.docs.Dir(id), nil
}

func (m *Module) rememberSize(id string, w, h int) {
	m.sizeMu.Lock()
	defer m.sizeMu.Unlock()
	if m.sizes == nil {
		m.sizes = map[string][2]int{}
	}
	m.sizes[id] = [2]int{w, h}
}

func (m *Module) forgetSize(id string) {
	m.sizeMu.Lock()
	defer m.sizeMu.Unlock()
	delete(m.sizes, id)
}

// canvasSize is the project's fixed canvas size.
func (m *Module) canvasSize(ctx context.Context, id string) (w, h int, err error) {
	m.sizeMu.Lock()
	sz, ok := m.sizes[id]
	m.sizeMu.Unlock()
	if ok {
		return sz[0], sz[1], nil
	}
	doc, err := m.loadDoc(ctx, id)
	if err != nil {
		return 0, 0, err
	}
	return doc.Width, doc.Height, nil
}

// loadDoc reads a project's document (normalised).
func (m *Module) loadDoc(ctx context.Context, id string) (FlipDoc, error) {
	if !safeProjectID(id) {
		return FlipDoc{}, notFound()
	}
	doc, err := projectdocs.Get[FlipDoc](ctx, m.docs, id)
	if err != nil {
		return FlipDoc{}, err
	}
	doc.Normalize()
	m.rememberSize(id, doc.Width, doc.Height)
	return doc, nil
}

// writeFileAtomic writes data to path through a temp file and a rename.
func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create %s: %w", filepath.Base(dir), err)
	}
	f, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmp := f.Name()
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(tmp)
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return fmt.Errorf("save %s: %w", filepath.Base(path), err)
	}
	return nil
}

// copyFileAtomic streams src to dst through a temp file.
func copyFileAtomic(src, dst string, limit int64) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	out, err := os.CreateTemp(filepath.Dir(dst), ".tmp-*")
	if err != nil {
		return err
	}
	tmp := out.Name()
	var r io.Reader = in
	if limit > 0 {
		r = io.LimitReader(in, limit+1)
	}
	n, err := io.Copy(out, r)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err == nil && limit > 0 && n > limit {
		err = errors.New("file is larger than its limit")
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

// ---- inks ------------------------------------------------------------------

func parseInkKey(key string) (frame, layer string, ok bool) {
	frame, layer, ok = strings.Cut(key, "/")
	if !ok || !ValidID(frame) || (layer != LayerBottom && layer != LayerMiddle && layer != LayerTop) {
		return "", "", false
	}
	return frame, layer, true
}

func inkPath(dir, frame, layer string) string {
	return filepath.Join(dir, "frames", frame, layer+".ink")
}

// Inks returns .ink files as base64 keyed "<frame>/<layer>". Missing files are
// left out (a layer without a file is empty). A file that doesn't decode (or
// whose size isn't the canvas size) is renamed to .ink.bad and left out.
func (m *Module) readInks(ctx context.Context, id string, keys []string) (map[string]string, error) {
	if len(keys) > maxInkKeys {
		return nil, core.ValidationError(fmt.Sprintf("Ask for at most %d drawings at a time", maxInkKeys), nil)
	}
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return nil, err
	}
	w, h, err := m.canvasSize(ctx, id)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(keys))
	for _, key := range keys {
		frame, layer, ok := parseInkKey(key)
		if !ok {
			return nil, core.ValidationError(fmt.Sprintf("Unknown drawing %q", key), map[string]string{"keys": "Use <frame>/<layer>"})
		}
		p := inkPath(dir, frame, layer)
		raw, err := os.ReadFile(p)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("read drawing %s: %w", key, err)
		}
		if bmp, derr := DecodeInk(raw); derr != nil || bmp.W != w || bmp.H != h {
			_ = os.Rename(p, p+".bad")
			continue
		}
		out[key] = base64.StdEncoding.EncodeToString(raw)
	}
	return out, nil
}

// writeInks saves .ink files ("" deletes), validating each.
func (m *Module) writeInks(ctx context.Context, id string, inks map[string]string) error {
	if len(inks) > maxInkKeys {
		return core.ValidationError(fmt.Sprintf("Save at most %d drawings at a time", maxInkKeys), nil)
	}
	total := 0
	for _, v := range inks {
		total += len(v) / 4 * 3
	}
	if total > maxInksBytes {
		return core.ValidationError("That's too much drawing to save in one go", nil)
	}
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return err
	}
	w, h, err := m.canvasSize(ctx, id)
	if err != nil {
		return err
	}
	type job struct {
		path string
		data []byte
	}
	var jobs []job
	keys := make([]string, 0, len(inks))
	for k := range inks {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, key := range keys {
		frame, layer, ok := parseInkKey(key)
		if !ok {
			return core.ValidationError(fmt.Sprintf("Unknown drawing %q", key), map[string]string{"inks": "Use <frame>/<layer>"})
		}
		v := inks[key]
		if v == "" {
			jobs = append(jobs, job{path: inkPath(dir, frame, layer)})
			continue
		}
		raw, err := base64.StdEncoding.DecodeString(v)
		if err != nil {
			return core.ValidationError(fmt.Sprintf("Drawing %s isn't valid base64", key), nil).WithCause(err)
		}
		bmp, err := DecodeInk(raw)
		if err != nil {
			return err
		}
		if bmp.W != w || bmp.H != h {
			return core.ValidationError(fmt.Sprintf("Drawing %s is %d x %d but the flipbook is %d x %d", key, bmp.W, bmp.H, w, h), nil)
		}
		jobs = append(jobs, job{inkPath(dir, frame, layer), raw})
	}
	for _, j := range jobs {
		if j.data == nil {
			if err := os.Remove(j.path); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return fmt.Errorf("delete drawing: %w", err)
			}
			continue
		}
		if err := writeFileAtomic(j.path, j.data); err != nil {
			return err
		}
	}
	return nil
}

// badInks lists drawings that were set aside as unreadable ("<frame>/<layer>").
func (m *Module) badInks(ctx context.Context, id string) ([]string, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return nil, err
	}
	out := []string{}
	frames, err := os.ReadDir(filepath.Join(dir, "frames"))
	if err != nil {
		return out, nil
	}
	for _, f := range frames {
		if !f.IsDir() || !ValidID(f.Name()) {
			continue
		}
		files, _ := os.ReadDir(filepath.Join(dir, "frames", f.Name()))
		for _, e := range files {
			if layer, ok := strings.CutSuffix(e.Name(), ".ink.bad"); ok && e.Type().IsRegular() {
				if _, _, ok := parseInkKey(f.Name() + "/" + layer); ok {
					out = append(out, f.Name()+"/"+layer)
				}
			}
		}
	}
	sort.Strings(out)
	return out, nil
}

// clearBadInks deletes the set-aside drawings (the user asked: "Clear them").
func (m *Module) clearBadInks(ctx context.Context, id string) error {
	bad, err := m.badInks(ctx, id)
	if err != nil {
		return err
	}
	dir := m.docs.Dir(id)
	for _, k := range bad {
		frame, layer, _ := parseInkKey(k)
		if err := os.Remove(inkPath(dir, frame, layer) + ".bad"); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("delete damaged drawing: %w", err)
		}
	}
	return nil
}

// ---- document --------------------------------------------------------------

// open loads the document after compacting (with a short grace for files that
// may belong to an unsaved edit in another window).
func (m *Module) open(ctx context.Context, id string) (FlipDoc, error) {
	doc, err := m.loadDoc(ctx, id)
	if err != nil {
		return FlipDoc{}, err
	}
	if err := m.compact(m.docs.Dir(id), doc, loadGrace); err != nil {
		return FlipDoc{}, err
	}
	return doc, nil
}

// saveDoc validates and stores the document. It never deletes files, and the
// canvas size can't change after creation.
func (m *Module) saveDoc(ctx context.Context, id, name string, doc FlipDoc) error {
	doc.Normalize()
	if err := doc.Validate(); err != nil {
		return err
	}
	if _, err := m.projectDir(ctx, id); err != nil {
		return err
	}
	w, h, err := m.canvasSize(ctx, id)
	if err != nil {
		return err
	}
	if doc.Width != w || doc.Height != h {
		return fieldErr("width", "A flipbook's size can't change after it's made")
	}
	if _, err := m.docs.Save(ctx, id, name, doc); err != nil {
		return err
	}
	return nil
}

func (m *Module) createProject(ctx context.Context, name string, doc FlipDoc) (string, error) {
	info, err := m.docs.Create(ctx, name, doc)
	if err != nil {
		return "", err
	}
	m.rememberSize(info.ID, doc.Width, doc.Height)
	return info.ID, nil
}

// compact deletes the project's frame folders, photos, sounds and music that
// doc no longer references. It only ever touches names of the exact shapes this
// package writes, directly inside the project's own folders, and never follows
// links. Files newer than grace are kept.
func (m *Module) compact(dir string, doc FlipDoc, grace time.Duration) error {
	now := time.Now()
	keepable := func(e fs.DirEntry) bool {
		if grace <= 0 {
			return false
		}
		fi, err := e.Info()
		return err != nil || now.Sub(fi.ModTime()) < grace
	}
	frames := map[string]bool{}
	photos := map[string]bool{}
	sounds := map[string]bool{}
	for _, f := range doc.Frames {
		frames[f.ID] = true
		if f.Photo != "" {
			photos[f.Photo] = true
		}
		if f.Guide != "" {
			photos[f.Guide] = true
		}
	}
	for _, s := range doc.Sounds {
		sounds[s.ID] = true
	}
	music := ""
	if doc.Music != nil {
		music = strings.TrimPrefix(doc.Music.File, "music/")
	}

	var firstErr error
	note := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "frames"))
	for _, e := range entries {
		if !e.Type().IsDir() || !ValidID(e.Name()) || frames[e.Name()] || keepable(e) {
			continue
		}
		note(os.RemoveAll(filepath.Join(dir, "frames", e.Name())))
	}
	sweep := func(sub, ext string, keep func(stem string) bool) {
		entries, _ := os.ReadDir(filepath.Join(dir, sub))
		for _, e := range entries {
			if !e.Type().IsRegular() {
				continue
			}
			name := e.Name()
			if strings.HasPrefix(name, ".tmp-") {
				if fi, err := e.Info(); err == nil && now.Sub(fi.ModTime()) > time.Minute {
					note(os.Remove(filepath.Join(dir, sub, name)))
				}
				continue
			}
			if ext == "" { // music: one file
				if name == music || keepable(e) {
					continue
				}
				note(os.Remove(filepath.Join(dir, sub, name)))
				continue
			}
			stem, ok := strings.CutSuffix(name, ext)
			if !ok || !ValidID(stem) || keep(stem) || keepable(e) {
				continue
			}
			note(os.Remove(filepath.Join(dir, sub, name)))
		}
	}
	sweep("photos", ".jpg", func(s string) bool { return photos[s] })
	sweep("sounds", ".wav", func(s string) bool { return sounds[s] })
	sweep("music", "", nil)
	return firstErr
}

// ---- thumbnails and photos -------------------------------------------------

// decodeDataURL reads "data:<mime>;base64,<data>" for one of mimes.
func decodeDataURL(s string, limit int, mimes ...string) ([]byte, error) {
	rest, ok := strings.CutPrefix(s, "data:")
	if !ok {
		return nil, core.ValidationError("That isn't an image", nil)
	}
	head, data, ok := strings.Cut(rest, ",")
	if !ok || !strings.HasSuffix(head, ";base64") {
		return nil, core.ValidationError("That isn't an image", nil)
	}
	mime := strings.TrimSuffix(head, ";base64")
	okMime := false
	for _, m := range mimes {
		if mime == m {
			okMime = true
		}
	}
	if !okMime {
		return nil, core.ValidationError(fmt.Sprintf("Expected %s", strings.Join(mimes, " or ")), nil)
	}
	if len(data)/4*3 > limit+3 {
		return nil, core.ValidationError("That image is too large", nil)
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return nil, core.ValidationError("That image isn't valid base64", nil).WithCause(err)
	}
	if len(raw) > limit {
		return nil, core.ValidationError("That image is too large", nil)
	}
	return raw, nil
}

func checkJPEG(raw []byte, maxW, maxH int, exactW, exactH int) error {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return core.ValidationError("That isn't a JPEG picture", nil).WithCause(err)
	}
	if exactW > 0 && (cfg.Width != exactW || cfg.Height != exactH) {
		return core.ValidationError(fmt.Sprintf("The picture is %d x %d but the flipbook is %d x %d", cfg.Width, cfg.Height, exactW, exactH), nil)
	}
	if maxW > 0 && (cfg.Width > maxW || cfg.Height > maxH) {
		return core.ValidationError(fmt.Sprintf("The picture is larger than %d x %d", maxW, maxH), nil)
	}
	return nil
}

// saveThumbs writes thumb.jpg (<= 512 px) and reel.jpg (a one-row sprite);
// an empty URL leaves that file alone.
func (m *Module) saveThumbs(ctx context.Context, id, thumbURL, reelURL string) error {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return err
	}
	type item struct {
		name string
		raw  []byte
	}
	var items []item
	if thumbURL != "" {
		raw, err := decodeDataURL(thumbURL, maxThumbBytes, "image/jpeg")
		if err != nil {
			return err
		}
		if err := checkJPEG(raw, maxThumbDim, maxThumbDim, 0, 0); err != nil {
			return err
		}
		items = append(items, item{"thumb.jpg", raw})
	}
	if reelURL != "" {
		raw, err := decodeDataURL(reelURL, maxThumbBytes, "image/jpeg")
		if err != nil {
			return err
		}
		if err := checkJPEG(raw, maxReelW, maxReelH, 0, 0); err != nil {
			return err
		}
		items = append(items, item{"reel.jpg", raw})
	}
	for _, it := range items {
		if err := writeFileAtomic(filepath.Join(dir, it.name), it.raw); err != nil {
			return err
		}
	}
	return nil
}

func photoPath(dir, photoID string) string { return filepath.Join(dir, "photos", photoID+".jpg") }

// savePhoto stores a camera capture (already canvas-sized) as a new photo.
func (m *Module) savePhoto(ctx context.Context, id, dataURL string) (string, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return "", err
	}
	w, h, err := m.canvasSize(ctx, id)
	if err != nil {
		return "", err
	}
	raw, err := decodeDataURL(dataURL, maxPhotoBytes, "image/jpeg")
	if err != nil {
		return "", err
	}
	if err := checkJPEG(raw, 0, 0, w, h); err != nil {
		return "", err
	}
	pid := NewID()
	if err := writeFileAtomic(photoPath(dir, pid), raw); err != nil {
		return "", err
	}
	return pid, nil
}

func (m *Module) mediaURL(path string) (string, error) {
	if _, err := os.Stat(path); err != nil {
		return "", core.Errorf(core.CodeNotFound, "That file is missing")
	}
	if m.d.MediaURL == nil {
		return "", core.Errorf(core.CodeNotImplemented, "Previews aren't available here")
	}
	return m.d.MediaURL(path)
}

func (m *Module) photoURL(ctx context.Context, id, photoID string) (string, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return "", err
	}
	if !ValidID(photoID) {
		return "", notFound()
	}
	return m.mediaURL(photoPath(dir, photoID))
}

func (m *Module) soundURL(ctx context.Context, id, soundID string) (string, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return "", err
	}
	if !ValidID(soundID) {
		return "", notFound()
	}
	return m.mediaURL(filepath.Join(dir, "sounds", soundID+".wav"))
}

func (m *Module) musicURL(ctx context.Context, id string) (string, error) {
	doc, err := m.loadDoc(ctx, id)
	if err != nil {
		return "", err
	}
	if doc.Music == nil || !validMusicFile(doc.Music.File) {
		return "", core.Errorf(core.CodeNotFound, "This flipbook has no music")
	}
	return m.mediaURL(filepath.Join(m.docs.Dir(id), filepath.FromSlash(doc.Music.File)))
}

// ---- sounds and music ------------------------------------------------------

func cleanDisplayName(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > max {
		s = string(r[:max])
	}
	return s
}

// saveSound stores a WAV in the bin.
func (m *Module) saveSound(ctx context.Context, id, name, kind, kitID, source, wavBase64 string) (FlipSound, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return FlipSound{}, err
	}
	switch kind {
	case SoundKit, SoundRecorded, SoundImported:
	default:
		return FlipSound{}, fieldErr("kind", "A sound is kit, recorded or imported")
	}
	if kind == SoundKit && kitID == "" {
		return FlipSound{}, fieldErr("kitId", "A kit sound needs its kit ID")
	}
	if len(kitID) > 40 {
		return FlipSound{}, fieldErr("kitId", "That kit ID is too long")
	}
	if len(wavBase64)/4*3 > maxSoundBytes+3 {
		return FlipSound{}, core.ValidationError("That sound is too large (16 MB at most)", nil)
	}
	raw, err := base64.StdEncoding.DecodeString(wavBase64)
	if err != nil {
		return FlipSound{}, core.ValidationError("The sound isn't valid base64", nil).WithCause(err)
	}
	if len(raw) > maxSoundBytes {
		return FlipSound{}, core.ValidationError("That sound is too large (16 MB at most)", nil)
	}
	info, err := ParseWAV(raw)
	if err != nil {
		return FlipSound{}, err
	}
	if info.DurationMs > MaxSoundMs {
		return FlipSound{}, core.ValidationError("Sounds last at most 60 seconds", nil)
	}
	name = cleanDisplayName(name, MaxSoundName)
	if name == "" {
		name = "Sound"
	}
	s := FlipSound{ID: NewID(), Name: name, Kind: kind, KitID: kitID, Source: source, DurationMs: info.DurationMs}
	if kind != SoundImported {
		s.Source = ""
	}
	if err := writeFileAtomic(filepath.Join(dir, "sounds", s.ID+".wav"), raw); err != nil {
		return FlipSound{}, err
	}
	return s, nil
}

var musicExts = map[string]bool{".mp3": true, ".wav": true, ".flac": true, ".m4a": true, ".aac": true, ".ogg": true, ".opus": true, ".aiff": true, ".aif": true}

// sanitizeFileStem keeps a name safe as a single file name component.
func sanitizeFileStem(s string, max int) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || r == ' ' || r == '-' || r == '_' || r == '(' || r == ')':
			b.WriteRune(r)
		case r == '.':
			b.WriteRune('-')
		}
	}
	out := strings.Trim(strings.Join(strings.Fields(b.String()), " "), " -")
	if r := []rune(out); len(r) > max {
		out = strings.TrimSpace(string(r[:max]))
	}
	if out == "" {
		out = "music"
	}
	return out
}

// setMusic copies an audio file into the project as its music.
func (m *Module) setMusic(ctx context.Context, id, path string) (FlipMusic, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return FlipMusic{}, err
	}
	fi, err := os.Stat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return FlipMusic{}, core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path))
	}
	ext := strings.ToLower(filepath.Ext(path))
	if !musicExts[ext] {
		return FlipMusic{}, core.ValidationError("Choose an audio file (MP3, WAV, FLAC, M4A, OGG...)", nil)
	}
	if fi.Size() > maxMusicBytes {
		return FlipMusic{}, core.ValidationError("That song is too large (200 MB at most)", nil)
	}
	ms, err := m.audioDurationMs(ctx, path, ext)
	if err != nil {
		return FlipMusic{}, err
	}
	if ms > MaxMusicMs {
		return FlipMusic{}, core.ValidationError("Music lasts at most 10 minutes", nil)
	}
	base := filepath.Base(path)
	stem := sanitizeFileStem(strings.TrimSuffix(base, filepath.Ext(base)), 80)
	file := "music/" + stem + ext
	if !validMusicFile(file) {
		file = "music/music" + ext
	}
	dst := filepath.Join(dir, filepath.FromSlash(file))
	if err := copyFileAtomic(path, dst, maxMusicBytes); err != nil {
		return FlipMusic{}, fmt.Errorf("copy the music: %w", err)
	}
	// One song per flipbook: drop any other copy.
	if entries, err := os.ReadDir(filepath.Join(dir, "music")); err == nil {
		for _, e := range entries {
			if e.Type().IsRegular() && e.Name() != filepath.Base(dst) {
				_ = os.Remove(filepath.Join(dir, "music", e.Name()))
			}
		}
	}
	return FlipMusic{File: file, Name: strings.TrimSuffix(base, filepath.Ext(base)), Source: path, OffsetMs: 0, Gain: 0, DurationMs: ms}, nil
}

// audioDurationMs asks ffprobe when it's available, else reads the file's header.
func (m *Module) audioDurationMs(ctx context.Context, path, ext string) (int, error) {
	if m.d.Tool != nil {
		if probe, err := m.d.Tool("ffprobe"); err == nil && probe != "" {
			info, err := media.Probe(ctx, probe, path)
			if err == nil && info.DurationMs > 0 {
				return int(info.DurationMs), nil
			}
		}
	}
	ms, err := headerDurationMs(path, ext)
	if err != nil {
		return 0, core.Errorf(core.CodeDependencyMissing, "Couldn't tell how long this song is").
			WithHint("Install the Media pack (FFmpeg) in Settings → Tool packs, or choose a WAV, MP3 or FLAC file").WithCause(err)
	}
	return ms, nil
}

// ---- project-level actions -------------------------------------------------

// rename changes only the project's name.
func (m *Module) rename(ctx context.Context, id, name string) error {
	if !safeProjectID(id) {
		return notFound()
	}
	p, err := m.docs.Load(ctx, id)
	if err != nil {
		return err
	}
	p.Name = projectdocs.CleanName(name)
	p.UpdatedAt = core.NowMillis()
	return m.d.Store.PutProject(ctx, p)
}

// duplicate copies the project and every file in it.
func (m *Module) duplicate(ctx context.Context, id string) (string, error) {
	if !safeProjectID(id) {
		return "", notFound()
	}
	info, err := m.docs.Duplicate(ctx, id)
	if err != nil {
		return "", err
	}
	src, dst := m.docs.Dir(id), m.docs.Dir(info.ID)
	for _, sub := range []string{"frames", "photos", "sounds", "music"} {
		if err := copyTree(filepath.Join(src, sub), filepath.Join(dst, sub)); err != nil {
			_ = m.docs.Delete(ctx, info.ID)
			return "", fmt.Errorf("copy the flipbook's files: %w", err)
		}
	}
	m.forgetSize(info.ID)
	return info.ID, nil
}

// copyTree copies regular files (no links) from src to dst; a missing src is fine.
func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == src && errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		switch {
		case d.IsDir():
			return os.MkdirAll(target, 0o755)
		case d.Type().IsRegular():
			return copyFileAtomic(p, target, 0)
		}
		return nil
	})
}

func (m *Module) deleteProject(ctx context.Context, id string) error {
	if !safeProjectID(id) {
		return notFound()
	}
	m.forgetSize(id)
	return m.docs.Delete(ctx, id)
}

// projectBytes is the size of the project's folder (for the "large" warning at 1.5 GB).
func (m *Module) projectBytes(ctx context.Context, id string) (int64, error) {
	dir, err := m.projectDir(ctx, id)
	if err != nil {
		return 0, err
	}
	var n int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if fi, e := d.Info(); e == nil {
				n += fi.Size()
			}
		}
		return nil
	})
	return n, nil
}
