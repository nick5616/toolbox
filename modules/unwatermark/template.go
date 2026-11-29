package unwatermark

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"toolbox/core"
)

// Template is a watermark with its logo pixels: RGB = the logo's colour,
// A = its opacity (straight alpha), at the reference size (Watermark.Box).
type Template struct {
	Watermark
	Logo *image.NRGBA
}

// Store keeps saved watermarks on disk and just-estimated ones in memory.
type Store struct {
	dir  string
	mu   sync.Mutex
	temp map[string]Template
}

// NewStore returns a store rooted at dir (<support>/watermarks).
func NewStore(dir string) *Store { return &Store{dir: dir, temp: map[string]Template{}} }

func newID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func validID(id string) bool {
	if len(id) != 16 {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil
}

// PutTemp keeps an estimated template for the app session and returns its
// temp ID.
func (s *Store) PutTemp(t Template) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := newID()
	if len(s.temp) >= 20 {
		s.temp = map[string]Template{}
	}
	s.temp[id] = t
	return id
}

// Resolve returns the template a reference names.
func (s *Store) Resolve(ref WatermarkRef) (Template, error) {
	if ref.TempID != "" {
		s.mu.Lock()
		t, ok := s.temp[ref.TempID]
		s.mu.Unlock()
		if ok {
			return t, nil
		}
		return Template{}, core.ValidationError("That logo was found in an earlier session. Find it again or pick a saved one.", nil)
	}
	if ref.ID == "" {
		return Template{}, core.ValidationError("Pick a logo to remove", map[string]string{"watermark": "Pick a logo to remove"})
	}
	return s.Load(ref.ID)
}

// Load reads a saved template.
func (s *Store) Load(id string) (Template, error) {
	if !validID(id) {
		return Template{}, core.Errorf(core.CodeNotFound, "That saved logo doesn't exist")
	}
	d := filepath.Join(s.dir, id)
	b, err := os.ReadFile(filepath.Join(d, "meta.json"))
	if err != nil {
		return Template{}, core.Errorf(core.CodeNotFound, "That saved logo doesn't exist").WithCause(err)
	}
	var wm Watermark
	if err := json.Unmarshal(b, &wm); err != nil {
		return Template{}, fmt.Errorf("read logo meta: %w", err)
	}
	f, err := os.Open(filepath.Join(d, "logo.png"))
	if err != nil {
		return Template{}, fmt.Errorf("open logo: %w", err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		return Template{}, fmt.Errorf("decode logo: %w", err)
	}
	return Template{Watermark: wm, Logo: toNRGBA(img)}, nil
}

func toNRGBA(img image.Image) *image.NRGBA {
	if n, ok := img.(*image.NRGBA); ok {
		return n
	}
	b := img.Bounds()
	out := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			out.Set(x, y, img.At(b.Min.X+x, b.Min.Y+y))
		}
	}
	return out
}

// Save writes a template under a new ID with name.
func (s *Store) Save(t Template, name string) (Watermark, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Watermark{}, core.ValidationError("Give the logo a name", map[string]string{"name": "Give the logo a name"})
	}
	list, err := s.List()
	if err != nil {
		return Watermark{}, err
	}
	if len(list) >= MaxSaved {
		return Watermark{}, core.ValidationError(fmt.Sprintf("You can keep up to %d logos. Delete one first.", MaxSaved), nil)
	}
	wm := t.Watermark
	wm.ID, wm.Name, wm.Logo = newID(), name, ""
	if wm.CreatedAt == 0 {
		wm.CreatedAt = time.Now().UnixMilli()
	}
	d := filepath.Join(s.dir, wm.ID)
	if err := os.MkdirAll(d, 0o755); err != nil {
		return Watermark{}, fmt.Errorf("create logo dir: %w", err)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, t.Logo); err != nil {
		return Watermark{}, fmt.Errorf("encode logo: %w", err)
	}
	if err := os.WriteFile(filepath.Join(d, "logo.png"), buf.Bytes(), 0o644); err != nil {
		return Watermark{}, fmt.Errorf("write logo: %w", err)
	}
	if err := s.writeMeta(wm); err != nil {
		return Watermark{}, err
	}
	return wm, nil
}

func (s *Store) writeMeta(wm Watermark) error {
	wm.Logo = ""
	b, err := json.MarshalIndent(wm, "", "  ")
	if err != nil {
		return fmt.Errorf("encode logo meta: %w", err)
	}
	if err := os.WriteFile(filepath.Join(s.dir, wm.ID, "meta.json"), b, 0o644); err != nil {
		return fmt.Errorf("write logo meta: %w", err)
	}
	return nil
}

// SaveTemp saves a temp template under name.
func (s *Store) SaveTemp(tempID, name string) (Watermark, error) {
	t, err := s.Resolve(WatermarkRef{TempID: tempID})
	if err != nil {
		return Watermark{}, err
	}
	return s.Save(t, name)
}

// List returns the saved watermarks, newest first, with Logo previews.
func (s *Store) List() ([]Watermark, error) {
	out := []Watermark{}
	ents, err := os.ReadDir(s.dir)
	if err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, fmt.Errorf("list logos: %w", err)
	}
	for _, e := range ents {
		if !e.IsDir() || !validID(e.Name()) {
			continue
		}
		t, err := s.Load(e.Name())
		if err != nil {
			continue
		}
		t.Watermark.Logo = LogoDataURL(t.Logo, 256)
		out = append(out, t.Watermark)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out, nil
}

// Rename renames a saved watermark.
func (s *Store) Rename(id, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return core.ValidationError("Give the logo a name", map[string]string{"name": "Give the logo a name"})
	}
	t, err := s.Load(id)
	if err != nil {
		return err
	}
	t.Watermark.Name = name
	return s.writeMeta(t.Watermark)
}

// Delete removes a saved watermark.
func (s *Store) Delete(id string) error {
	if !validID(id) {
		return core.Errorf(core.CodeNotFound, "That saved logo doesn't exist")
	}
	if err := os.RemoveAll(filepath.Join(s.dir, id)); err != nil {
		return fmt.Errorf("delete logo: %w", err)
	}
	return nil
}

// LogoDataURL encodes a logo as a PNG data URL scaled to ≤ maxDim (nearest
// neighbour is fine for a preview).
func LogoDataURL(logo *image.NRGBA, maxDim int) string {
	if logo == nil {
		return ""
	}
	b := logo.Bounds()
	w, h := b.Dx(), b.Dy()
	img := logo
	if long := max(w, h); long > maxDim && long > 0 {
		nw, nh := max(1, w*maxDim/long), max(1, h*maxDim/long)
		small := image.NewNRGBA(image.Rect(0, 0, nw, nh))
		for y := 0; y < nh; y++ {
			for x := 0; x < nw; x++ {
				small.SetNRGBA(x, y, logo.NRGBAAt(b.Min.X+x*w/nw, b.Min.Y+y*h/nh))
			}
		}
		img = small
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return ""
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
}
