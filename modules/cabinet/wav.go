package cabinet

// Just enough WAV: 24-bit stereo out, and float32 or integer PCM in (what the
// render host and a recording hand over).

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
)

const wavHeaderLen = 44

// wavHeader is the header of a 24-bit stereo file holding frames frames.
func wavHeader(rate, frames int) []byte {
	const blockAlign = 6
	h := make([]byte, wavHeaderLen)
	data := frames * blockAlign
	copy(h, "RIFF")
	binary.LittleEndian.PutUint32(h[4:], uint32(36+data))
	copy(h[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(h[16:], 16)
	binary.LittleEndian.PutUint16(h[20:], 1)
	binary.LittleEndian.PutUint16(h[22:], 2)
	binary.LittleEndian.PutUint32(h[24:], uint32(rate))
	binary.LittleEndian.PutUint32(h[28:], uint32(rate*blockAlign))
	binary.LittleEndian.PutUint16(h[32:], blockAlign)
	binary.LittleEndian.PutUint16(h[34:], 24)
	copy(h[36:], "data")
	binary.LittleEndian.PutUint32(h[40:], uint32(data))
	return h
}

func put24(dst []byte, v float32) {
	x := float64(v)
	if math.IsNaN(x) {
		x = 0
	}
	x = math.Max(-1, math.Min(1, x))
	n := int32(math.Round(x * 8388607))
	dst[0], dst[1], dst[2] = byte(n), byte(n>>8), byte(n>>16)
}

type wavInfo struct {
	rate, channels, bits int
	float                bool
	data                 int64 // bytes
}

func readWavInfo(r io.ReadSeeker) (wavInfo, error) {
	var info wavInfo
	var head [12]byte
	if _, err := io.ReadFull(r, head[:]); err != nil || string(head[:4]) != "RIFF" || string(head[8:]) != "WAVE" {
		return info, errors.New("not a WAV file")
	}
	for {
		var ch [8]byte
		if _, err := io.ReadFull(r, ch[:]); err != nil {
			return info, errors.New("no sound data")
		}
		size := int64(binary.LittleEndian.Uint32(ch[4:]))
		switch string(ch[:4]) {
		case "fmt ":
			if size < 16 || size > 1024 {
				return info, errors.New("bad format chunk")
			}
			b := make([]byte, size+size%2)
			if _, err := io.ReadFull(r, b); err != nil {
				return info, fmt.Errorf("read format: %w", err)
			}
			format := binary.LittleEndian.Uint16(b)
			if format == 0xFFFE && size >= 26 {
				format = binary.LittleEndian.Uint16(b[24:])
			}
			info.float = format == 3
			info.channels = int(binary.LittleEndian.Uint16(b[2:]))
			info.rate = int(binary.LittleEndian.Uint32(b[4:]))
			info.bits = int(binary.LittleEndian.Uint16(b[14:]))
		case "data":
			if info.channels < 1 || info.rate < 1 {
				return info, errors.New("no format before the data")
			}
			info.data = size
			return info, nil
		default:
			if _, err := r.Seek(size+size%2, io.SeekCurrent); err != nil {
				return info, fmt.Errorf("skip chunk: %w", err)
			}
		}
	}
}

// to24 rewrites src as 24-bit stereo at dst, at most maxSeconds long, with a
// 10 ms fade where it had to cut.
func to24(src, dst string, maxSeconds float64) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := readWavInfo(in)
	if err != nil {
		return err
	}
	width := info.bits / 8
	if width < 2 || width > 4 || (info.float && width != 4) {
		return fmt.Errorf("unsupported WAV: %d bits", info.bits)
	}
	frames := int(info.data) / (width * info.channels)
	keep := frames
	if maxSeconds > 0 {
		keep = min(frames, int(math.Round(maxSeconds*float64(info.rate))))
	}
	fade := 0
	if keep < frames {
		fade = min(keep, info.rate/100)
	}
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			_ = os.Remove(dst)
		}
	}()
	w := bufio.NewWriterSize(out, 1<<16)
	if _, err = w.Write(wavHeader(info.rate, keep)); err != nil {
		return err
	}
	r := bufio.NewReaderSize(io.LimitReader(in, info.data), 1<<16)
	frame := make([]byte, width*info.channels)
	var sample [6]byte
	read := func(b []byte) float32 {
		switch {
		case info.float:
			return math.Float32frombits(binary.LittleEndian.Uint32(b))
		case width == 2:
			return float32(int16(binary.LittleEndian.Uint16(b))) / 32768
		case width == 3:
			return float32(int32(b[0])<<8|int32(b[1])<<16|int32(b[2])<<24) / 2147483648
		default:
			return float32(int32(binary.LittleEndian.Uint32(b))) / 2147483648
		}
	}
	for i := 0; i < keep; i++ {
		if _, err = io.ReadFull(r, frame); err != nil {
			return fmt.Errorf("read sound: %w", err)
		}
		l := read(frame)
		rt := l
		if info.channels > 1 {
			rt = read(frame[width:])
		}
		if left := keep - i; left < fade {
			g := float32(left) / float32(fade)
			l, rt = l*g, rt*g
		}
		put24(sample[:3], l)
		put24(sample[3:], rt)
		if _, err = w.Write(sample[:]); err != nil {
			return err
		}
	}
	return w.Flush()
}
