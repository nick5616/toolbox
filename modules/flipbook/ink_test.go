package flipbook

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"os"
	"testing"
)

func readJSON(t *testing.T, name string, v any) {
	t.Helper()
	raw, err := os.ReadFile(vectorPath(name))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, v); err != nil {
		t.Fatalf("%s: %v", name, err)
	}
}

func TestInkVectors(t *testing.T) {
	var v inkVectors
	readJSON(t, "flipbook-ink.json", &v)
	if len(v.Valid) < 5 || len(v.Invalid) < 5 {
		t.Fatalf("vectors look empty: %d valid, %d invalid", len(v.Valid), len(v.Invalid))
	}
	for _, c := range v.Valid {
		raw, err := base64.StdEncoding.DecodeString(c.Ink)
		if err != nil {
			t.Fatal(err)
		}
		b, err := DecodeInk(raw)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if b.W != c.W || b.H != c.H || sha(b.Data) != c.SHA256 || !bytes.Equal(b.Data, bytesOf(c.Indices)) {
			t.Errorf("%s: decoded %dx%d sha %s", c.Name, b.W, b.H, sha(b.Data))
		}
		// Round trip through our own encoder.
		again, err := EncodeInk(b)
		if err != nil {
			t.Fatal(err)
		}
		b2, err := DecodeInk(again)
		if err != nil || !bytes.Equal(b2.Data, b.Data) || b2.W != b.W || b2.H != b.H {
			t.Errorf("%s: round trip failed: %v", c.Name, err)
		}
	}
	for _, c := range v.Invalid {
		raw, _ := base64.StdEncoding.DecodeString(c.Ink)
		if _, err := DecodeInk(raw); err == nil {
			t.Errorf("%s: invalid ink accepted", c.Name)
		}
	}
}

// Spike (b), the other direction: ink bytes the frontend codec's primitive
// (CompressionStream "deflate") wrote must decode with compress/zlib.
// Regenerate with `node scripts/flipbook-ts-ink.mjs` in frontend/.
func TestDecodesTSEncodedInk(t *testing.T) {
	var v struct {
		Valid []inkVector `json:"valid"`
	}
	readJSON(t, "flipbook-ink-ts.json", &v)
	if len(v.Valid) < 5 {
		t.Fatal("fixture looks empty")
	}
	for _, c := range v.Valid {
		raw, err := base64.StdEncoding.DecodeString(c.Ink)
		if err != nil {
			t.Fatal(err)
		}
		b, err := DecodeInk(raw)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if b.W != c.W || b.H != c.H || sha(b.Data) != c.SHA256 {
			t.Errorf("%s: decoded %dx%d sha %s", c.Name, b.W, b.H, sha(b.Data))
		}
	}
}

func TestEncodeInkRefusals(t *testing.T) {
	for _, c := range []struct {
		name string
		b    InkBitmap
	}{
		{"zero", InkBitmap{W: 0, H: 1}},
		{"too wide", InkBitmap{W: 1921, H: 1, Data: make([]byte, 1921)}},
		{"too many pixels", InkBitmap{W: 1920, H: 1081, Data: make([]byte, 1920*1081)}},
		{"length", InkBitmap{W: 2, H: 2, Data: make([]byte, 3)}},
		{"index", InkBitmap{W: 1, H: 1, Data: []byte{17}}},
	} {
		if _, err := EncodeInk(c.b); err == nil {
			t.Errorf("%s accepted", c.name)
		}
	}
}

func TestCompositeVectors(t *testing.T) {
	var v compVectors
	readJSON(t, "flipbook-composite.json", &v)
	if len(v.Cases) < 5 {
		t.Fatalf("vectors look empty")
	}
	for _, c := range v.Cases {
		doc := FlipDoc{Width: c.W, Height: c.H, Paper: c.Paper}
		for i, s := range c.Inks {
			doc.Inks[i] = s
		}
		layers := map[string]InkBitmap{}
		for i, l := range c.Layers {
			doc.Layers[i] = FlipLayer{ID: l.ID, Hidden: l.Hidden}
			if l.Indices != nil {
				layers[l.ID] = InkBitmap{W: c.W, H: c.H, Data: bytesOf(l.Indices)}
			}
		}
		out := Composite(doc, FlipFrame{Paper: c.FramePaper}, layers, nil)
		if got := sha(out.Pix); got != c.SHA256 {
			t.Errorf("%s: sha %s, want %s", c.Name, got, c.SHA256)
		}
		for _, s := range c.Spots {
			o := s.Y*out.Stride + s.X*4
			got := sprintHex(out.Pix[o : o+4])
			if got != s.RGBA {
				t.Errorf("%s (%d,%d): %s, want %s", c.Name, s.X, s.Y, got, s.RGBA)
			}
		}
	}
}

func sprintHex(p []byte) string {
	const d = "0123456789abcdef"
	b := []byte{'#'}
	for _, v := range p {
		b = append(b, d[v>>4], d[v&15])
	}
	return string(b)
}

func TestCompositePhotoBackdrop(t *testing.T) {
	doc, _ := NewDocSized(64, 64, 8, "#ffffff")
	// Layer a draws ink 2 (Tomato) at (1,1); the photo is a flat blue.
	photo := image.NewRGBA(image.Rect(0, 0, 64, 64))
	for i := 0; i < len(photo.Pix); i += 4 {
		copy(photo.Pix[i:], []byte{10, 20, 200, 255})
	}
	top := InkBitmap{W: 64, H: 64, Data: make([]byte, 64*64)}
	top.Data[1*64+1] = 2
	out := Composite(doc, FlipFrame{Paper: "#000000"}, map[string]InkBitmap{"a": top}, photo)
	if got := out.RGBAAt(0, 0); got != (color.RGBA{10, 20, 200, 255}) {
		t.Errorf("photo pixel %v", got)
	}
	if got := out.RGBAAt(1, 1); got != (color.RGBA{0xe5, 0x53, 0x3d, 255}) {
		t.Errorf("ink over photo %v", got)
	}
	// A photo smaller than the canvas leaves paper beyond it.
	small := image.NewRGBA(image.Rect(0, 0, 2, 2))
	out = Composite(doc, FlipFrame{Paper: "#000000"}, nil, small)
	if got := out.RGBAAt(60, 60); got != (color.RGBA{0, 0, 0, 255}) {
		t.Errorf("beyond photo %v", got)
	}
}

func TestCompositeIgnoresOutOfRangeIndexes(t *testing.T) {
	doc, _ := NewDocSized(64, 64, 8, "")
	bmp := InkBitmap{W: 2, H: 1, Data: []byte{200, 1}}
	out := Composite(doc, FlipFrame{}, map[string]InkBitmap{"a": bmp}, nil)
	if out.RGBAAt(0, 0) != (color.RGBA{0xf6, 0xf1, 0xe3, 255}) || out.RGBAAt(1, 0) != (color.RGBA{0x2a, 0x2a, 0x2e, 255}) {
		t.Errorf("%v %v", out.RGBAAt(0, 0), out.RGBAAt(1, 0))
	}
}
