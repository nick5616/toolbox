package grade

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"sort"

	xdraw "golang.org/x/image/draw"
)

// Composing the spot map (docs/specs/selective-color.md): every selection is
// a float mask at the map's size, built from its pieces in order (object
// masks placed by their crop, colour pieces by distance in OKLab, minus pieces
// subtract), then "only its own colour" and the edge softness. Pure Go and
// deterministic: the same picture and set give the same bytes.

// oklabImage is a picture in OKLab (L, a, b per pixel).
type oklabImage struct {
	w, h    int
	l, a, b []float32
}

var srgbLUT = func() [256]float64 {
	var t [256]float64
	for i := range t {
		c := float64(i) / 255
		if c <= 0.04045 {
			t[i] = c / 12.92
		} else {
			t[i] = math.Pow((c+0.055)/1.055, 2.4)
		}
	}
	return t
}()

func oklabOf(r, g, b uint8) (float32, float32, float32) {
	lr, lg, lb := srgbLUT[r], srgbLUT[g], srgbLUT[b]
	l := math.Cbrt(0.4122214708*lr + 0.5363325363*lg + 0.0514459929*lb)
	m := math.Cbrt(0.2119034982*lr + 0.6806995451*lg + 0.1073969566*lb)
	s := math.Cbrt(0.0883024619*lr + 0.2817188376*lg + 0.6299787005*lb)
	return float32(0.2104542553*l + 0.7936177850*m - 0.0040720468*s),
		float32(1.9779984951*l - 2.4285922050*m + 0.4505937099*s),
		float32(0.0259040371*l + 0.7827717662*m - 0.8086757660*s)
}

func toOklab(img *image.NRGBA) *oklabImage {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	o := &oklabImage{w: w, h: h, l: make([]float32, w*h), a: make([]float32, w*h), b: make([]float32, w*h)}
	for y := 0; y < h; y++ {
		row := img.Pix[y*img.Stride:]
		for x := 0; x < w; x++ {
			i := y*w + x
			o.l[i], o.a[i], o.b[i] = oklabOf(row[x*4], row[x*4+1], row[x*4+2])
		}
	}
	return o
}

func hexRGB(h string) (uint8, uint8, uint8, bool) {
	if !hexRe.MatchString(h) {
		return 0, 0, 0, false
	}
	var r, g, b uint8
	if _, err := fmt.Sscanf(h[1:], "%02x%02x%02x", &r, &g, &b); err != nil {
		return 0, 0, 0, false
	}
	return r, g, b, true
}

// sampleHex is the mean colour of a 5×5 patch around (x, y) (0..1).
func sampleHex(img *image.NRGBA, x, y float64) string {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	cx, cy := int(x*float64(w)), int(y*float64(h))
	var r, g, b, n int
	for dy := -2; dy <= 2; dy++ {
		for dx := -2; dx <= 2; dx++ {
			px, py := cx+dx, cy+dy
			if px < 0 || py < 0 || px >= w || py >= h {
				continue
			}
			o := py*img.Stride + px*4
			r, g, b, n = r+int(img.Pix[o]), g+int(img.Pix[o+1]), b+int(img.Pix[o+2]), n+1
		}
	}
	if n == 0 {
		return "#000000"
	}
	return fmt.Sprintf("#%02x%02x%02x", (r+n/2)/n, (g+n/2)/n, (b+n/2)/n)
}

// colourThreshold is the OKLab distance a tolerance (0..1) accepts.
func colourThreshold(tol float64) float64 { return 0.02 + 0.2*tol }

// near is how much each pixel is like the colour hex (1 near, 0 far).
func (o *oklabImage) near(hexc string, tol float64) []float32 {
	out := make([]float32, o.w*o.h)
	r, g, b, ok := hexRGB(hexc)
	if !ok {
		return out
	}
	L, A, B := oklabOf(r, g, b)
	t := colourThreshold(tol)
	for i := range out {
		dl, da, db := float64(o.l[i]-L)*0.5, float64(o.a[i]-A), float64(o.b[i]-B)
		d := math.Sqrt(dl*dl + da*da + db*db)
		out[i] = float32(1 - smoothstep(t*0.6, t, d))
	}
	return out
}

// connectedFrom keeps the part of m (> 0.3) reachable from (x, y) (0..1).
func connectedFrom(m []float32, w, h int, x, y float64) {
	sx, sy := min(w-1, max(0, int(x*float64(w)))), min(h-1, max(0, int(y*float64(h))))
	seen := make([]bool, w*h)
	if m[sy*w+sx] > 0.3 {
		stack := []int{sy*w + sx}
		seen[sy*w+sx] = true
		for len(stack) > 0 {
			i := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			px, py := i%w, i/w
			for _, d := range [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}} {
				nx, ny := px+d[0], py+d[1]
				if nx < 0 || ny < 0 || nx >= w || ny >= h {
					continue
				}
				j := ny*w + nx
				if !seen[j] && m[j] > 0.3 {
					seen[j] = true
					stack = append(stack, j)
				}
			}
		}
	}
	// Keep the soft edge one pixel around the component.
	for i := range m {
		if seen[i] {
			continue
		}
		px, py := i%w, i/w
		edge := false
		for _, d := range [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}} {
			nx, ny := px+d[0], py+d[1]
			if nx >= 0 && ny >= 0 && nx < w && ny < h && seen[ny*w+nx] {
				edge = true
				break
			}
		}
		if !edge {
			m[i] = 0
		}
	}
}

// placeMask draws a grey mask image into the map's rect crop (0..1), sampled bilinearly.
func placeMask(mask *image.Gray, crop []float64, w, h int) []float32 {
	out := make([]float32, w*h)
	if len(crop) != 4 || mask == nil {
		return out
	}
	mw, mh := mask.Rect.Dx(), mask.Rect.Dy()
	rx, ry, rw, rh := crop[0]*float64(w), crop[1]*float64(h), crop[2]*float64(w), crop[3]*float64(h)
	if rw <= 0 || rh <= 0 || mw == 0 || mh == 0 {
		return out
	}
	at := func(x, y int) float64 {
		x, y = min(mw-1, max(0, x)), min(mh-1, max(0, y))
		return float64(mask.Pix[y*mask.Stride+x]) / 255
	}
	x0, y0 := max(0, int(math.Floor(rx))), max(0, int(math.Floor(ry)))
	x1, y1 := min(w, int(math.Ceil(rx+rw))), min(h, int(math.Ceil(ry+rh)))
	for y := y0; y < y1; y++ {
		v := ((float64(y)+0.5-ry)/rh)*float64(mh) - 0.5
		iy := int(math.Floor(v))
		fy := v - float64(iy)
		for x := x0; x < x1; x++ {
			u := ((float64(x)+0.5-rx)/rw)*float64(mw) - 0.5
			ix := int(math.Floor(u))
			fx := u - float64(ix)
			a := at(ix, iy)*(1-fx) + at(ix+1, iy)*fx
			b := at(ix, iy+1)*(1-fx) + at(ix+1, iy+1)*fx
			out[y*w+x] = float32(a*(1-fy) + b*fy)
		}
	}
	return out
}

// boxBlur blurs m in place: three box passes of radius r each way (≈ a Gaussian).
func boxBlur(m []float32, w, h, r int) {
	if r <= 0 {
		return
	}
	tmp := make([]float32, len(m))
	pass := func(src, dst []float32, n, stride, lines, lineStride int) {
		for l := 0; l < lines; l++ {
			base := l * lineStride
			var sum float32
			for k := -r; k <= r; k++ {
				sum += src[base+min(n-1, max(0, k))*stride]
			}
			inv := 1 / float32(2*r+1)
			for i := 0; i < n; i++ {
				dst[base+i*stride] = sum * inv
				add := src[base+min(n-1, i+r+1)*stride]
				sub := src[base+max(0, i-r)*stride]
				sum += add - sub
			}
		}
	}
	for k := 0; k < 3; k++ {
		pass(m, tmp, w, 1, h, w)
		pass(tmp, m, h, w, w, 1)
	}
}

// medianHex is the median colour of the pixels where m > 0.5 ("" when none).
func medianHex(img *image.NRGBA, m []float32) string {
	w := img.Rect.Dx()
	var rs, gs, bs []int
	step := 1
	if n := len(m); n > 400_000 {
		step = n / 400_000
	}
	for i := 0; i < len(m); i += step {
		if m[i] <= 0.5 {
			continue
		}
		o := (i/w)*img.Stride + (i%w)*4
		rs, gs, bs = append(rs, int(img.Pix[o])), append(gs, int(img.Pix[o+1])), append(bs, int(img.Pix[o+2]))
	}
	if len(rs) == 0 {
		return ""
	}
	med := func(v []int) int { sort.Ints(v); return v[len(v)/2] }
	return fmt.Sprintf("#%02x%02x%02x", med(rs), med(gs), med(bs))
}

// spotMask builds one selection's mask at the map's size. It fills in the
// colour pieces' sampled hex and the limit's automatic colour.
func spotMask(sp *Spot, img *image.NRGBA, lab func() *oklabImage, masks map[string]*image.Gray) []float32 {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	m := make([]float32, w*h)
	for i := range sp.Pieces {
		p := &sp.Pieces[i]
		var pm []float32
		switch p.Kind {
		case "object":
			pm = placeMask(masks[p.Mask], p.Crop, w, h)
		case "color":
			if p.Hex == "" {
				p.Hex = sampleHex(img, p.X, p.Y)
			}
			pm = lab().near(p.Hex, p.Tol)
			if p.Connected {
				connectedFrom(pm, w, h, p.X, p.Y)
			}
		}
		if pm == nil {
			continue
		}
		for k, v := range pm {
			if p.Minus {
				m[k] *= 1 - v
			} else if v > m[k] {
				m[k] = v
			}
		}
	}
	sp.Limit.Auto = ""
	if sp.Limit.On {
		ref := sp.Limit.Hex
		if ref == "" {
			ref = medianHex(img, m)
			sp.Limit.Auto = ref
		}
		if ref != "" {
			keep := lab().near(ref, sp.Limit.Tol)
			for k := range m {
				m[k] *= keep[k]
			}
		}
	}
	if r := int(math.Round(sp.Soft * 0.015 * float64(max(w, h)) / 2)); r > 0 {
		boxBlur(m, w, h, r)
	}
	return m
}

// composeSpots writes the spot map and the overlays into outDir and fills
// set.Map, set.Overlays, W and H. img is the upright picture at the map size.
func composeSpots(set *SpotSet, img *image.NRGBA, masks map[string]*image.Gray, outDir string) error {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	var labImg *oklabImage
	lab := func() *oklabImage {
		if labImg == nil {
			labImg = toOklab(img)
		}
		return labImg
	}
	out := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := 3; i < len(out.Pix); i += 4 {
		out.Pix[i] = 255
	}
	grey := make([]*image.Gray, len(set.Spots))
	for k := range set.Spots {
		if k >= MaxSpots {
			break
		}
		m := spotMask(&set.Spots[k], img, lab, masks)
		g := image.NewGray(image.Rect(0, 0, w, h))
		any := false
		for i, v := range m {
			b := uint8(math.Round(float64(clamp(float64(v), 0, 1)) * 255))
			out.Pix[(i/w)*out.Stride+(i%w)*4+k] = b
			g.Pix[i] = b
			any = any || b > 0
		}
		if any {
			grey[k] = g
		}
	}
	hash := geometryHash(*set)
	mapPath := filepath.Join(outDir, "spots-"+hash+".png")
	if err := writePNG(mapPath, out); err != nil {
		return err
	}
	set.Map, set.W, set.H = mapPath, w, h
	set.Overlays = make([]string, len(set.Spots))
	for k, g := range grey {
		if g == nil {
			continue
		}
		ow, oh := fitSize(w, h, SpotOverlayLong)
		small := image.NewGray(image.Rect(0, 0, ow, oh))
		xdraw.ApproxBiLinear.Scale(small, small.Bounds(), g, g.Bounds(), xdraw.Src, nil)
		p := filepath.Join(outDir, fmt.Sprintf("spot%d-%s.png", k, hash))
		if err := writePNG(p, small); err != nil {
			return err
		}
		set.Overlays[k] = p
	}
	return nil
}

func writePNG(path string, img image.Image) error {
	tmp := path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	err = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(f, img)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("write %s: %w", filepath.Base(path), err)
	}
	return nil
}

// readGray decodes a PNG as a grey image (any colour model: its luminance or alpha-less grey).
func readGray(path string) (*image.Gray, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if g, ok := img.(*image.Gray); ok {
		return g, nil
	}
	b := img.Bounds()
	g := image.NewGray(image.Rect(0, 0, b.Dx(), b.Dy()))
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			g.SetGray(x, y, color.GrayModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.Gray))
		}
	}
	return g, nil
}
