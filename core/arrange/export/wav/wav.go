// Package wav streams the WAV files a render writes and an export makes:
// stereo float32 in, 24-bit (or float) out.
package wav

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
)

// Format of the samples in a file.
type Format int

// Formats Create writes.
const (
	PCM24   Format = 24
	Float32 Format = 32
)

// Full24 is the largest 24-bit sample value.
const Full24 = 1<<23 - 1

// Reader reads a WAV file as stereo frames (mono is doubled).
type Reader struct {
	Rate, Channels int
	Frames         int
	f              *os.File
	r              *bufio.Reader
	bytes          int // per sample
	float          bool
	left           int
	buf            []byte
}

// Open reads PCM 16/24/32 and float 32 WAV files.
func Open(path string) (*Reader, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open audio: %w", err)
	}
	r := &Reader{f: f, r: bufio.NewReaderSize(f, 1<<18)}
	if err := r.header(); err != nil {
		f.Close()
		return nil, fmt.Errorf("read %s: %w", path, err)
	}
	return r, nil
}

func (r *Reader) header() error {
	var h [12]byte
	if _, err := io.ReadFull(r.r, h[:]); err != nil || string(h[:4]) != "RIFF" || string(h[8:]) != "WAVE" {
		return errors.New("not a WAV file")
	}
	haveFmt := false
	for {
		var c [8]byte
		if _, err := io.ReadFull(r.r, c[:]); err != nil {
			return errors.New("no audio data")
		}
		n := int(binary.LittleEndian.Uint32(c[4:]))
		switch string(c[:4]) {
		case "fmt ":
			if n < 16 || n > 1024 {
				return errors.New("bad format chunk")
			}
			b := make([]byte, n+n&1)
			if _, err := io.ReadFull(r.r, b); err != nil {
				return err
			}
			tag := int(binary.LittleEndian.Uint16(b))
			r.Channels = int(binary.LittleEndian.Uint16(b[2:]))
			r.Rate = int(binary.LittleEndian.Uint32(b[4:]))
			bits := int(binary.LittleEndian.Uint16(b[14:]))
			if tag == 0xFFFE && n >= 40 {
				tag = int(binary.LittleEndian.Uint16(b[24:]))
			}
			r.bytes, r.float = bits/8, tag == 3
			if r.Channels < 1 || r.Channels > 8 || !(tag == 1 && (bits == 16 || bits == 24 || bits == 32) || tag == 3 && bits == 32) {
				return fmt.Errorf("unsupported WAV (format %d, %d bit)", tag, bits)
			}
			haveFmt = true
		case "data":
			if !haveFmt {
				return errors.New("data before format")
			}
			size := r.bytes * r.Channels
			// A writer that couldn't seek back leaves a huge size: trust the file.
			if st, err := r.f.Stat(); err == nil && int64(n) > st.Size() {
				n = int(st.Size())
			}
			r.Frames = n / size
			r.left = r.Frames
			return nil
		default:
			if _, err := r.r.Discard(n + n&1); err != nil {
				return err
			}
		}
	}
}

// Read fills l and r (same length) and returns the frames read; 0 at the end.
func (r *Reader) Read(left, right []float64) (int, error) {
	n := min(len(left), r.left)
	if n == 0 {
		return 0, nil
	}
	size := r.bytes * r.Channels
	if cap(r.buf) < n*size {
		r.buf = make([]byte, n*size)
	}
	b := r.buf[:n*size]
	got, err := io.ReadFull(r.r, b)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return 0, fmt.Errorf("read audio: %w", err)
	}
	n = got / size
	r.left -= n
	if err != nil {
		r.left = 0
	}
	for i := range n {
		o := i * size
		left[i] = r.sample(b[o:])
		right[i] = left[i]
		if r.Channels > 1 {
			right[i] = r.sample(b[o+r.bytes:])
		}
	}
	return n, nil
}

func (r *Reader) sample(b []byte) float64 {
	switch {
	case r.float:
		v := float64(math.Float32frombits(binary.LittleEndian.Uint32(b)))
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0
		}
		return v
	case r.bytes == 2:
		return float64(int16(binary.LittleEndian.Uint16(b))) / 32768
	case r.bytes == 3:
		return float64(int32(uint32(b[0])<<8|uint32(b[1])<<16|uint32(b[2])<<24)>>8) / (1 << 23)
	}
	return float64(int32(binary.LittleEndian.Uint32(b))) / (1 << 31)
}

// Close closes the file.
func (r *Reader) Close() error { return r.f.Close() }

// ReadAll loads a whole file.
func ReadAll(path string) (left, right []float64, rate int, err error) {
	r, err := Open(path)
	if err != nil {
		return nil, nil, 0, err
	}
	defer r.Close()
	left, right = make([]float64, r.Frames), make([]float64, r.Frames)
	at := 0
	for {
		n, err := r.Read(left[at:], right[at:])
		if err != nil {
			return nil, nil, 0, err
		}
		if n == 0 {
			return left[:at], right[:at], r.Rate, nil
		}
		at += n
	}
}

// Writer writes a stereo WAV file.
type Writer struct {
	f      *os.File
	w      *bufio.Writer
	format Format
	frames int
	buf    []byte
}

// Create makes a new file (it must not exist).
func Create(path string, rate int, format Format) (*Writer, error) {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return nil, fmt.Errorf("create audio: %w", err)
	}
	w := &Writer{f: f, w: bufio.NewWriterSize(f, 1<<18), format: format}
	tag := uint16(1)
	if format == Float32 {
		tag = 3
	}
	size := int(format) / 8 * 2
	h := make([]byte, 44)
	copy(h, "RIFF")
	copy(h[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(h[16:], 16)
	binary.LittleEndian.PutUint16(h[20:], tag)
	binary.LittleEndian.PutUint16(h[22:], 2)
	binary.LittleEndian.PutUint32(h[24:], uint32(rate))
	binary.LittleEndian.PutUint32(h[28:], uint32(rate*size))
	binary.LittleEndian.PutUint16(h[32:], uint16(size))
	binary.LittleEndian.PutUint16(h[34:], uint16(format))
	copy(h[36:], "data")
	if _, err := w.w.Write(h); err != nil {
		f.Close()
		return nil, fmt.Errorf("write audio: %w", err)
	}
	return w, nil
}

// Quantize rounds a sample to the nearest 24-bit step.
func Quantize(v float64) int32 {
	return int32(math.Max(-Full24-1, math.Min(Full24, math.Round(v*(1<<23)))))
}

// Write appends frames.
func (w *Writer) Write(left, right []float64) error {
	size := int(w.format) / 8
	n := len(left) * size * 2
	if cap(w.buf) < n {
		w.buf = make([]byte, n)
	}
	b := w.buf[:n]
	o := 0
	for i := range left {
		for _, v := range [2]float64{left[i], right[i]} {
			if w.format == Float32 {
				binary.LittleEndian.PutUint32(b[o:], math.Float32bits(float32(v)))
			} else {
				q := Quantize(v)
				b[o], b[o+1], b[o+2] = byte(q), byte(q>>8), byte(q>>16)
			}
			o += size
		}
	}
	w.frames += len(left)
	if _, err := w.w.Write(b); err != nil {
		return fmt.Errorf("write audio: %w", err)
	}
	return nil
}

// Close fills in the sizes and closes.
func (w *Writer) Close() (err error) {
	defer func() {
		if cerr := w.f.Close(); err == nil && cerr != nil {
			err = fmt.Errorf("write audio: %w", cerr)
		}
	}()
	if err := w.w.Flush(); err != nil {
		return fmt.Errorf("write audio: %w", err)
	}
	data := int64(w.frames) * int64(w.format) / 8 * 2
	if data > math.MaxUint32-44 {
		return errors.New("the piece is too long for a WAV file")
	}
	var v [4]byte
	for _, p := range []struct {
		at int64
		v  uint32
	}{{4, uint32(data + 36)}, {40, uint32(data)}} {
		binary.LittleEndian.PutUint32(v[:], p.v)
		if _, err := w.f.WriteAt(v[:], p.at); err != nil {
			return fmt.Errorf("write audio: %w", err)
		}
	}
	return nil
}

// Write saves whole channels as a new file.
func Write(path string, rate int, format Format, left, right []float64) error {
	w, err := Create(path, rate, format)
	if err != nil {
		return err
	}
	if err := w.Write(left, right); err != nil {
		w.f.Close()
		return err
	}
	return w.Close()
}
