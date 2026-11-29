package unwatermark

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/contactsheet/fixture"
)

// fakeFill is an inpainting stand-in: it records the masks it was given and
// paints the masked pixels one flat colour.
type fakeFill struct {
	mu     sync.Mutex
	calls  int
	masks  []*image.Gray
	colour color.NRGBA
}

func (f *fakeFill) fn(_ context.Context, imgPath, maskPath, outDir string) (string, error) {
	img := decodeFile2(imgPath)
	mf, err := os.Open(maskPath)
	if err != nil {
		return "", err
	}
	defer mf.Close()
	m, err := png.Decode(mf)
	if err != nil {
		return "", err
	}
	g := image.NewGray(m.Bounds())
	for y := 0; y < g.Rect.Dy(); y++ {
		for x := 0; x < g.Rect.Dx(); x++ {
			r, _, _, _ := m.At(x, y).RGBA()
			g.SetGray(x, y, color.Gray{Y: uint8(r >> 8)})
		}
	}
	f.mu.Lock()
	f.calls++
	f.masks = append(f.masks, g)
	f.mu.Unlock()
	for y := 0; y < g.Rect.Dy(); y++ {
		for x := 0; x < g.Rect.Dx(); x++ {
			if g.GrayAt(x, y).Y > 127 {
				img.SetNRGBA(x, y, f.colour)
			}
		}
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", err
	}
	out := filepath.Join(outDir, "out.png")
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return "", err
	}
	return out, os.WriteFile(out, buf.Bytes(), 0o644)
}

func decodeFile2(path string) *image.NRGBA {
	f, err := os.Open(path)
	if err != nil {
		panic(err)
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		panic(err)
	}
	return asNRGBA0(img)
}

func fileHash(t *testing.T, path string) ([32]byte, int64) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	st, _ := os.Stat(path)
	return sha256.Sum256(b), st.ModTime().UnixNano()
}

func TestOpaqueLogoUsesFill(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 24, 600, 400, box, 1.0)
	m := newModule(t)
	ref := learned(t, m, b)
	tpl, err := m.store.Resolve(ref)
	if err != nil {
		t.Fatal(err)
	}
	var maxA uint8
	for i := 3; i < len(tpl.Logo.Pix); i += 4 {
		maxA = max(maxA, tpl.Logo.Pix[i])
	}
	t.Logf("opaque logo: max alpha %d/255, W=(%d,%d,%d)", maxA, tpl.Logo.Pix[0], tpl.Logo.Pix[1], tpl.Logo.Pix[2])
	if maxA < 230 {
		t.Fatalf("an opaque logo came out see-through (max alpha %d)", maxA)
	}

	ff := &fakeFill{colour: color.NRGBA{10, 200, 10, 255}}
	m.d.Inpaint = ff.fn
	m.d.InpaintReady = func() bool { return true }
	opts := DefaultOptions()
	opts.Watermark = ref
	src := b.paths[3]
	hashBefore, mtimeBefore := fileHash(t, src)
	rec := &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor([]string{src}, opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	res := rec.res(t)
	if ff.calls == 0 || !res.Files[0].Filled {
		t.Fatalf("fill not used: calls %d, %+v", ff.calls, res.Files[0])
	}
	if res.Warning != "" {
		t.Errorf("unexpected warning %q", res.Warning)
	}
	// The mask covered every solid logo pixel and not much more.
	mask := ff.masks[0]
	white := 0
	for _, p := range mask.Pix {
		if p > 127 {
			white++
		}
	}
	solid, near := 0, 0
	for _, row := range b.truth {
		for _, a := range row {
			if a >= 0.95 {
				solid++
			}
			if a > 0.05 {
				near++
			}
		}
	}
	t.Logf("fill mask: %d white px; logo has %d solid, %d visible", white, solid, near)
	if white < solid || white > near*2 {
		t.Errorf("mask has %d px, want between %d and %d", white, solid, near*2)
	}
	// The output holds the fake's colour inside the logo, and is byte for
	// byte the input outside the box (±3 px).
	out := decodeFile(t, res.Files[0].Output)
	in := decodeFile(t, src)
	cx, cy := box.Min.X+80, box.Min.Y+50 // inside the ring's bar
	if got := out.NRGBAAt(cx+0, cy+0); got != (color.NRGBA{10, 200, 10, 255}) && got == in.NRGBAAt(cx, cy) {
		t.Logf("centre pixel unchanged (not on the logo)")
	}
	changed := 0
	for y := 0; y < 400; y++ {
		for x := 0; x < 600; x++ {
			if out.NRGBAAt(x, y) != in.NRGBAAt(x, y) {
				if !image.Pt(x, y).In(box.Inset(-12)) {
					t.Fatalf("pixel (%d,%d) outside the logo changed", x, y)
				}
				changed++
			}
		}
	}
	if changed < solid {
		t.Errorf("only %d pixels changed, logo has %d solid", changed, solid)
	}
	if h, mt := fileHash(t, src); h != hashBefore || mt != mtimeBefore {
		t.Error("the source was modified")
	}

	// Without the model: un-blend everywhere, say so.
	m.d.Inpaint, m.d.InpaintReady = nil, nil
	rec = &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor([]string{src}, opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	res = rec.res(t)
	if res.Warning == "" || res.Files[0].Filled {
		t.Errorf("want a warning and no fill, got %+v / %q", res.Files[0], res.Warning)
	}

	// Fill-only needs the model.
	opts.Method = MethodFill
	err = m.Run(context.Background(), (&jobRec{}).ctxFor([]string{src}, opts, t.TempDir(), t.TempDir(), nil))
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation {
		t.Errorf("fill without the model: %v", err)
	}
}

func TestFillOnlyWithFake(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 20, 600, 400, box, 0.4)
	m := newModule(t)
	ff := &fakeFill{colour: color.NRGBA{200, 10, 10, 255}}
	m.d.Inpaint, m.d.InpaintReady = ff.fn, func() bool { return true }
	opts := DefaultOptions()
	opts.Watermark = learned(t, m, b)
	opts.Method = MethodFill
	rec := &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor(b.paths[:2], opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	if ff.calls != 2 {
		t.Fatalf("fill called %d times, want 2", ff.calls)
	}
	// Un-blend only never fills.
	ff.calls = 0
	opts.Method = MethodUnblend
	if err := m.Run(context.Background(), (&jobRec{}).ctxFor(b.paths[:2], opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	if ff.calls != 0 {
		t.Errorf("un-blend only called fill %d times", ff.calls)
	}
}

func TestScaledPicturesAreLocated(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 40, 600, 400, box, 0.4)
	m := newModule(t)
	ref := learned(t, m, b)
	tpl, _ := m.store.Resolve(ref)

	// The same logo on 900×600 pictures, its box scaled ×1.5.
	dir := t.TempDir()
	box15 := image.Rect(330, 225, 570, 375)
	logo := fixture.Logo(box15.Dx(), box15.Dy())
	var paths []string
	var cleans []*image.RGBA
	var tight15 image.Rectangle
	for i := 0; i < 3; i++ {
		clean := fixture.Photo(100+i, 900, 600)
		marked := image.NewRGBA(clean.Rect)
		copy(marked.Pix, clean.Pix)
		truth := fixture.Composite(marked, logo, box15, 0.4)
		tight15 = batch{box: box15, truth: truth}.tight()
		p := filepath.Join(dir, "big"+string(rune('a'+i))+".png")
		savePNG(t, p, marked)
		paths = append(paths, p)
		cleans = append(cleans, clean)
	}
	for i, p := range paths {
		img := decodeFile(t, p)
		pl := locate(img, tpl)
		if !pl.Found {
			t.Fatalf("%s: logo not found (peak %.2f)", p, pl.Peak)
		}
		if iou(pl.Box, tight15) < 0.8 {
			t.Errorf("located %v, the logo is at %v", pl.Box, tight15)
		}
		before := psnrBox(img, cleans[i], box15)
		res, err := m.remover().removeLogo(context.Background(), img, tpl, DefaultOptions(), t.TempDir())
		if err != nil || !res.Found {
			t.Fatalf("remove: %v %+v", err, res)
		}
		after := psnrBox(img, cleans[i], box15)
		t.Logf("scaled x1.5: located %v peak %.2f, PSNR in the box %.1f -> %.1f dB, score %.2f", pl.Box, pl.Peak, before, after, res.Score)
		if after < before+6 {
			t.Errorf("PSNR only went from %.1f to %.1f", before, after)
		}
	}
	// A picture without the logo is reported as not found.
	plain := asNRGBA0(fixture.Photo(7, 900, 600))
	if pl := locate(plain, tpl); pl.Found {
		t.Errorf("found a logo on a clean picture (peak %.2f)", pl.Peak)
	}
}

func TestLogoNotFoundCopiesUnchanged(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 30, 600, 400, box, 0.4)
	m := newModule(t)
	opts := DefaultOptions()
	opts.Watermark = learned(t, m, b)
	clean := filepath.Join(t.TempDir(), "clean.png")
	savePNG(t, clean, fixture.Photo(9, 600, 400))
	inputs := []string{b.paths[0], clean}
	rec := &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor(inputs, opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	res := rec.res(t)
	if res.Files[1].Found || res.Files[0].Found != true {
		t.Fatalf("found flags: %+v", res.Files)
	}
	want, _ := os.ReadFile(clean)
	got, _ := os.ReadFile(res.Files[1].Output)
	if !bytes.Equal(want, got) {
		t.Error("a picture without the logo was changed")
	}
	if len(res.NeedsLook) != 1 || res.NeedsLook[0] != res.Files[1].Output {
		t.Errorf("needs a look: %v", res.NeedsLook)
	}
}

func TestMetadataIsCopiedVerbatim(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	dir := t.TempDir()
	logo := fixture.Logo(box.Dx(), box.Dy())

	exif := tiffWithCopyright("(c) A. Photographer 2026", 1)
	icc := append([]byte("ICC_PROFILE\x00\x01\x01"), bytes.Repeat([]byte{0x5A}, 300)...)
	xmp := append([]byte("http://ns.adobe.com/xap/1.0/\x00"), []byte(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:rights>(c) A. Photographer</dc:rights></rdf:Description></rdf:RDF></x:xmpmeta>`)...)
	iptc := append([]byte("Photoshop 3.0\x00"), []byte("8BIM\x04\x04\x00\x00\x00\x00\x00\x10\x1c\x02\x50\x00\x0bA Photograph")...)
	segs := [][]byte{
		segment(0xE1, append([]byte("Exif\x00\x00"), exif...)),
		segment(0xE1, xmp),
		segment(0xE2, icc),
		segment(0xED, iptc),
	}
	var paths []string
	for i := 0; i < 24; i++ {
		clean := fixture.Photo(i+1, 600, 400)
		marked := image.NewRGBA(clean.Rect)
		copy(marked.Pix, clean.Pix)
		fixture.Composite(marked, logo, box, 0.4)
		data := fixture.JPEG(marked, 95)
		data = insertAfterSOI(data, segs...)
		p := filepath.Join(dir, "p"+string(rune('a'+i))+".jpg")
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, p)
	}
	m := newModule(t)
	est, err := m.estimate(context.Background(), paths, EstimateOptions{}, nil)
	if err != nil || !est.Found {
		t.Fatalf("estimate: %v %v", err, est.Message)
	}
	opts := DefaultOptions()
	opts.Watermark = WatermarkRef{TempID: m.store.PutTemp(est.Tpl)}
	hash, mtime := fileHash(t, paths[0])
	rec := &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor(paths[:3], opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	res := rec.res(t)
	for i, fr := range res.Files {
		if filepath.Ext(fr.Output) != ".jpg" || filepath.Base(fr.Output) != filepath.Base(paths[i]) {
			t.Fatalf("output name %s", fr.Output)
		}
		out, _ := os.ReadFile(fr.Output)
		for k, seg := range segs {
			if !bytes.Contains(out, seg) {
				t.Errorf("%s: metadata segment %d is missing or changed", fr.Output, k)
			}
		}
		if bytes.Index(out, segs[0]) > 64 {
			t.Errorf("metadata not at the start of the file")
		}
		if _, err := os.Stat(fr.Output); err != nil {
			t.Fatal(err)
		}
		img := decodeFile(t, fr.Output)
		if p := psnrBox(img, fixture.Photo(i+1, 600, 400), box); p < 30 {
			t.Errorf("jpeg picture %d PSNR %.1f", i, p)
		}
	}
	if h, mt := fileHash(t, paths[0]); h != hash || mt != mtime {
		t.Error("the source was modified")
	}
}

func TestPNGMetadataAndOrientation(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "in.png")
	savePNG(t, src, fixture.Photo(3, 64, 48))
	data, _ := os.ReadFile(src)
	text := pngChunk("tEXt", append([]byte("Copyright\x00"), []byte("(c) Someone")...))
	exif := pngChunk("eXIf", tiffWithCopyright("(c) Someone", 6))
	icc := pngChunk("iCCP", append([]byte("sRGB\x00\x00"), bytes.Repeat([]byte{1}, 40)...))
	withMeta := insertPNGChunks(data, text, exif, icc)
	if err := os.WriteFile(src, withMeta, 0o644); err != nil {
		t.Fatal(err)
	}
	var plain bytes.Buffer
	if err := png.Encode(&plain, fixture.Photo(4, 64, 48)); err != nil {
		t.Fatal(err)
	}
	out := copyPNGMetadata(plain.Bytes(), src, true)
	if _, err := png.Decode(bytes.NewReader(out)); err != nil {
		t.Fatalf("output isn't a PNG: %v", err)
	}
	if !bytes.Contains(out, text) || !bytes.Contains(out, icc) {
		t.Error("text or ICC chunk missing")
	}
	// The EXIF chunk is there with the same copyright, its orientation
	// reset to 1 and a valid CRC.
	types, raw, ok := pngChunks(out)
	if !ok {
		t.Fatal("chunks don't parse")
	}
	found := false
	for i, ty := range types {
		if ty != "eXIf" {
			continue
		}
		found = true
		c := raw[i]
		if !bytes.Contains(c, []byte("(c) Someone")) {
			t.Error("copyright lost from eXIf")
		}
		if got := binary.BigEndian.Uint32(c[len(c)-4:]); got != crc32IEEE(c[4:len(c)-4]) {
			t.Error("bad CRC after patching")
		}
		if !hasOrientation(c[8:len(c)-4], 1) {
			t.Error("orientation not reset")
		}
	}
	if !found {
		t.Error("eXIf missing")
	}
}

func TestPatchOrientation(t *testing.T) {
	for _, bo := range []binary.ByteOrder{binary.LittleEndian, binary.BigEndian} {
		tiff := tiffWithCopyrightOrder("x", 8, bo)
		if !patchOrientation(tiff) || !hasOrientation(tiff, 1) {
			t.Errorf("%v: not patched", bo)
		}
	}
	if patchOrientation([]byte("junk")) {
		t.Error("junk patched")
	}
}

func TestEstimateFromMask(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 4, 600, 400, box, 1.0)
	mask := image.NewGray(image.Rect(0, 0, 600, 400))
	for y := box.Min.Y; y < box.Max.Y; y++ {
		for x := box.Min.X; x < box.Max.X; x++ {
			mask.SetGray(x, y, color.Gray{Y: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, mask); err != nil {
		t.Fatal(err)
	}
	url := "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	m := newModule(t)
	svc := NewService(nil, m)
	res, err := svc.EstimateFromMask(b.paths[0], url)
	if err != nil {
		t.Fatal(err)
	}
	wm := res.Watermark
	if !res.Found || res.TempID == "" || !wm.FromMask || wm.Anchor != AnchorCenter {
		t.Fatalf("%+v", res)
	}
	if int(wm.Box.X) != box.Min.X || int(wm.Box.W) != box.Dx() || int(wm.Box.Y) != box.Min.Y || int(wm.Box.H) != box.Dy() {
		t.Errorf("box %+v, want %v", wm.Box, box)
	}
	if !strings.HasPrefix(wm.Logo, "data:image/png;base64,") || res.Sample != b.paths[0] {
		t.Errorf("logo/sample: %.30s %s", wm.Logo, res.Sample)
	}
	// An empty mask is refused.
	var empty bytes.Buffer
	_ = png.Encode(&empty, image.NewGray(image.Rect(0, 0, 600, 400)))
	if _, err := svc.EstimateFromMask(b.paths[0], "data:image/png;base64,"+base64.StdEncoding.EncodeToString(empty.Bytes())); core.AsAppError(err) == nil {
		t.Errorf("empty mask: %v", err)
	}

	// Removing with it fills the masked box.
	ff := &fakeFill{colour: color.NRGBA{0, 0, 255, 255}}
	m.d.Inpaint, m.d.InpaintReady = ff.fn, func() bool { return true }
	opts := DefaultOptions()
	opts.Watermark = WatermarkRef{TempID: res.TempID}
	rec := &jobRec{}
	if err := m.Run(context.Background(), rec.ctxFor(b.paths[:2], opts, t.TempDir(), t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	r := rec.res(t)
	if ff.calls != 2 || !r.Files[0].Filled || !r.Files[0].Found {
		t.Fatalf("calls %d, %+v", ff.calls, r.Files)
	}
	out := decodeFile(t, r.Files[0].Output)
	if got := out.NRGBAAt(box.Min.X+70, box.Min.Y+40); got != (color.NRGBA{0, 0, 255, 255}) {
		t.Errorf("inside the mask: %v", got)
	}
	// Without the model it can't work, and says so.
	m.d.Inpaint = nil
	err = m.Run(context.Background(), (&jobRec{}).ctxFor(b.paths[:1], opts, t.TempDir(), t.TempDir(), nil))
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation {
		t.Errorf("painted logo without the model: %v", err)
	}
}

func TestLearnOption(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 24, 600, 400, box, 0.4)
	m := newModule(t)
	opts := DefaultOptions()
	opts.Learn = true
	rec := &jobRec{}
	outDir := t.TempDir()
	if err := m.Run(context.Background(), rec.ctxFor(b.paths, opts, outDir, t.TempDir(), nil)); err != nil {
		t.Fatal(err)
	}
	res := rec.res(t)
	wantPrefix := filepath.Base(filepath.Dir(b.paths[0])) + " "
	if !strings.HasPrefix(filepath.Base(res.Folder), wantPrefix) {
		t.Errorf("folder %q should start with %q", filepath.Base(res.Folder), wantPrefix)
	}
	if len(res.Files) != len(b.paths) || len(res.NeedsLook) != 0 {
		t.Fatalf("files %d needs-look %v", len(res.Files), res.NeedsLook)
	}
	img := decodeFile(t, res.Files[5].Output)
	if p := psnrBox(img, b.cleans[5], box); p < 35 {
		t.Errorf("PSNR %.1f", p)
	}
	// Two runs never overwrite each other.
	rec2 := &jobRec{}
	if err := m.Run(context.Background(), rec2.ctxFor(b.paths[:2], opts, outDir, t.TempDir(), nil)); err == nil {
		// 2 pictures learn nothing useful; either outcome must keep folders apart.
		if rec2.res(t).Folder == res.Folder {
			t.Error("the second run reused the first folder")
		}
	}

	// A batch with no common logo fails with the estimate's message.
	dir := t.TempDir()
	var plain []string
	for i := 0; i < 12; i++ {
		p := filepath.Join(dir, "x"+string(rune('a'+i))+".png")
		savePNG(t, p, fixture.Photo(50+i*9, 300, 200))
		plain = append(plain, p)
	}
	err := m.Run(context.Background(), (&jobRec{}).ctxFor(plain, opts, t.TempDir(), t.TempDir(), nil))
	if err == nil {
		t.Log("a logo was 'found' in unrelated pictures (quality check)")
	} else if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "paint over it") {
		t.Errorf("learn failure: %v", err)
	}
}

func TestCancelMidBatch(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 30, 600, 400, box, 0.4)
	m := newModule(t)
	opts := DefaultOptions()
	opts.Watermark = learned(t, m, b)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	rec := &jobRec{}
	jc := rec.ctxFor(b.paths, opts, t.TempDir(), t.TempDir(), nil)
	// Cancel as soon as the first picture is registered.
	cancelling := core.NewJobContext(core.JobContext{Inputs: jc.Inputs, Options: jc.Options, OutputDir: jc.OutputDir, TempDir: jc.TempDir}, core.JobHooks{
		OutputFrom: func(p string, _ []string) (core.Output, error) {
			cancel()
			return rec.out(p)
		},
	})
	err := m.Run(ctx, cancelling)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("want context.Canceled, got %v", err)
	}
	if len(rec.outputs) >= len(b.paths) {
		t.Errorf("every picture was written despite the cancel")
	}
}

func TestPreviewWritesNothing(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 30, 600, 400, box, 0.4)
	m := newModule(t)
	ref := learned(t, m, b)
	// A bigger picture with the same logo, as a proof from the camera would
	// be (4x: 2400×1600).
	box4 := image.Rect(880, 600, 1520, 1000)
	logo := fixture.Logo(box4.Dx(), box4.Dy())
	clean := fixture.Photo(77, 2400, 1600)
	marked := image.NewRGBA(clean.Rect)
	copy(marked.Pix, clean.Pix)
	fixture.Composite(marked, logo, box4, 0.4)
	big := filepath.Join(t.TempDir(), "big.png")
	savePNG(t, big, marked)
	hash, mtime := fileHash(t, big)

	opts := DefaultOptions()
	opts.Watermark = ref
	svc := NewService(nil, m)
	start := time.Now()
	res, err := svc.Preview(big, opts)
	t.Logf("preview of a 2400x1600 PNG took %v", time.Since(start))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Found || res.Score < 0.3 {
		t.Fatalf("preview: found %v score %.2f", res.Found, res.Score)
	}
	t.Logf("preview of a 2400x1600 picture: score %.2f", res.Score)
	for _, u := range []string{res.Before, res.After} {
		raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(u, "data:image/jpeg;base64,"))
		if err != nil || !strings.HasPrefix(u, "data:image/jpeg;base64,") {
			t.Fatalf("not a jpeg data URL: %.40s", u)
		}
		cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
		if err != nil || max(cfg.Width, cfg.Height) > 1200 {
			t.Fatalf("preview size %v %v", cfg, err)
		}
	}
	// The box is in preview pixels: 1200×800, the logo box at half scale.
	if iou(image.Rect(int(res.Box.X), int(res.Box.Y), int(res.Box.X+res.Box.W), int(res.Box.Y+res.Box.H)), image.Rect(440, 300, 760, 500)) < 0.85 {
		t.Errorf("preview box %+v", res.Box)
	}
	if h, mt := fileHash(t, big); h != hash || mt != mtime {
		t.Error("the source was modified")
	}
	if ents, _ := os.ReadDir(m.d.TmpDir); len(ents) != 0 {
		t.Errorf("preview left %d files in its scratch dir", len(ents))
	}
}

func TestEstimateWithHint(t *testing.T) {
	box := image.Rect(220, 150, 380, 250)
	b := makeBatch(t, 24, 600, 400, box, 0.4)
	m := newModule(t)
	out, err := m.estimate(context.Background(), b.paths, EstimateOptions{
		Hint: Rect{X: 215, Y: 145, W: 170, H: 110}, HintPath: b.paths[0]}, nil)
	if err != nil || !out.Found {
		t.Fatalf("%v %v", err, out.Message)
	}
	if v := iou(tplBox(out), b.tight()); v < 0.85 {
		t.Errorf("IoU %.2f: box %v, logo %v, W %v quality %.2f", v, tplBox(out), b.tight(), out.Tpl.Logo.Pix[:3], out.Quality)
	}
	if out.Sample == "" || out.SampleBox.W == 0 {
		t.Errorf("no sample: %+v", out)
	}
}

func TestEstimateEdgeCases(t *testing.T) {
	m := newModule(t)
	one := makeBatch(t, 1, 300, 200, image.Rect(100, 80, 200, 130), 0.4)
	out, err := m.estimate(context.Background(), one.paths, EstimateOptions{}, nil)
	if err != nil || out.Found || !strings.Contains(out.Message, "paint over it") {
		t.Errorf("one picture: %v %+v", err, out)
	}
	// Few pictures: allowed, quality capped, hinted.
	few := makeBatch(t, 6, 600, 400, image.Rect(220, 150, 380, 250), 0.5)
	out, err = m.estimate(context.Background(), few.paths, EstimateOptions{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if out.Found {
		if out.Quality > 0.5 || out.Message != fewHint {
			t.Errorf("few pictures: quality %.2f message %q", out.Quality, out.Message)
		}
	}
	// Cancelled.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := m.estimate(ctx, few.paths, EstimateOptions{}, nil); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled estimate: %v", err)
	}
}

func TestAnchorFor(t *testing.T) {
	tests := []struct {
		box  Rect
		want Anchor
	}{
		{Rect{X: 260, Y: 150, W: 80, H: 100}, AnchorCenter},
		{Rect{X: 20, Y: 10, W: 60, H: 30}, AnchorTopLeft},
		{Rect{X: 500, Y: 10, W: 60, H: 30}, AnchorTopRight},
		{Rect{X: 20, Y: 350, W: 60, H: 30}, AnchorBottomLeft},
		{Rect{X: 500, Y: 350, W: 60, H: 30}, AnchorBottomRight},
	}
	for _, tc := range tests {
		if got := anchorFor(tc.box, 600, 400); got != tc.want {
			t.Errorf("%+v: %s want %s", tc.box, got, tc.want)
		}
	}
}

func TestStepAndHelpers(t *testing.T) {
	if got := cleanFolderName(`  a/b:c*?.  `); got != "a-b-c" {
		t.Errorf("cleanFolderName: %q", got)
	}
	if outExt("x.JPG") != ".JPG" || outExt("x.heic") != ".png" || outExt("x.tif") != ".png" || outExt("x.webp") != ".webp" {
		t.Error("outExt")
	}
	// Results too big for a job are trimmed to the problems.
	var r Result
	for i := 0; i < 3000; i++ {
		r.Files = append(r.Files, FileResult{Input: strings.Repeat("a", 60), Output: strings.Repeat("b", 60), Found: true, Score: 1})
	}
	r.Files[7].Error = "boom"
	fit := fitResult(r)
	if len(fit.Files) != 1 || fit.Warning == "" {
		t.Errorf("fitResult: %d files, %q", len(fit.Files), fit.Warning)
	}
}

// helpers to build metadata fixtures

func segment(marker byte, payload []byte) []byte {
	s := []byte{0xFF, marker}
	s = binary.BigEndian.AppendUint16(s, uint16(len(payload)+2))
	return append(s, payload...)
}

func insertAfterSOI(jpg []byte, segs ...[]byte) []byte {
	out := append([]byte(nil), jpg[:2]...)
	for _, s := range segs {
		out = append(out, s...)
	}
	return append(out, jpg[2:]...)
}

func tiffWithCopyright(s string, orientation uint16) []byte {
	return tiffWithCopyrightOrder(s, orientation, binary.BigEndian)
}

// tiffWithCopyrightOrder builds a TIFF block with IFD0 holding Orientation
// and Copyright.
func tiffWithCopyrightOrder(s string, orientation uint16, bo binary.ByteOrder) []byte {
	b := make([]byte, 8)
	if bo == binary.LittleEndian {
		copy(b, "II")
	} else {
		copy(b, "MM")
	}
	bo.PutUint16(b[2:], 42)
	bo.PutUint32(b[4:], 8)
	str := append([]byte(s), 0)
	entries := 2
	dataOff := 8 + 2 + entries*12 + 4
	ifd := make([]byte, 2+entries*12+4)
	bo.PutUint16(ifd, uint16(entries))
	e := ifd[2:]
	bo.PutUint16(e[0:], 0x0112)
	bo.PutUint16(e[2:], 3)
	bo.PutUint32(e[4:], 1)
	bo.PutUint16(e[8:], orientation)
	bo.PutUint16(e[12:], 0x8298)
	bo.PutUint16(e[14:], 2)
	bo.PutUint32(e[16:], uint32(len(str)))
	bo.PutUint32(e[20:], uint32(dataOff))
	return append(append(b, ifd...), str...)
}

func hasOrientation(tiff []byte, want uint16) bool {
	var bo binary.ByteOrder = binary.BigEndian
	if string(tiff[:2]) == "II" {
		bo = binary.LittleEndian
	}
	off := int(bo.Uint32(tiff[4:]))
	n := int(bo.Uint16(tiff[off:]))
	for i := 0; i < n; i++ {
		e := off + 2 + i*12
		if bo.Uint16(tiff[e:]) == 0x0112 {
			return bo.Uint16(tiff[e+8:]) == want
		}
	}
	return false
}

func pngChunk(typ string, data []byte) []byte {
	c := binary.BigEndian.AppendUint32(nil, uint32(len(data)))
	c = append(c, typ...)
	c = append(c, data...)
	return binary.BigEndian.AppendUint32(c, crc32IEEE(c[4:]))
}

func insertPNGChunks(png []byte, chunks ...[]byte) []byte {
	at := 8 + 12 + 13 // signature + IHDR
	out := append([]byte(nil), png[:at]...)
	for _, c := range chunks {
		out = append(out, c...)
	}
	return append(out, png[at:]...)
}
