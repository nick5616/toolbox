package grade

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"math"
	"os"
	"path/filepath"

	xdraw "golang.org/x/image/draw"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/media"
)

// SpotsModuleID is the hidden, quiet module that makes a picture's selections
// (object masks with SAM, the spot map) and saves them (Selective Color).
const SpotsModuleID = "grade-spots"

// SpotsOptions are a grade-spots job's options.
type SpotsOptions struct {
	Set SpotSet `json:"set"`
}

// SpotsModule implements core.Module for grade-spots.
type SpotsModule struct{ m *Module }

// Spots returns the module's grade-spots companion (register it in main.go).
func (m *Module) Spots() *SpotsModule { return &SpotsModule{m: m} }

// pictureExtensions are what selections work on (not videos, not GIFs).
func pictureExtensions() []string { return media.ImageExtensions() }

// Descriptor implements core.Module.
func (s *SpotsModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: SpotsModuleID, Name: "Selective Color selections", Icon: "pipette", Category: core.CategoryImage,
		Status:  core.StatusReady,
		Accepts: core.Accepts{Extensions: pictureExtensions()},
		Hidden:  true, Quiet: true, NotAStep: true, Interactive: true,
		MaxConcurrent: 1, Immediate: true,
	}
}

func decodeSpotsOptions(raw json.RawMessage) (SpotsOptions, error) {
	var o SpotsOptions
	if err := json.Unmarshal(raw, &o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	if o.Set.V != SpotsVersion {
		return o, core.ValidationError("These selections are from another version", nil)
	}
	return o, nil
}

// Validate implements core.Module.
func (s *SpotsModule) Validate(inputs []string, raw json.RawMessage) error {
	if err := core.ValidateFileInputs(inputs, pictureExtensions()); err != nil {
		return err
	}
	if len(inputs) != 1 {
		return core.ValidationError("Select in one picture at a time", nil)
	}
	_, err := decodeSpotsOptions(raw)
	return err
}

// Run implements core.Module: resolves and saves the set; the result is the saved set.
func (s *SpotsModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := decodeSpotsOptions(job.Options)
	if err != nil {
		return err
	}
	input := job.Inputs[0]
	dir, err := s.m.cacheDirFor(input)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the selections folder").WithCause(err)
	}
	set, err := s.m.resolveSpots(ctx, job, input, dir, NormalizeSpots(o.Set), dir)
	if err != nil {
		return err
	}
	if err := saveSpots(dir, set); err != nil {
		return err
	}
	tidySpots(dir, set)
	touchDir(dir)
	return job.SetResult(set)
}

// SpotsOf is a picture's saved selections (an empty set when it has none).
func (m *Module) SpotsOf(path string) (SpotSet, error) {
	if isVideo(path) {
		return EmptySpots(), nil
	}
	dir, err := m.cacheDirFor(path)
	if err != nil {
		return EmptySpots(), err
	}
	return loadSpots(dir), nil
}

// SelectModelMissing names the component to install for object selections ("" = installed).
func (m *Module) SelectModelMissing() string {
	if m.cfg.Edit != nil {
		if _, ok := m.cfg.Edit.SelectModel(); ok {
			return ""
		}
	}
	return "matte-select"
}

// uprightPicture is the picture as the preview shows it, full size, and a
// copy at the spot map's size.
type uprightPicture struct {
	full  image.Image
	small *image.NRGBA
}

func loadUpright(ctx context.Context, path string) (*uprightPicture, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "This picture doesn't exist any more").WithCause(err)
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "Couldn't read this picture").WithHint(filepath.Base(path)).WithCause(err)
	}
	if int64(cfg.Width)*int64(cfg.Height) > imaging.MaxPixels {
		return nil, core.Errorf(core.CodeValidation, "This picture is too large").WithHint(filepath.Base(path))
	}
	if _, err := f.Seek(0, 0); err != nil {
		return nil, fmt.Errorf("rewinding %s: %w", filepath.Base(path), err)
	}
	src, _, err := image.Decode(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "Couldn't read this picture").WithHint(filepath.Base(path)).WithCause(err)
	}
	full := imaging.Orient(src, imaging.Orientation(readable))
	b := full.Bounds()
	w, h := fitSize(b.Dx(), b.Dy(), SpotMapLong)
	if b.Dx() < w {
		w, h = max(2, b.Dx()), max(2, b.Dy())
	}
	small := image.NewNRGBA(image.Rect(0, 0, w, h))
	xdraw.ApproxBiLinear.Scale(small, small.Bounds(), full, b, xdraw.Src, nil)
	return &uprightPicture{full: full, small: small}, ctx.Err()
}

// resolveSpots makes what the set is missing (object masks into dir/spots,
// sampled colours, the map and overlays into outDir) and returns it complete.
// A set with nothing selected has no map.
func (m *Module) resolveSpots(ctx context.Context, job *core.JobContext, input, dir string, set SpotSet, outDir string) (SpotSet, error) {
	var pic *uprightPicture
	picture := func() (*uprightPicture, error) {
		if pic != nil {
			return pic, nil
		}
		job.Progress(core.IndeterminateProgress, "Reading the picture")
		p, err := loadUpright(ctx, input)
		if err != nil {
			return nil, err
		}
		pic = p
		return pic, nil
	}
	masks := map[string]*image.Gray{}
	maskDir := filepath.Join(dir, "spots")
	for i := range set.Spots {
		for j := range set.Spots[i].Pieces {
			p := &set.Spots[i].Pieces[j]
			if p.Kind != "object" {
				continue
			}
			path := filepath.Join(maskDir, pieceMaskName(*p))
			crop, ok := readCrop(path)
			if !ok || !regular(path) {
				pp, err := picture()
				if err != nil {
					return set, err
				}
				if err := os.MkdirAll(maskDir, 0o755); err != nil {
					return set, fmt.Errorf("make the selections folder: %w", err)
				}
				if crop, err = m.selectObject(ctx, job, pp.full, p.Points, path); err != nil {
					return set, err
				}
			}
			g, err := readGray(path)
			if err != nil {
				return set, core.Errorf(core.CodeToolFailed, "Couldn't read a selection").WithCause(err)
			}
			p.Mask, p.Crop = path, crop
			masks[path] = g
		}
	}
	set.Map, set.Overlays, set.W, set.H = "", []string{}, 0, 0
	if !set.anySelected() {
		for i := range set.Spots {
			set.Spots[i].Limit.Auto = ""
		}
		return set, nil
	}
	// Colour pieces need their colour before the map can be named.
	for i := range set.Spots {
		for j := range set.Spots[i].Pieces {
			p := &set.Spots[i].Pieces[j]
			if p.Kind == "color" && p.Hex == "" {
				pp, err := picture()
				if err != nil {
					return set, err
				}
				p.Hex = sampleHex(pp.small, p.X, p.Y)
			}
		}
	}
	// The same geometry gives the same map: keep the one already made (a
	// change of treatment only, or a job that repeats the last one).
	if prev := loadSpots(dir); outDir == dir && prev.Map == filepath.Join(outDir, "spots-"+geometryHash(set)+".png") {
		set.Map, set.W, set.H = prev.Map, prev.W, prev.H
		set.Overlays = make([]string, len(set.Spots))
		copy(set.Overlays, prev.Overlays)
		for i := range set.Spots {
			if k := spotIndex(prev, set.Spots[i].ID); k >= 0 {
				set.Spots[i].Limit.Auto = prev.Spots[k].Limit.Auto
			}
		}
		return set, nil
	}
	pp, err := picture()
	if err != nil {
		return set, err
	}
	job.Progress(core.IndeterminateProgress, "Drawing the selections")
	if err := composeSpots(&set, pp.small, masks, outDir); err != nil {
		return set, core.Errorf(core.CodeToolFailed, "Couldn't save the selections").WithCause(err)
	}
	return set, ctx.Err()
}

// The crop SAM sees: small things (a nail) need a close crop to come out
// sharp, big things grow the crop until they stop touching its edge.
const (
	samStartMin  = 512
	samInput     = 1024
	samMaxTries  = 4
	samEdgeShare = 0.02
)

// cropAround is a square of side `side` px around the points' centre, moved
// inside the picture (and cut to it when the picture is smaller).
func cropAround(pts []SpotPoint, w, h int, side float64) image.Rectangle {
	var cx, cy float64
	for _, p := range pts {
		cx, cy = cx+p.X*float64(w), cy+p.Y*float64(h)
	}
	cx, cy = cx/float64(len(pts)), cy/float64(len(pts))
	s := int(math.Round(side))
	sw, sh := min(s, w), min(s, h)
	x0 := min(max(0, int(math.Round(cx))-sw/2), w-sw)
	y0 := min(max(0, int(math.Round(cy))-sh/2), h-sh)
	return image.Rect(x0, y0, x0+sw, y0+sh)
}

// startSide is the first crop's side: max(512, long/8, 1.6 × the clicks' extent).
func startSide(pts []SpotPoint, w, h int) float64 {
	minX, minY, maxX, maxY := 1.0, 1.0, 0.0, 0.0
	for _, p := range pts {
		minX, minY, maxX, maxY = math.Min(minX, p.X), math.Min(minY, p.Y), math.Max(maxX, p.X), math.Max(maxY, p.Y)
	}
	extent := math.Max((maxX-minX)*float64(w), (maxY-minY)*float64(h))
	return math.Max(math.Max(samStartMin, float64(max(w, h))/8), 1.6*extent)
}

// edgeShare is the share of the mask's border pixels that are selected.
func edgeShare(g *image.Gray) float64 {
	w, h := g.Rect.Dx(), g.Rect.Dy()
	if w < 2 || h < 2 {
		return 0
	}
	on, n := 0, 0
	at := func(x, y int) {
		n++
		if g.Pix[y*g.Stride+x] > 127 {
			on++
		}
	}
	for x := 0; x < w; x++ {
		at(x, 0)
		at(x, h-1)
	}
	for y := 1; y < h-1; y++ {
		at(0, y)
		at(w-1, y)
	}
	return float64(on) / float64(n)
}

// segmentFn runs SAM on a crop PNG with points in its pixels and writes the
// mask PNG (a seam for tests).
var segmentFn = func(ctx context.Context, m *Module, job *core.JobContext, src, out string, points []map[string]any) error {
	eng, err := m.engine(job)
	if err != nil {
		return err
	}
	model, ok := "", false
	if m.cfg.Edit != nil {
		model, ok = m.cfg.Edit.SelectModel()
	}
	if !ok {
		return core.ErrDependencyMissing("The object selection model (SAM 2.1 tiny)", "Install the Color tool pack in Settings")
	}
	_, err = eng.Call(ctx, "paint.segment", map[string]any{"src": src, "out": out, "modelPath": model, "points": points}, engineSink{job, "Finding the object"}.onEvent)
	return err
}

// selectObject makes an object piece's mask at dst (a grey PNG of the crop)
// and returns the crop (0..1 of the picture).
func (m *Module) selectObject(ctx context.Context, job *core.JobContext, full image.Image, pts []SpotPoint, dst string) ([]float64, error) {
	b := full.Bounds()
	w, h := b.Dx(), b.Dy()
	side := startSide(pts, w, h)
	tmp := job.TempDir
	if tmp == "" {
		tmp = filepath.Dir(dst)
	}
	var crop image.Rectangle
	var mask *image.Gray
	for try := 0; try < samMaxTries; try++ {
		if try == samMaxTries-1 {
			side = float64(max(w, h))
		}
		crop = cropAround(pts, w, h, side)
		cw, ch := fitSize(crop.Dx(), crop.Dy(), samInput)
		if crop.Dx() <= samInput && crop.Dy() <= samInput {
			cw, ch = crop.Dx(), crop.Dy()
		}
		img := image.NewNRGBA(image.Rect(0, 0, cw, ch))
		xdraw.CatmullRom.Scale(img, img.Bounds(), full, crop.Add(b.Min), xdraw.Src, nil)
		src := filepath.Join(tmp, fmt.Sprintf("select-%d.png", try))
		out := filepath.Join(tmp, fmt.Sprintf("select-%d-mask.png", try))
		if err := writePNG(src, img); err != nil {
			return nil, err
		}
		points := make([]map[string]any, 0, len(pts))
		for _, p := range pts {
			x := (p.X*float64(w) - float64(crop.Min.X)) * float64(cw) / float64(crop.Dx())
			y := (p.Y*float64(h) - float64(crop.Min.Y)) * float64(ch) / float64(crop.Dy())
			points = append(points, map[string]any{"x": clamp(x, 0, float64(cw)), "y": clamp(y, 0, float64(ch)), "positive": p.Pos})
		}
		job.Progress(core.IndeterminateProgress, "Finding the object")
		if err := segmentFn(ctx, m, job, src, out, points); err != nil {
			return nil, err
		}
		g, err := readGray(out)
		if err != nil {
			return nil, core.Errorf(core.CodeToolFailed, "The object model gave no mask").WithCause(err)
		}
		mask = g
		whole := crop.Dx() >= w && crop.Dy() >= h
		if whole || edgeShare(g) <= samEdgeShare {
			break
		}
		side *= 2
	}
	if err := writePNG(dst, mask); err != nil {
		return nil, err
	}
	c := []float64{float64(crop.Min.X) / float64(w), float64(crop.Min.Y) / float64(h), float64(crop.Dx()) / float64(w), float64(crop.Dy()) / float64(h)}
	if err := writeCrop(dst, c); err != nil {
		return nil, fmt.Errorf("save the selection: %w", err)
	}
	return c, nil
}

// spotsFor is the set a grade job uses for a picture: o.Spots when given
// (SpotsMode "given", or "saved-or-given" without a saved one), the saved one
// by default, none with "none". The result is resolved (map made) into outDir
// when it isn't the saved set; nil when nothing is selected.
func (m *Module) spotsFor(ctx context.Context, job *core.JobContext, input string, o Options) (*SpotSet, error) {
	if isVideo(input) || o.SpotsMode == SpotsNone {
		return nil, nil
	}
	dir, err := m.cacheDirFor(input)
	if err != nil {
		return nil, err
	}
	var set SpotSet
	outDir := dir
	switch {
	case o.SpotsMode == SpotsGiven && o.Spots != nil:
		set, outDir = NormalizeSpots(*o.Spots), job.TempDir
	case o.SpotsMode == SpotsSavedOrGiven:
		set = loadSpots(dir)
		if !set.anySelected() && o.Spots != nil {
			set, outDir = NormalizeSpots(*o.Spots), job.TempDir
		}
	default:
		set = loadSpots(dir)
	}
	if !set.anySelected() {
		return nil, nil
	}
	if outDir == dir && set.Map != "" {
		return &set, nil
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return nil, fmt.Errorf("make the selections folder: %w", err)
	}
	res, err := m.resolveSpots(ctx, job, input, dir, set, outDir)
	if err != nil {
		return nil, err
	}
	if outDir == dir {
		if err := saveSpots(dir, res); err != nil {
			return nil, err
		}
	}
	return &res, nil
}
