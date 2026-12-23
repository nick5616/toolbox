package jam

// The recording on disk: 24-bit stereo WAV whose header is right after every
// piece, so a crash loses only what hadn't arrived yet.

import (
	"bufio"
	"encoding/binary"
	"io"
	"math"
	"os"
)

const (
	wavHeaderLen = 44
	frameBytes   = 6 // stereo, 24-bit
)

func wavHeader(rate, frames int) []byte {
	h := make([]byte, wavHeaderLen)
	data := frames * frameBytes
	copy(h, "RIFF")
	binary.LittleEndian.PutUint32(h[4:], uint32(36+data))
	copy(h[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(h[16:], 16)
	binary.LittleEndian.PutUint16(h[20:], 1)
	binary.LittleEndian.PutUint16(h[22:], 2)
	binary.LittleEndian.PutUint32(h[24:], uint32(rate))
	binary.LittleEndian.PutUint32(h[28:], uint32(rate*frameBytes))
	binary.LittleEndian.PutUint16(h[32:], frameBytes)
	binary.LittleEndian.PutUint16(h[34:], 24)
	copy(h[36:], "data")
	binary.LittleEndian.PutUint32(h[40:], uint32(data))
	return h
}

// repairWav drops a half-written frame and rewrites the header to match the
// file, returning the frames it holds.
func repairWav(path string, rate int) (int, error) {
	f, err := os.OpenFile(path, os.O_RDWR, 0o644)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return 0, err
	}
	frames := max(0, int(st.Size()-wavHeaderLen)/frameBytes)
	if err := f.Truncate(int64(wavHeaderLen + frames*frameBytes)); err != nil {
		return 0, err
	}
	if _, err := f.WriteAt(wavHeader(rate, frames), 0); err != nil {
		return 0, err
	}
	return frames, f.Close()
}

// peaks reads a 24-bit stereo recording and returns n loudness values 0..1
// (root mean square, scaled so full-scale sine is about 1): the picture under
// the performance map and the session's thumbnail.
func peaks(path string, n int) ([]float32, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	frames := max(0, int(st.Size()-wavHeaderLen)/frameBytes)
	out := make([]float32, n)
	if frames == 0 {
		return out, nil
	}
	if _, err := f.Seek(wavHeaderLen, io.SeekStart); err != nil {
		return nil, err
	}
	r := bufio.NewReaderSize(f, 1<<16)
	var b [frameBytes]byte
	sum, count, at := 0.0, 0, 0
	for i := 0; i < frames; i++ {
		if _, err := io.ReadFull(r, b[:]); err != nil {
			return nil, err
		}
		for c := 0; c < 2; c++ {
			o := c * 3
			v := float64(int32(uint32(b[o])<<8|uint32(b[o+1])<<16|uint32(b[o+2])<<24)) / (1 << 31)
			sum += v * v
			count++
		}
		if next := (i + 1) * n / frames; next != at || i == frames-1 {
			rms := float32(math.Min(1, math.Sqrt(sum/float64(max(1, count)))*1.8))
			// fixed before the loop, or "at least one" moves along with at and fills everything
			for end := min(n, max(next, at+1)); at < end; at++ {
				out[at] = rms
			}
			sum, count = 0, 0
		}
	}
	return out, nil
}
