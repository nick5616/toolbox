package grade

import (
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
)

// writePNGPicture writes a w×h picture: grey, with a red square at (rx, ry, rs)
// and another red square far from it.
func writeSpotsPicture(t *testing.T, path string, w, h int) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := color.NRGBA{120, 120, 120, 255}
			if (x >= 20 && x < 40 && y >= 20 && y < 40) || (x >= 140 && x < 160 && y >= 60 && y < 80) {
				c = color.NRGBA{200, 20, 40, 255}
			}
			img.SetNRGBA(x, y, c)
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
	return path
}

func readMap(t *testing.T, path string) *image.NRGBA {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	out := image.NewNRGBA(b)
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			out.Set(x, y, img.At(x, y))
		}
	}
	return out
}

func chanAt(img *image.NRGBA, x, y, ch int) uint8 { return img.Pix[y*img.Stride+x*4+ch] }

func colourSpot(id string, connected bool, x, y float64) Spot {
	return Spot{ID: id, Name: "Reds", On: true, Keep: "color", Limit: SpotLimit{Tol: 0.3},
		Pieces: []SpotPiece{{ID: "pc" + id[:4], Kind: "color", X: x, Y: y, Tol: 0.2, Connected: connected}}}
}

func TestNormalizeSpotsClampsAndDrops(t *testing.T) {
	in := SpotSet{V: 1, Map: "/etc/passwd", Overlays: []string{"/x"}, Spots: []Spot{
		{ID: "abc123", Name: strings.Repeat("n", 60), On: true, Keep: "weird", Pop: 3, Bright: -4, Hue: 999, Soft: 2, Limit: SpotLimit{Hex: "red", Tol: 5},
			Pieces: []SpotPiece{
				{ID: "p00001", Kind: "object", Mask: "/somewhere/else.png", Points: []SpotPoint{{X: 2, Y: -1, Pos: true}}},
				{ID: "p00002", Kind: "object", Points: []SpotPoint{{X: 0.5, Y: 0.5, Pos: false}}}, // no positive click
				{ID: "p00003", Kind: "color", X: 0.4, Y: 0.4, Hex: "#ABCDEF", Tol: 0.5},
				{ID: "p00003", Kind: "color"}, // duplicate id
				{ID: "bad", Kind: "color"},    // bad id
				{ID: "p00004", Kind: "brush"}, // unknown kind
			}},
		{ID: "abc123", Name: "dup"},
		{ID: "def456"}, {ID: "ghi789"}, {ID: "jkl012"}, // a fourth one is dropped
	}}
	out := NormalizeSpots(in)
	if out.Map != "" || len(out.Overlays) != 0 {
		t.Errorf("Go-owned paths kept: %q %v", out.Map, out.Overlays)
	}
	if len(out.Spots) != 3 {
		t.Fatalf("%d spots, want 3", len(out.Spots))
	}
	s := out.Spots[0]
	if len([]rune(s.Name)) != MaxSpotName || s.Keep != "" || s.Pop != 1 || s.Bright != -1 || s.Hue != 180 || s.Soft != 1 || s.Limit.Hex != "" || s.Limit.Tol != 1 {
		t.Errorf("not clamped: %+v", s)
	}
	if len(s.Pieces) != 2 || s.Pieces[0].Mask != "" || s.Pieces[0].Points[0].X != 1 || s.Pieces[0].Points[0].Y != 0 || s.Pieces[1].Hex != "#abcdef" {
		t.Errorf("pieces = %+v", s.Pieces)
	}
	if out.Spots[1].Name != "Selection" {
		t.Errorf("an empty name becomes %q", out.Spots[1].Name)
	}
}

func TestComposeColourPiecesConnectedOrEverywhere(t *testing.T) {
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 200, 100)
	up, err := loadUpright(context.Background(), pic)
	if err != nil {
		t.Fatal(err)
	}
	for _, connected := range []bool{true, false} {
		set := NormalizeSpots(SpotSet{V: 1, Spots: []Spot{colourSpot("abc123", connected, 0.15, 0.3)}})
		out := t.TempDir()
		if err := composeSpots(&set, up.small, nil, out); err != nil {
			t.Fatal(err)
		}
		m := readMap(t, set.Map)
		if m.Rect.Dx() != 200 || m.Rect.Dy() != 100 {
			t.Fatalf("map size %v", m.Rect)
		}
		if got := chanAt(m, 30, 30, 0); got < 250 {
			t.Errorf("connected=%v: the clicked square is %d", connected, got)
		}
		if got := chanAt(m, 100, 50, 0); got != 0 {
			t.Errorf("connected=%v: grey is selected (%d)", connected, got)
		}
		far := chanAt(m, 150, 70, 0)
		if connected && far != 0 {
			t.Errorf("connected: the far square is selected (%d)", far)
		}
		if !connected && far < 250 {
			t.Errorf("everywhere: the far square is %d", far)
		}
		if chanAt(m, 30, 30, 1) != 0 || chanAt(m, 30, 30, 2) != 0 || chanAt(m, 30, 30, 3) != 255 {
			t.Error("selection 0 must be the red channel only, opaque")
		}
		if set.Spots[0].Pieces[0].Hex != "#c81428" {
			t.Errorf("sampled %q", set.Spots[0].Pieces[0].Hex)
		}
		if len(set.Overlays) != 1 || set.Overlays[0] == "" {
			t.Errorf("overlays = %v", set.Overlays)
		}
	}
}

func TestComposeMinusLimitAndSoft(t *testing.T) {
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 200, 100)
	up, _ := loadUpright(context.Background(), pic)
	sp := colourSpot("abc123", false, 0.15, 0.3)
	sp.Pieces = append(sp.Pieces, SpotPiece{ID: "minus1", Kind: "color", Minus: true, X: 0.75, Y: 0.7, Tol: 0.2, Connected: true})
	set := NormalizeSpots(SpotSet{V: 1, Spots: []Spot{sp}})
	if err := composeSpots(&set, up.small, nil, t.TempDir()); err != nil {
		t.Fatal(err)
	}
	m := readMap(t, set.Map)
	if chanAt(m, 30, 30, 0) < 250 || chanAt(m, 150, 70, 0) != 0 {
		t.Errorf("minus: near %d far %d", chanAt(m, 30, 30, 0), chanAt(m, 150, 70, 0))
	}

	// "Only its own colour" with the colour found inside, and a soft edge.
	big := colourSpot("abc123", true, 0.15, 0.3)
	big.Pieces[0].Tol = 1 // takes the grey too
	big.Limit = SpotLimit{On: true, Tol: 0.2}
	big.Soft = 0.5
	set = NormalizeSpots(SpotSet{V: 1, Spots: []Spot{big}})
	if err := composeSpots(&set, up.small, nil, t.TempDir()); err != nil {
		t.Fatal(err)
	}
	m = readMap(t, set.Map)
	if set.Spots[0].Limit.Auto == "" {
		t.Error("the automatic colour isn't reported")
	}
	if chanAt(m, 30, 30, 0) < 200 {
		t.Errorf("the red square is %d", chanAt(m, 30, 30, 0))
	}
	if chanAt(m, 100, 90, 0) != 0 {
		t.Errorf("grey survives the limit: %d", chanAt(m, 100, 90, 0))
	}
	if v := chanAt(m, 41, 30, 0); v == 0 || v == 255 {
		t.Errorf("the soft edge isn't soft: %d", v)
	}
}

func TestCropGrowsUntilTheObjectFits(t *testing.T) {
	m := newModule(t, &fakeEdit{image: true}, &fakeEngine{})
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 4000, 2000)
	up, err := loadUpright(context.Background(), pic)
	if err != nil {
		t.Fatal(err)
	}
	var sides []int
	orig := segmentFn
	t.Cleanup(func() { segmentFn = orig })
	segmentFn = func(_ context.Context, _ *Module, _ *core.JobContext, src, out string, points []map[string]any) error {
		f, _ := os.Open(src)
		cfg, _, _ := image.DecodeConfig(f)
		f.Close()
		sides = append(sides, cfg.Width)
		g := image.NewGray(image.Rect(0, 0, cfg.Width, cfg.Height))
		full := len(sides) < 3 // the first two crops are "too small": the mask fills them
		for y := 0; y < cfg.Height; y++ {
			for x := 0; x < cfg.Width; x++ {
				if full || (x > cfg.Width/3 && x < 2*cfg.Width/3 && y > cfg.Height/3 && y < 2*cfg.Height/3) {
					g.Pix[y*g.Stride+x] = 255
				}
			}
		}
		if p := points[0]; p["positive"] != true {
			t.Errorf("point = %v", p)
		}
		return writePNG(out, g)
	}
	job, _ := newJob(t, []string{pic}, SpotsOptions{})
	dst := filepath.Join(t.TempDir(), "mask.png")
	crop, err := m.selectObject(context.Background(), job, up.full, []SpotPoint{{X: 0.5, Y: 0.5, Pos: true}}, dst)
	if err != nil {
		t.Fatal(err)
	}
	if len(sides) != 3 {
		t.Fatalf("SAM ran %d times (%v), want 3", len(sides), sides)
	}
	// 512 (= 4000/8 is 500) → 1024 → 2048 px of picture; SAM sees at most 1024.
	if crop[2] != 2048.0/4000 || crop[3] != 1 {
		t.Errorf("crop = %v", crop)
	}
	if sides[0] != 512 || sides[1] != 1024 || sides[2] != 1024 {
		t.Errorf("SAM inputs = %v", sides)
	}
	if c, ok := readCrop(dst); !ok || c[2] != crop[2] {
		t.Errorf("crop not saved: %v %v", c, ok)
	}
}

func TestSpotsJobSavesAndReusesTheMap(t *testing.T) {
	m := newModule(t, &fakeEdit{image: true}, &fakeEngine{})
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 200, 100)
	calls := 0
	orig := segmentFn
	t.Cleanup(func() { segmentFn = orig })
	segmentFn = func(_ context.Context, _ *Module, _ *core.JobContext, src, out string, _ []map[string]any) error {
		calls++
		f, _ := os.Open(src)
		cfg, _, _ := image.DecodeConfig(f)
		f.Close()
		g := image.NewGray(image.Rect(0, 0, cfg.Width, cfg.Height))
		for y := 15; y < 45 && y < cfg.Height; y++ {
			for x := 15; x < 45 && x < cfg.Width; x++ {
				g.Pix[y*g.Stride+x] = 255
			}
		}
		return writePNG(out, g)
	}
	set := SpotSet{V: 1, Spots: []Spot{{ID: "nails1", Name: "Nails", On: true, Keep: "color", Pop: 0.5,
		Pieces: []SpotPiece{{ID: "obj001", Kind: "object", Points: []SpotPoint{{X: 0.15, Y: 0.3, Pos: true}}}}}}}
	run := func(s SpotSet) SpotSet {
		job, rec := newJob(t, []string{pic}, SpotsOptions{Set: s})
		sm := m.Spots()
		if err := sm.Validate(job.Inputs, job.Options); err != nil {
			t.Fatal(err)
		}
		if err := sm.Run(context.Background(), job); err != nil {
			t.Fatal(err)
		}
		var res SpotSet
		if err := json.Unmarshal(rec.result, &res); err != nil {
			t.Fatal(err)
		}
		return res
	}
	res := run(set)
	if calls != 1 || res.Map == "" || res.Spots[0].Pieces[0].Mask == "" || len(res.Spots[0].Pieces[0].Crop) != 4 {
		t.Fatalf("calls %d, res %+v", calls, res)
	}
	m1 := readMap(t, res.Map)
	if chanAt(m1, 30, 30, 0) < 250 || chanAt(m1, 100, 50, 0) != 0 {
		t.Errorf("object mask placed wrong: %d %d", chanAt(m1, 30, 30, 0), chanAt(m1, 100, 50, 0))
	}
	// A treatment change keeps the mask and the map.
	set.Spots[0].Pop = 0.9
	res2 := run(set)
	if calls != 1 || res2.Map != res.Map {
		t.Errorf("calls %d, map %q → %q", calls, res.Map, res2.Map)
	}
	saved, err := m.SpotsOf(pic)
	if err != nil || saved.Map != res.Map || saved.Spots[0].Pop != 0.9 || saved.Spots[0].Pieces[0].Mask == "" {
		t.Errorf("saved = %+v, %v", saved, err)
	}
	// Removing the piece removes the map and tidies the files.
	set.Spots[0].Pieces = nil
	res3 := run(set)
	if res3.Map != "" {
		t.Errorf("map with nothing selected: %q", res3.Map)
	}
	if _, err := os.Stat(res.Map); !os.IsNotExist(err) {
		t.Error("the old map is still there")
	}
	if _, err := os.Stat(res.Spots[0].Pieces[0].Mask); !os.IsNotExist(err) {
		t.Error("the old mask is still there")
	}
}

func TestSpotsJobWithOnlyColoursMakesItsFolder(t *testing.T) {
	m := newModule(t, &fakeEdit{image: true}, &fakeEngine{})
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 200, 100)
	job, rec := newJob(t, []string{pic}, SpotsOptions{Set: SpotSet{V: 1, Spots: []Spot{colourSpot("abc123", true, 0.15, 0.3)}}})
	if err := m.Spots().Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	var res SpotSet
	if err := json.Unmarshal(rec.result, &res); err != nil || res.Map == "" {
		t.Fatalf("res %+v, %v", res, err)
	}
}

func TestPictureJobCarriesTheSelections(t *testing.T) {
	plans := stubStill(t, "jpg")
	m := newModule(t, &fakeEdit{image: true}, &fakeEngine{})
	pic := writeSpotsPicture(t, filepath.Join(t.TempDir(), "p.png"), 200, 100)
	r := Recipe{V: 1, Name: "Mono", Tier: TierFilm, WildCurve: "linear", Ops: []Op{}}

	// Saved selections are used by default…
	dir, _ := m.cacheDirFor(pic)
	_ = os.MkdirAll(dir, 0o755)
	if err := saveSpots(dir, NormalizeSpots(SpotSet{V: 1, Spots: []Spot{colourSpot("abc123", true, 0.15, 0.3)}})); err != nil {
		t.Fatal(err)
	}
	job, _ := newJob(t, []string{pic}, Options{Recipe: r, Wild: 0.5, Format: "png"})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	plan := (*plans)[0]
	mp := plan.Edit.Images["s:c1"]
	if mp == "" || !strings.HasPrefix(mp, dir) || plan.Grade.SpotsJSON == "" || !strings.Contains(plan.Grade.SpotsJSON, `"keep":"color"`) {
		t.Fatalf("images %v, spots %q", plan.Edit.Images, plan.Grade.SpotsJSON)
	}
	// …made once and saved (the map is reused next time).
	if again := loadSpots(dir); again.Map != mp {
		t.Errorf("saved map %q, used %q", again.Map, mp)
	}

	// "none" ignores them.
	job, _ = newJob(t, []string{pic}, Options{Recipe: r, Wild: 0.5, Format: "png", SpotsMode: SpotsNone})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if p := (*plans)[1]; p.Edit.Images["s:c1"] != "" || p.Grade.SpotsJSON != "" {
		t.Errorf("none: %v %q", p.Edit.Images, p.Grade.SpotsJSON)
	}

	// "given" uses the job's own set, made in the job's temp folder.
	given := NormalizeSpots(SpotSet{V: 1, Spots: []Spot{colourSpot("zzz999", false, 0.15, 0.3)}})
	job, _ = newJob(t, []string{pic}, Options{Recipe: r, Wild: 0.5, Format: "png", SpotsMode: SpotsGiven, Spots: &given})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if p := (*plans)[2]; !strings.HasPrefix(p.Edit.Images["s:c1"], job.TempDir) || !strings.Contains(p.Grade.SpotsJSON, "zzz999") {
		t.Errorf("given: %v %q", p.Edit.Images, p.Grade.SpotsJSON)
	}
	if err := checkOptions(Options{Recipe: r, Format: "png", SpotsMode: SpotsGiven}); err == nil {
		t.Error("given without a set must fail")
	}
}

func TestSelectiveStepMakesGradeJobsWithColours(t *testing.T) {
	m := newModule(t, &fakeEdit{image: true}, &fakeEngine{})
	s := m.Selective()
	if d := s.Descriptor(); d.Base != ModuleID || d.ID != SelectiveModuleID || d.OutputSubdir != "Graded" {
		t.Errorf("descriptor = %+v", d)
	}
	opts := DefaultSelectiveStep()
	opts.Colors = append(opts.Colors, KeepColor{Hex: "#1F6FEB", Tol: 0.2})
	raw, _ := json.Marshal(opts)
	info, err := s.DescribeStep(raw)
	if err != nil || !strings.Contains(info.Summary, "#c8102e, #1f6feb") {
		t.Fatalf("info %+v, %v", info, err)
	}
	jobs, err := s.PrepareStep(context.Background(), core.StepRequest{Options: raw, Item: core.StepItem{Files: []core.RunFile{{Path: "/p/a.jpg"}, {Path: "/p/clip.mp4"}}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 {
		t.Fatalf("%d jobs (videos are skipped)", len(jobs))
	}
	o := jobs[0].Options.(Options)
	if o.Recipe.Name != "Noir" || o.SpotsMode != SpotsSavedOrGiven || o.Spots == nil || len(o.Spots.Spots) != 2 || o.Spots.Spots[1].Pieces[0].Hex != "#1f6feb" || o.Spots.Spots[0].Pieces[0].Connected {
		t.Errorf("options = %+v", o)
	}
	if err := checkOptions(o); err != nil {
		t.Errorf("the job's options don't validate: %v", err)
	}
	bad := opts
	bad.Colors = nil
	raw, _ = json.Marshal(bad)
	if _, err := s.DescribeStep(raw); err == nil {
		t.Error("no colours must fail")
	}
}
