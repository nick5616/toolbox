package boards

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/store"
)

func solid(w, h int, c color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

func writePNG(t *testing.T, path string, img image.Image) {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

func newModule(t *testing.T) (*Module, string) {
	t.Helper()
	support := t.TempDir()
	lib := t.TempDir()
	db, err := store.Open(filepath.Join(support, "toolbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	m := New(Config{Store: db, ProjectsDir: filepath.Join(support, "projects"), Outputs: db, LibraryDir: func() string { return lib }})
	return m, lib
}

func TestPaletteTwoHalves(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 100, 100))
	for y := 0; y < 100; y++ {
		for x := 0; x < 100; x++ {
			if x < 70 {
				img.SetNRGBA(x, y, color.NRGBA{200, 30, 30, 255})
			} else {
				img.SetNRGBA(x, y, color.NRGBA{20, 40, 220, 255})
			}
		}
	}
	got := PaletteOf(img, 6)
	want := []string{"#c81e1e", "#1428dc"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("palette = %v, want %v (most common first)", got, want)
	}
}

func TestPaletteDeterministicAndBounded(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 160, 90))
	for y := 0; y < 90; y++ {
		for x := 0; x < 160; x++ {
			img.SetNRGBA(x, y, color.NRGBA{uint8(x * 255 / 159), uint8(y * 255 / 89), uint8((x + y) % 256), 255})
		}
	}
	a, b := PaletteOf(img, 8), PaletteOf(img, 8)
	if !reflect.DeepEqual(a, b) {
		t.Fatalf("not deterministic: %v vs %v", a, b)
	}
	if len(a) < 5 || len(a) > 8 {
		t.Fatalf("got %d colours, want 5..8: %v", len(a), a)
	}
	for _, c := range a {
		if !hexColor.MatchString(c) {
			t.Fatalf("bad colour %q", c)
		}
	}
	if got := PaletteOf(img, 100); len(got) > MaxPalette {
		t.Fatalf("not capped: %d", len(got))
	}
}

func TestPaletteIgnoresTransparent(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 10, 10)) // all transparent
	if got := PaletteOf(img, 5); len(got) != 0 {
		t.Fatalf("transparent picture gave %v", got)
	}
	img.SetNRGBA(3, 3, color.NRGBA{10, 20, 30, 255})
	if got := PaletteOf(img, 5); !reflect.DeepEqual(got, []string{"#0a141e"}) {
		t.Fatalf("got %v", got)
	}
}

func TestPaletteOfFile(t *testing.T) {
	p := filepath.Join(t.TempDir(), "a.png")
	writePNG(t, p, solid(20, 20, color.NRGBA{0, 128, 0, 255}))
	got, err := PaletteOfFile(context.Background(), p, 5)
	if err != nil || !reflect.DeepEqual(got, []string{"#008000"}) {
		t.Fatalf("got %v, %v", got, err)
	}
	if _, err := PaletteOfFile(context.Background(), filepath.Join(t.TempDir(), "gone.png"), 5); err == nil {
		t.Fatal("a missing picture should fail")
	}
}

func goodBoard() Board {
	b := NewBoard()
	b.Tiles = []Tile{
		{ID: "a", Kind: KindText, X: 0, Y: 0, W: 200, H: 100, Text: "hello", Colors: []string{}},
		{ID: "b", Kind: KindSwatch, X: 300, Y: 0, W: 200, H: 80, Colors: []string{"#112233"}},
		{ID: "g", Kind: KindGroup, X: -20, Y: -20, W: 600, H: 300, Title: "Mood", Colors: []string{}},
	}
	b.Arrows = []Arrow{{ID: "r1", From: "a", To: "b"}}
	return b
}

func TestValidate(t *testing.T) {
	if err := Validate(goodBoard()); err != nil {
		t.Fatalf("good board: %v", err)
	}
	abs := filepath.Join(t.TempDir(), "x.png")
	tests := []struct {
		name string
		edit func(*Board)
	}{
		{"version", func(b *Board) { b.Version = 2 }},
		{"dup id", func(b *Board) { b.Tiles[1].ID = "a" }},
		{"kind", func(b *Board) { b.Tiles[0].Kind = "weird" }},
		{"size", func(b *Board) { b.Tiles[0].W = 2 }},
		{"huge", func(b *Board) { b.Tiles[0].H = 99999 }},
		{"coord", func(b *Board) { b.Tiles[0].X = 5e9 }},
		{"fill", func(b *Board) { b.Tiles[0].Fill = "red" }},
		{"swatch empty", func(b *Board) { b.Tiles[1].Colors = nil }},
		{"swatch bad", func(b *Board) { b.Tiles[1].Colors = []string{"blue"} }},
		{"image no path", func(b *Board) { b.Tiles[0] = Tile{ID: "a", Kind: KindImage, W: 100, H: 100} }},
		{"image rel path", func(b *Board) { b.Tiles[0] = Tile{ID: "a", Kind: KindImage, W: 100, H: 100, Path: "x.png"} }},
		{"link scheme", func(b *Board) { b.Tiles[0] = Tile{ID: "a", Kind: KindLink, W: 100, H: 100, URL: "file:///etc/passwd"} }},
		{"text long", func(b *Board) { b.Tiles[0].Text = strings.Repeat("x", MaxTextChars+1) }},
		{"arrow missing", func(b *Board) { b.Arrows[0].To = "zzz" }},
		{"arrow self", func(b *Board) { b.Arrows[0].To = "a" }},
		{"grid", func(b *Board) { b.Grid = "stars" }},
		{"zoom", func(b *Board) { b.View.Zoom = 100 }},
		{"too many", func(b *Board) {
			for i := 0; i < MaxTiles; i++ {
				b.Tiles = append(b.Tiles, Tile{ID: core.NewID(), Kind: KindText, W: 50, H: 50})
			}
		}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			b := goodBoard()
			tc.edit(&b)
			if err := Validate(b); err == nil {
				t.Fatal("expected a validation error")
			}
		})
	}
	ok := goodBoard()
	ok.Tiles[0] = Tile{ID: "a", Kind: KindImage, W: 100, H: 100, Path: abs, Colors: []string{}}
	if err := Validate(ok); err != nil {
		t.Fatalf("image tile: %v", err)
	}
}

func TestKindOfFile(t *testing.T) {
	for p, want := range map[string]string{
		"a.JPG": KindImage, "b.heic": KindImage, "c.mp4": KindVideo, "d.flac": KindAudio,
		"e.md": KindNote, "f.zip": "", "g": "",
	} {
		if got := KindOfFile(p); got != want {
			t.Errorf("KindOfFile(%q) = %q, want %q", p, got, want)
		}
	}
}

func TestPlaceRowsBelowExisting(t *testing.T) {
	existing := []Tile{{X: 100, Y: 50, W: 200, H: 100}, {X: 400, Y: 60, W: 100, H: 300}}
	fresh := []Tile{{W: 1000, H: 200}, {W: 700, H: 100}, {W: 500, H: 100}}
	Place(existing, fresh)
	if fresh[0].X != 100 || fresh[0].Y != 360+placeBelow {
		t.Fatalf("first at %v,%v", fresh[0].X, fresh[0].Y)
	}
	if fresh[1].Y != fresh[0].Y || fresh[1].X != 100+1000+placeGap {
		t.Fatalf("second should sit beside the first: %+v", fresh[1])
	}
	// 100+1000+24+700+24+500 exceeds the row (1800): the third wraps.
	if fresh[2].X != 100 || fresh[2].Y != fresh[0].Y+200+placeGap {
		t.Fatalf("third should wrap under the tallest of the row: %+v", fresh[2])
	}
	empty := []Tile{{W: 10, H: 10}}
	Place(nil, empty)
	if empty[0].X != 0 || empty[0].Y != 0 {
		t.Fatalf("on an empty board tiles start at the origin: %+v", empty[0])
	}
}

func TestFitBox(t *testing.T) {
	if w, h := FitBox(4000, 2000, 320); w != 320 || h != 160 {
		t.Fatalf("got %v×%v", w, h)
	}
	if w, h := FitBox(0, 0, 320); w != 320 || h != 320 {
		t.Fatalf("unknown size: %v×%v", w, h)
	}
}

func TestNotePreview(t *testing.T) {
	notes := filepath.Join(t.TempDir(), "Notes")
	if err := os.MkdirAll(filepath.Join(notes, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(rel, s string) string {
		p := filepath.Join(notes, rel)
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	p := write("sub/a.md", "---\ntags: [x]\n---\n# The Heading\n\nFirst line\nSecond line\n")
	got, err := ReadNotePreview(notes, p)
	if err != nil || got.Title != "The Heading" || got.Excerpt != "First line\nSecond line" || !got.Exists {
		t.Fatalf("got %+v, %v", got, err)
	}
	q := write("b.md", "---\ntitle: \"From front matter\"\n---\nbody text\n")
	if got, _ := ReadNotePreview(notes, q); got.Title != "From front matter" || got.Excerpt != "body text" {
		t.Fatalf("got %+v", got)
	}
	r := write("c.md", "no heading here\r\nsecond\r\n")
	if got, _ := ReadNotePreview(notes, r); got.Title != "c" || got.Excerpt != "no heading here\nsecond" {
		t.Fatalf("got %+v", got)
	}
	// A note that is gone still gets a title from its name.
	if got, err := ReadNotePreview(notes, filepath.Join(notes, "gone.md")); err != nil || got.Exists || got.Title != "gone" {
		t.Fatalf("missing: %+v, %v", got, err)
	}
	// Outside Notes, or not Markdown, is refused.
	outside := filepath.Join(t.TempDir(), "x.md")
	if err := os.WriteFile(outside, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{outside, filepath.Join(notes, "..", "x.md"), write("d.txt", "t"), notes, "rel.md", ""} {
		if _, err := ReadNotePreview(notes, bad); err == nil {
			t.Errorf("%q should be refused", bad)
		}
	}
}

func TestAppendCreatesFindsAndPlaces(t *testing.T) {
	m, _ := newModule(t)
	ctx := context.Background()
	dir := t.TempDir()
	a, b := filepath.Join(dir, "a.png"), filepath.Join(dir, "b.png")
	writePNG(t, a, solid(640, 320, color.NRGBA{200, 0, 0, 255}))
	writePNG(t, b, solid(100, 100, color.NRGBA{0, 0, 200, 255}))

	tiles, skipped, err := m.tilesFor(ctx, []string{a, "https://example.com/x", filepath.Join(dir, "z.zip"), b}, true)
	if err != nil || skipped != 1 {
		t.Fatalf("tiles: %v, skipped %d", err, skipped)
	}
	kinds := []string{}
	for _, tl := range tiles {
		kinds = append(kinds, tl.Kind)
	}
	if !reflect.DeepEqual(kinds, []string{KindImage, KindLink, KindImage, KindSwatch, KindSwatch}) {
		t.Fatalf("kinds %v (pictures and links in order, swatches after)", kinds)
	}
	if tiles[0].W != 320 || tiles[0].H != 160 {
		t.Fatalf("picture tile size %v×%v", tiles[0].W, tiles[0].H)
	}

	res, err := m.Append(ctx, Options{BoardName: "Mood  board"}, tiles)
	if err != nil || res.Added != 5 || res.Board != "Mood board" {
		t.Fatalf("append: %+v, %v", res, err)
	}
	doc, err := m.Get(ctx, res.BoardID)
	if err != nil || len(doc.Tiles) != 5 {
		t.Fatalf("doc: %v, %d tiles", err, len(doc.Tiles))
	}
	// The same name finds the same board (any case) and goes below what is there.
	more, _, _ := m.tilesFor(ctx, []string{b}, false)
	res2, err := m.Append(ctx, Options{BoardName: "mood BOARD"}, more)
	if err != nil || res2.BoardID != res.BoardID {
		t.Fatalf("second append: %+v, %v", res2, err)
	}
	doc, _ = m.Get(ctx, res.BoardID)
	if len(doc.Tiles) != 6 || doc.Tiles[5].Y <= doc.Tiles[0].Y {
		t.Fatalf("doc after second append: %d tiles, last at y=%v", len(doc.Tiles), doc.Tiles[5].Y)
	}
	// By ID, an unknown board is an error and nothing is made.
	if _, err := m.Append(ctx, Options{BoardID: "nope"}, more); err == nil {
		t.Fatal("an unknown board ID should fail")
	}
	list, _ := m.docs.List(ctx)
	if len(list) != 1 {
		t.Fatalf("%d boards, want 1", len(list))
	}
}

func TestAppendRefusesPastTheLimit(t *testing.T) {
	m, _ := newModule(t)
	ctx := context.Background()
	info, err := m.Create(ctx, "Full")
	if err != nil {
		t.Fatal(err)
	}
	doc := NewBoard()
	for i := 0; i < MaxTiles; i++ {
		doc.Tiles = append(doc.Tiles, Tile{ID: core.NewID(), Kind: KindText, W: 50, H: 50})
	}
	if _, err := m.Save(ctx, info.ID, "Full", doc); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Append(ctx, Options{BoardID: info.ID}, []Tile{{ID: "x", Kind: KindText, W: 50, H: 50}}); err == nil {
		t.Fatal("expected the tile limit to stop it")
	}
}

func TestSaveRoundTripAndSummary(t *testing.T) {
	m, _ := newModule(t)
	ctx := context.Background()
	info, _ := m.Create(ctx, "  My   board ")
	if info.Name != "My board" {
		t.Fatalf("name %q", info.Name)
	}
	gone := filepath.Join(t.TempDir(), "gone.png")
	b := goodBoard()
	b.Tiles = append(b.Tiles, Tile{ID: "i", Kind: KindImage, W: 100, H: 100, Path: gone})
	got, err := m.Save(ctx, info.ID, "My board", b)
	if err != nil || got.Items != 4 || got.Missing != 1 {
		t.Fatalf("save: %+v, %v", got, err)
	}
	bad := goodBoard()
	bad.Tiles[0].W = 1
	if _, err := m.Save(ctx, info.ID, "x", bad); err == nil {
		t.Fatal("an invalid board must not be saved")
	}
	back, _ := m.Get(ctx, info.ID)
	if len(back.Tiles) != 4 || back.Arrows[0].ID != "r1" {
		t.Fatalf("round trip: %+v", back)
	}
	// A saved nil slice comes back non-nil.
	empty := NewBoard()
	empty.Tiles, empty.Arrows = nil, nil
	if _, err := m.Save(ctx, info.ID, "My board", empty); err != nil {
		t.Fatal(err)
	}
	back, _ = m.Get(ctx, info.ID)
	if back.Tiles == nil || back.Arrows == nil {
		t.Fatal("slices should never be nil")
	}
}

func TestSaveExportAndThumb(t *testing.T) {
	m, lib := newModule(t)
	ctx := context.Background()
	info, _ := m.Create(ctx, `Mood: "board"?`)
	var pngBuf bytes.Buffer
	_ = png.Encode(&pngBuf, solid(40, 30, color.NRGBA{1, 2, 3, 255}))
	b64 := base64.StdEncoding.EncodeToString(pngBuf.Bytes())

	out, err := m.SaveExport(ctx, info.ID, "data:image/png;base64,"+b64)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(out.Path) != filepath.Join(lib, OutputSubdir) || filepath.Base(out.Path) != "Mood_ _board__.png" {
		t.Fatalf("export went to %s", out.Path)
	}
	out2, err := m.SaveExport(ctx, info.ID, b64)
	if err != nil || out2.Path == out.Path {
		t.Fatalf("a second export must not overwrite: %v %s", err, out2.Path)
	}
	if _, err := m.SaveExport(ctx, info.ID, base64.StdEncoding.EncodeToString([]byte("not an image"))); err == nil {
		t.Fatal("garbage should be refused")
	}
	if _, err := m.SaveExport(ctx, "nope", b64); err == nil {
		t.Fatal("an unknown board should be refused")
	}

	var jpgBuf bytes.Buffer
	_ = jpeg.Encode(&jpgBuf, solid(40, 30, color.NRGBA{9, 9, 9, 255}), nil)
	if err := m.SaveThumb(ctx, info.ID, base64.StdEncoding.EncodeToString(jpgBuf.Bytes())); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(m.docs.ThumbPath(info.ID)); err != nil {
		t.Fatal("thumbnail missing")
	}
	if err := m.SaveThumb(ctx, info.ID, b64); err == nil {
		t.Fatal("a PNG isn't a JPEG thumbnail")
	}
}

func TestValidateJobAndStep(t *testing.T) {
	m, _ := newModule(t)
	ok := json.RawMessage(`{"boardId":"x","boardName":"","palette":false}`)
	if err := m.Validate([]string{"https://example.com", "/a/b.png"}, ok); err != nil {
		t.Fatal(err)
	}
	if err := m.Validate(nil, ok); err == nil {
		t.Fatal("no inputs")
	}
	if err := m.Validate([]string{"/a/b.zip"}, ok); err == nil {
		t.Fatal("zip can't go on a board")
	}
	if err := m.Validate([]string{"/a/b.png"}, json.RawMessage(`{}`)); err == nil {
		t.Fatal("a board is needed")
	}
	if err := m.Validate([]string{"/a/b.png"}, json.RawMessage(`{"nope":1}`)); err == nil {
		t.Fatal("unknown options are refused")
	}

	ctx := context.Background()
	info, _ := m.Create(ctx, "Ref")
	in, err := m.DescribeStep(json.RawMessage(`{"boardId":"` + info.ID + `","boardName":"","palette":true}`))
	if err != nil || in.Summary != "Add to Ref · with colours" {
		t.Fatalf("describe: %q, %v", in.Summary, err)
	}
	if _, err := m.DescribeStep(json.RawMessage(`{"boardId":"gone","boardName":"","palette":false}`)); err == nil {
		t.Fatal("a vanished board should be reported")
	}
	if _, err := m.DescribeStep(json.RawMessage(`{}`)); err == nil {
		t.Fatal("no board")
	}

	jobs, err := m.PrepareStep(ctx, core.StepRequest{
		Options: json.RawMessage(`{"boardId":"","boardName":"Mood {kind}","palette":false}`),
		Item:    core.StepItem{Files: []core.RunFile{{Path: "/a/b.png"}}, Vars: map[string]string{"kind": "dark"}},
	})
	if err != nil || len(jobs) != 1 || jobs[0].Options.(Options).BoardName != "Mood dark" {
		t.Fatalf("prepare: %+v, %v", jobs, err)
	}
	if jobs, _ := m.PrepareStep(ctx, core.StepRequest{Options: ok, Item: core.StepItem{}}); len(jobs) != 0 {
		t.Fatal("no files, no job")
	}

	res, err := m.StepOutputs(core.Job{Inputs: []string{"/a/b.png", "https://x.org/"}, ResultJSON: `{"boardId":"i","board":"Ref","added":2,"skipped":0}`})
	if err != nil || len(res.Files) != 2 || res.Files[0].Name != "b.png" || res.Files[1].Name != "https://x.org/" || res.Vars["board"] != "Ref" || res.Vars["added"] != "2" {
		t.Fatalf("outputs: %+v, %v", res, err)
	}
}

func TestRunAddsAndReports(t *testing.T) {
	m, _ := newModule(t)
	dir := t.TempDir()
	p := filepath.Join(dir, "a.png")
	writePNG(t, p, solid(64, 64, color.NRGBA{9, 99, 199, 255}))
	opts, _ := json.Marshal(Options{BoardName: "Run board", Palette: true})
	var result string
	job := core.NewJobContext(core.JobContext{ID: "j1", ModuleID: ModuleID, Inputs: []string{p, "https://example.org/a"}, Options: opts}, core.JobHooks{
		Result: func(r json.RawMessage) { result = string(r) },
	})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	var r AddResult
	if err := json.Unmarshal([]byte(result), &r); err != nil || r.Added != 3 || r.Board != "Run board" {
		t.Fatalf("result %q: %+v, %v", result, r, err)
	}
}
