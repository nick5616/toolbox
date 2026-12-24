// Package art finds a song's album art and the colours in it. The picture is
// the one inside the file; stems have none, so theirs is the song's they were
// split from.
package art

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"toolbox/core/proc"
)

// Origin is the file another was made from ("" = unknown).
type Origin func(path string) string

var audio = []string{".mp3", ".m4a", ".flac", ".ogg", ".opus", ".aif", ".aiff", ".wav", ".mp4"}
var pictures = []string{"cover", "folder", "front", "album"}

// Places lists where the art of a song may be, best first: its own files, what
// they were made from, and a song of the same name in the library's Downloads
// (a stem folder is called after its song).
func Places(files []string, origin Origin) []string {
	var out []string
	add := func(p string) {
		if p != "" && !slices.Contains(out, p) {
			if fi, err := os.Stat(p); err == nil && fi.Mode().IsRegular() {
				out = append(out, p)
			}
		}
	}
	for _, f := range files {
		add(f)
		if origin != nil {
			o := origin(f)
			add(o)
			if o != "" {
				add(origin(o))
			}
		}
	}
	for _, f := range files {
		dir := filepath.Dir(f)
		for _, name := range pictures {
			for _, ext := range []string{".jpg", ".jpeg", ".png"} {
				add(filepath.Join(dir, name+ext))
			}
		}
		for range 2 { // a song's folder, or an "old" one inside it
			home := filepath.Dir(dir)
			if strings.EqualFold(filepath.Base(home), "Stems") {
				for _, ext := range audio {
					add(filepath.Join(filepath.Dir(home), "Downloads", filepath.Base(dir)+ext))
				}
			}
			dir = home
		}
	}
	return out
}

const side = 72

// Colors are the telling colours of the first art found in places, strongest
// first, as "#rrggbb"; none when there is no art or it is black and white.
func Colors(ctx context.Context, ffmpeg string, places []string) []string {
	for _, p := range places {
		if px := pixels(ctx, ffmpeg, p); px != nil {
			return Telling(px)
		}
	}
	return nil
}

// pixels is the attached picture (or the picture itself), small, as RGB.
func pixels(ctx context.Context, ffmpeg, path string) []byte {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	args := []string{"-nostdin", "-hide_banner", "-v", "error", "-i", path}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".jpg", ".jpeg", ".png":
	default:
		args = append(args, "-map", "0:v", "-map", "-0:V") // attached pictures only, never a video's frames
	}
	dir, err := os.MkdirTemp("", "art")
	if err != nil {
		return nil
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "art.rgb")
	args = append(args, "-frames:v", "1", "-vf", fmt.Sprintf("scale=%d:%d:flags=area,format=rgb24", side, side), "-f", "rawvideo", out)
	if _, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: args}); err != nil {
		return nil // no picture in it
	}
	b, err := os.ReadFile(out)
	if err != nil || len(b) < side*side*3 {
		return nil
	}
	return b[:side*side*3]
}

// Telling picks up to five colours a picture is remembered by: what is vivid
// counts far more than what is merely large, and no two are alike.
func Telling(rgb []byte) []string {
	const bins = 36
	type bin struct{ w, r, g, b float64 }
	var hue [bins]bin
	total := 0.0
	for i := 0; i+2 < len(rgb); i += 3 {
		r, g, b := float64(rgb[i])/255, float64(rgb[i+1])/255, float64(rgb[i+2])/255
		hi, lo := max(r, g, b), min(r, g, b)
		c := hi - lo
		if c < 0.12 || hi < 0.2 {
			continue
		}
		h := 0.0
		switch hi {
		case r:
			h = math.Mod((g-b)/c+6, 6)
		case g:
			h = (b-r)/c + 2
		default:
			h = (r-g)/c + 4
		}
		// skin and sepia are everywhere: only what stands out says something
		w := c * c * math.Sqrt(hi)
		x := &hue[int(h/6*bins)%bins]
		x.w, x.r, x.g, x.b = x.w+w, x.r+w*r, x.g+w*g, x.b+w*b
		total += w
	}
	if total < 0.0015*float64(len(rgb)/3) {
		return nil
	}
	var out []string
	for len(out) < 5 {
		best, top := -1, 0.0
		for i := range hue {
			// neighbours belong to the same colour
			if w := hue[i].w + 0.6*(hue[(i+1)%bins].w+hue[(i+bins-1)%bins].w); hue[i].w > 0 && w > top {
				best, top = i, w
			}
		}
		if best < 0 || top < 0.04*total {
			break
		}
		x := hue[best]
		out = append(out, fmt.Sprintf("#%02x%02x%02x", int(255*x.r/x.w+0.5), int(255*x.g/x.w+0.5), int(255*x.b/x.w+0.5)))
		for d := -3; d <= 3; d++ {
			hue[(best+d+bins)%bins] = bin{}
		}
	}
	return out
}
