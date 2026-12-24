package loose

import (
	"context"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/proc"
)

// Audio is a decoded file at its own rate.
type Audio struct {
	Rate     int
	Channels int
	Data     []float32 // interleaved
}

// Mono mixes the channels for measuring.
func (a Audio) Mono() []float32 {
	out := make([]float32, len(a.Data)/a.Channels)
	for i := range out {
		s := float32(0)
		for c := range a.Channels {
			s += a.Data[i*a.Channels+c]
		}
		out[i] = s / float32(a.Channels)
	}
	return out
}

// Decode reads a sound at full quality (its own rate, at most two channels).
func Decode(ctx context.Context, ffmpeg, path string) (Audio, error) {
	bad := core.Errorf(core.CodeInternal, "Couldn't read %s", filepath.Base(path))
	dir, err := os.MkdirTemp("", "loose-")
	if err != nil {
		return Audio{}, bad.WithCause(err)
	}
	defer os.RemoveAll(dir)
	raw := filepath.Join(dir, "a.wav")
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{"-hide_banner", "-nostdin", "-v", "error", "-threads", "1", "-i", path, "-map", "0:a:0", "-af", "aformat=channel_layouts=stereo|mono", "-c:a", "pcm_f32le", "-rf64", "never", raw}})
	if err != nil {
		return Audio{}, err
	}
	if res.ExitCode != 0 {
		return Audio{}, bad
	}
	b, err := os.ReadFile(raw)
	if err != nil {
		return Audio{}, bad.WithCause(err)
	}
	a, err := parseWAV(b)
	if err != nil {
		return Audio{}, bad.WithCause(err)
	}
	return a, nil
}

func parseWAV(b []byte) (Audio, error) {
	le := binary.LittleEndian
	a := Audio{}
	for at := 12; at+8 <= len(b); {
		id, n := string(b[at:at+4]), int(le.Uint32(b[at+4:]))
		body := b[at+8 : min(len(b), at+8+n)]
		switch id {
		case "fmt ":
			a.Channels, a.Rate = int(le.Uint16(body[2:])), int(le.Uint32(body[4:]))
		case "data":
			a.Data = make([]float32, len(body)/4)
			for i := range a.Data {
				a.Data[i] = math.Float32frombits(le.Uint32(body[i*4:]))
			}
		}
		at += 8 + n + n%2
	}
	if a.Rate <= 0 || a.Channels <= 0 {
		return a, fmt.Errorf("not a wave file")
	}
	return a, nil
}

// Render is a cut as it is saved: faded, and at a sensible level.
func Render(a Audio, c Cut) []float32 {
	from, to := max(0, c.From), min(len(a.Data)/a.Channels, c.To)
	out := append([]float32{}, a.Data[from*a.Channels:to*a.Channels]...)
	n := len(out) / a.Channels
	peak := peakOf(out)
	top := -3.0
	if c.Kind == Breath || c.Kind == Texture {
		top = -9
	}
	gain := 1.0
	if peak > 0 {
		gain = math.Min(math.Pow(10, top/20)/peak, 8)
	}
	fadeIn := a.Rate / 3000 // a third of a millisecond: no click, no softening
	switch c.Kind {
	case Loop:
		fadeIn = a.Rate / 500
	case Texture:
		fadeIn = a.Rate / 5
	case Breath:
		fadeIn = a.Rate / 100
	}
	for i := range n {
		g := gain
		if i < fadeIn {
			g *= float64(i) / float64(fadeIn)
		}
		if left := n - 1 - i; left < c.FadeOut {
			g *= 0.5 - 0.5*math.Cos(math.Pi*float64(left)/float64(c.FadeOut))
		}
		for ch := range a.Channels {
			out[i*a.Channels+ch] = float32(float64(out[i*a.Channels+ch]) * g)
		}
	}
	return out
}

// Write saves samples as a 24-bit WAV.
func Write(path string, data []float32, rate, channels int) error {
	size := len(data) * 3
	b := make([]byte, 0, 44+size+1)
	le := binary.LittleEndian
	b = append(b, "RIFF"...)
	b = le.AppendUint32(b, uint32(36+size+size%2))
	b = append(b, "WAVEfmt "...)
	b = le.AppendUint32(b, 16)
	b = le.AppendUint16(b, 1)
	b = le.AppendUint16(b, uint16(channels))
	b = le.AppendUint32(b, uint32(rate))
	b = le.AppendUint32(b, uint32(rate*channels*3))
	b = le.AppendUint16(b, uint16(channels*3))
	b = le.AppendUint16(b, 24)
	b = append(b, "data"...)
	b = le.AppendUint32(b, uint32(size))
	for _, s := range data {
		v := int32(math.Round(math.Max(-1, math.Min(1, float64(s))) * 8388607))
		b = append(b, byte(v), byte(v>>8), byte(v>>16))
	}
	if size%2 == 1 {
		b = append(b, 0)
	}
	return os.WriteFile(path, b, 0o644)
}
