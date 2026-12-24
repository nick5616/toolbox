package overprint

import (
	"cmp"
	"image"
	"image/png"
	"maps"
	"math"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"

	"toolbox/core"
	"toolbox/core/arrange"
)

// The print as a picture: each song is one ink, screened into dots at its own
// angle and laid slightly out of register over the others. The dots are as big
// as the sound that plays there is loud.

const side = 2400

var inkColours = map[string][3]float64{
	"pink": {255, 72, 130}, "teal": {0, 140, 150}, "yellow": {255, 190, 30}, "blue": {40, 80, 200},
	"orange": {255, 110, 30}, "green": {20, 150, 90}, "violet": {130, 80, 190}, "red": {230, 45, 40},
	"black": {30, 30, 35},
}

// The deep and pale shades of the eight, for the ninth song on.
func init() {
	for _, id := range Inks[:8] {
		c := inkColours[id]
		if id == "sun" {
			c = [3]float64{255, 190, 30}
			inkColours[id] = c
		}
		inkColours[id+"-deep"] = [3]float64{c[0] * 0.62, c[1] * 0.62, c[2] * 0.62}
		inkColours[id+"-pale"] = [3]float64{c[0]*0.55 + 115, c[1]*0.55 + 115, c[2]*0.55 + 115}
	}
}

// spare colours when an ink ID has none above.
var spare = [][3]float64{{255, 72, 130}, {0, 132, 150}, {255, 170, 20}, {60, 70, 180}, {230, 70, 40}, {20, 140, 90}, {130, 80, 190}, {60, 60, 60}}

// inkColour is an ink ID or a picked "#rrggbb".
func inkColour(ink string) ([3]float64, bool) {
	if c, ok := inkColours[ink]; ok {
		return c, true
	}
	if len(ink) == 7 && ink[0] == '#' {
		if v, err := strconv.ParseUint(ink[1:], 16, 32); err == nil {
			return [3]float64{float64(v >> 16), float64(v >> 8 & 255), float64(v & 255)}, true
		}
	}
	return [3]float64{}, false
}

// plate is one ink's coverage, 0..1.
type plate []float32

func inkRows(r arrange.Role) int {
	switch r {
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return 0
	case arrange.RoleLead, arrange.RoleMusic, arrange.RoleTexture, arrange.RoleInstrumental, arrange.RoleFullMix:
		return 1
	case arrange.RoleBass:
		return 2
	}
	return 3
}

func printFace(ttf []byte, size float64) (font.Face, error) {
	f, err := opentype.Parse(ttf)
	if err != nil {
		return nil, err
	}
	return opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72})
}

// stamp draws text into a plate.
func stamp(p plate, f font.Face, x, y int, s string, cover float32) int {
	mask := image.NewAlpha(image.Rect(0, 0, side, side))
	d := font.Drawer{Dst: mask, Src: image.Opaque, Face: f, Dot: fixed.P(x, y)}
	d.DrawString(s)
	for i, a := range mask.Pix {
		if a > 0 {
			p[i] = max(p[i], float32(a)/255*cover)
		}
	}
	return d.Dot.X.Round() - x
}

// writePrintPicture renders a print to a square PNG.
func writePrintPicture(path, title string, doc Document, p Print, by map[string]*arrange.Track) error {
	type track struct {
		group int
		role  arrange.Role
	}
	of := map[string]track{}
	for gi, g := range doc.Groups {
		for _, t := range g.Tracks {
			of[t.ID] = track{gi, t.Role}
		}
	}
	// one plate for each colour a song is printed in: a track may have its own
	type key struct {
		group int
		ink   string
	}
	inkOf := map[string]string{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			inkOf[t.ID] = cmp.Or(t.Ink, g.Ink)
		}
	}
	plates := map[key]plate{}
	bars := math.Max(1, p.Bars)
	// the field: four rows of parts across the bars, wrapped into two staves so
	// it fills a square
	const margin, top, staveH, gap = 170, 520, 760, 110
	width := float64(side - 2*margin)
	perStave := math.Ceil(bars / 2)
	for _, b := range p.Blocks {
		if b.Muted {
			continue
		}
		t, ok := of[b.Source]
		if !ok {
			continue // a loose sound or a generated drum hit
		}
		k := key{t.group, inkOf[b.Source]}
		if plates[k] == nil {
			plates[k] = make(plate, side*side)
		}
		pl := plates[k]
		tr := by[b.Source]
		row := inkRows(t.role)
		for stave := range 2 {
			from, to := math.Max(b.Bar, float64(stave)*perStave), math.Min(b.Bar+b.Bars, float64(stave+1)*perStave)
			if to <= from {
				continue
			}
			x0 := int(margin + (from-float64(stave)*perStave)/perStave*width)
			x1 := int(margin + (to-float64(stave)*perStave)/perStave*width)
			mid := float64(top + stave*(staveH+gap) + row*staveH/4 + staveH/8)
			level := math.Min(1.15, math.Pow(10, b.GainDB/40))
			for x := x0; x < x1; x++ {
				bar := float64(stave)*perStave + float64(x-margin)/width*perStave
				v := 0.55
				if tr != nil && len(tr.Body.Envelope) > 0 && tr.Grid.BPM > 0 {
					length := math.Max(1, tr.DurationMs/(240000/tr.Grid.BPM))
					pos := math.Mod(b.Offset+bar-b.Bar, length)
					i := int(pos / length * float64(len(tr.Body.Envelope)))
					v = float64(tr.Body.Envelope[max(0, min(len(tr.Body.Envelope)-1, i))])
				}
				v *= level
				half := 12 + v*float64(staveH)/6.2
				edge := math.Min(1, math.Min(float64(x-x0), float64(x1-x))/9+0.25)
				for y := int(mid - half); y <= int(mid+half); y++ {
					if y < 0 || y >= side {
						continue
					}
					k := math.Abs(float64(y)-mid) / half
					c := float32((1 - 0.62*k*k) * (0.35 + 0.65*v) * edge)
					pl[y*side+x] = max(pl[y*side+x], c)
				}
			}
		}
	}
	big, err := printFace(gobold.TTF, 170)
	if err != nil {
		return err
	}
	mid, err := printFace(goregular.TTF, 46)
	if err != nil {
		return err
	}

	img := image.NewRGBA(image.Rect(0, 0, side, side))
	rng := rand.New(rand.NewPCG(uint64(p.Seed), 3))
	for i := 0; i < len(img.Pix); i += 4 {
		g := rng.Float64() * 9
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = uint8(246-g), uint8(240-g), uint8(226-g), 255
	}
	used := slices.SortedFunc(maps.Keys(plates), func(a, b key) int {
		return cmp.Or(cmp.Compare(a.group, b.group), cmp.Compare(a.ink, b.ink))
	})
	if len(used) == 0 {
		g := ""
		if len(doc.Groups) > 0 {
			g = doc.Groups[0].Ink
		}
		used = []key{{0, g}}
		plates[used[0]] = make(plate, side*side)
	}
	var names []int // groups, once each
	for _, k := range used {
		if !slices.Contains(names, k.group) {
			names = append(names, k.group)
		}
	}
	for n, k := range used {
		colour, ok := inkColour(k.ink)
		if !ok {
			colour = spare[k.group%len(spare)]
		}
		pl := plates[k]
		if n == 0 {
			stamp(pl, big, margin, 300, clip(big, title, side-2*margin), 1)
		}
		if i := slices.Index(names, k.group); i >= 0 && k.group < len(doc.Groups) && (n == 0 || used[n-1].group != k.group) {
			each := (side - 2*margin) / len(names)
			stamp(pl, mid, margin+i*each, 400, clip(mid, doc.Groups[k.group].Name, each-20), 0.95)
		}
		screen(img, pl, colour, 0.26+float64(n)*0.79, n*7-3, n*5-2, rng)
	}
	// a single colour is still a two-ink print: its drums and bass take a second ink
	if len(used) == 1 {
		echo := make(plate, side*side)
		stamp(echo, big, margin, 300, clip(big, title, side-2*margin), 0.8)
		for i, v := range plates[used[0]] {
			if i/side > top+staveH/2 || (i/side > 500 && (i/side-top)%(staveH+gap) > staveH/2) {
				echo[i] = max(echo[i], v)
			}
		}
		screen(img, echo, spare[1], 1.31, 11, 6, rng)
	}
	// registration crosses and the foot line
	black := make(plate, side*side)
	for _, c := range [][2]int{{80, 80}, {side - 80, 80}, {80, side - 80}, {side - 80, side - 80}} {
		for d := -38; d <= 38; d++ {
			for w := -1; w <= 1; w++ {
				black[(c[1]+w)*side+c[0]+d], black[(c[1]+d)*side+c[0]+w] = 1, 1
			}
		}
		for a := range 720 {
			r := float64(a) * math.Pi / 360
			black[int(float64(c[1])+24*math.Sin(r))*side+int(float64(c[0])+24*math.Cos(r))] = 1
		}
	}
	a := p.Reason
	if i := strings.Index(a, "."); i > 0 {
		a = a[:i]
	}
	stamp(black, mid, margin, side-90, clip(mid, a+" · seed "+itoa(p.Seed), side-2*margin), 1)
	screen(img, black, [3]float64{36, 32, 34}, 0, 0, 0, rng)

	f, err := os.Create(path)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	if err := png.Encode(f, img); err != nil {
		_ = f.Close()
		return core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	return f.Close()
}

// screen prints one plate: solid above 0.9, else dots on a rotated grid.
func screen(img *image.RGBA, p plate, ink [3]float64, angle float64, dx, dy int, rng *rand.Rand) {
	const cell = 15.0
	sin, cos := math.Sin(angle), math.Cos(angle)
	for y := range side {
		for x := range side {
			sx, sy := x-dx, y-dy
			if sx < 0 || sy < 0 || sx >= side || sy >= side {
				continue
			}
			c := float64(p[sy*side+sx])
			if c <= 0.01 {
				continue
			}
			a := 1.0
			if c < 0.93 {
				u, v := float64(x)*cos+float64(y)*sin, -float64(x)*sin+float64(y)*cos
				fu, fv := u/cell-math.Floor(u/cell)-0.5, v/cell-math.Floor(v/cell)-0.5
				a = math.Max(0, math.Min(1, (math.Sqrt(c)*0.66-math.Hypot(fu, fv))*cell*0.8+0.5))
			}
			a *= 0.88 + 0.12*rng.Float64()
			i := img.PixOffset(x, y)
			for k := range 3 {
				old := float64(img.Pix[i+k])
				img.Pix[i+k] = uint8(old + (old*ink[k]/255-old)*a*0.93)
			}
		}
	}
}

func clip(f font.Face, s string, w int) string {
	r := []rune(strings.TrimFunc(s, unicode.IsSpace))
	for len(r) > 1 && font.MeasureString(f, string(r)).Round() > w {
		r = append(r[:len(r)-2], '…')
		if slices.Equal(r, []rune("…")) {
			break
		}
	}
	return string(r)
}

func itoa(v int64) string {
	if v < 0 {
		return "-" + itoa(-v)
	}
	if v < 10 {
		return string(rune('0' + v))
	}
	return itoa(v/10) + string(rune('0'+v%10))
}
