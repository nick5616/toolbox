package flipbook

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"toolbox/core"
)

// WAVInfo is what a flipbook sound's header says.
type WAVInfo struct {
	Channels   int
	SampleRate int
	DataBytes  int
	DurationMs int
}

// ParseWAV validates a flipbook sound: RIFF/WAVE, PCM s16le, 48 kHz, mono or
// stereo, with a data chunk. A data chunk that claims more than the file holds
// is clipped to what's there.
func ParseWAV(b []byte) (WAVInfo, error) {
	bad := func(msg string) (WAVInfo, error) {
		return WAVInfo{}, core.ValidationError("That isn't a sound Flipbook can use: "+msg, nil)
	}
	if len(b) < 12 || string(b[0:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return bad("it isn't a WAV file")
	}
	var info WAVInfo
	haveFmt := false
	pos := 12
	for pos+8 <= len(b) {
		id := string(b[pos : pos+4])
		size := int(binary.LittleEndian.Uint32(b[pos+4:]))
		body := pos + 8
		switch id {
		case "fmt ":
			if size < 16 || body+16 > len(b) {
				return bad("its format block is damaged")
			}
			format := binary.LittleEndian.Uint16(b[body:])
			info.Channels = int(binary.LittleEndian.Uint16(b[body+2:]))
			info.SampleRate = int(binary.LittleEndian.Uint32(b[body+4:]))
			bits := binary.LittleEndian.Uint16(b[body+14:])
			if format != 1 || bits != 16 {
				return bad("it must be 16-bit PCM")
			}
			if info.SampleRate != 48000 {
				return bad("it must be 48 kHz")
			}
			if info.Channels != 1 && info.Channels != 2 {
				return bad("it must be mono or stereo")
			}
			haveFmt = true
		case "data":
			if !haveFmt {
				return bad("the data comes before the format")
			}
			n := size
			if body+n > len(b) || n < 0 {
				n = len(b) - body
			}
			frameBytes := 2 * info.Channels
			n -= n % frameBytes
			info.DataBytes = n
			info.DurationMs = n / frameBytes * 1000 / info.SampleRate
			return info, nil
		}
		next := body + size + size%2
		if next <= pos {
			break
		}
		pos = next
	}
	return bad("it has no audio data")
}

// headerDurationMs reads a song's length from its header: WAV, FLAC and MP3
// (constant bit rate estimate, or the Xing/Info frame count).
func headerDurationMs(path, ext string) (int, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return 0, err
	}
	switch ext {
	case ".wav":
		head := make([]byte, 4096)
		n, _ := io.ReadFull(f, head)
		return wavHeaderDuration(head[:n], fi.Size())
	case ".flac":
		head := make([]byte, 64)
		n, _ := io.ReadFull(f, head)
		if n < 42 || string(head[:4]) != "fLaC" {
			return 0, errors.New("not a FLAC file")
		}
		// STREAMINFO: 20 bits sample rate, 36 bits total samples (from byte 18).
		rate := int(head[18])<<12 | int(head[19])<<4 | int(head[20])>>4
		total := int64(head[21]&0x0f)<<32 | int64(head[22])<<24 | int64(head[23])<<16 | int64(head[24])<<8 | int64(head[25])
		if rate == 0 || total == 0 {
			return 0, errors.New("FLAC length unknown")
		}
		return int(total * 1000 / int64(rate)), nil
	case ".mp3":
		return mp3Duration(f, fi.Size())
	}
	return 0, fmt.Errorf("can't read a %s header", ext)
}

// wavHeaderDuration handles any PCM/float WAV (the song may be any format).
func wavHeaderDuration(head []byte, fileSize int64) (int, error) {
	if len(head) < 12 || string(head[0:4]) != "RIFF" || string(head[8:12]) != "WAVE" {
		return 0, errors.New("not a WAV file")
	}
	var byteRate int
	pos := 12
	for pos+8 <= len(head) {
		id := string(head[pos : pos+4])
		size := int(binary.LittleEndian.Uint32(head[pos+4:]))
		body := pos + 8
		switch id {
		case "fmt ":
			if body+12 > len(head) {
				return 0, errors.New("short WAV header")
			}
			byteRate = int(binary.LittleEndian.Uint32(head[body+8:]))
		case "data":
			if byteRate <= 0 {
				return 0, errors.New("WAV without a format block")
			}
			n := int64(size)
			if rest := fileSize - int64(body); n > rest || n <= 0 {
				n = rest
			}
			return int(n * 1000 / int64(byteRate)), nil
		}
		pos = body + size + size%2
	}
	return 0, errors.New("WAV without a data block")
}

var mp3Bitrates = [...]int{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0} // MPEG1 layer III kbit/s

func mp3Duration(f *os.File, size int64) (int, error) {
	buf := make([]byte, 1<<16)
	n, _ := io.ReadFull(f, buf)
	buf = buf[:n]
	off := 0
	if len(buf) >= 10 && string(buf[:3]) == "ID3" {
		off = 10 + (int(buf[6]&0x7f)<<21 | int(buf[7]&0x7f)<<14 | int(buf[8]&0x7f)<<7 | int(buf[9]&0x7f))
	}
	audio := size - int64(off)
	for i := off; i+4 < len(buf); i++ {
		if buf[i] != 0xff || buf[i+1]&0xe0 != 0xe0 {
			continue
		}
		version := (buf[i+1] >> 3) & 3 // 3 = MPEG1
		layer := (buf[i+1] >> 1) & 3   // 1 = layer III
		if version != 3 || layer != 1 {
			continue
		}
		br := mp3Bitrates[buf[i+2]>>4]
		sr := [...]int{44100, 48000, 32000, 0}[(buf[i+2]>>2)&3]
		if br == 0 || sr == 0 {
			continue
		}
		// A Xing/Info frame carries the real frame count.
		side := 32
		if buf[i+3]>>6 == 3 {
			side = 17
		}
		x := i + 4 + side
		if x+12 <= len(buf) {
			tag := string(buf[x : x+4])
			if (tag == "Xing" || tag == "Info") && buf[x+7]&1 == 1 {
				frames := int(binary.BigEndian.Uint32(buf[x+8:]))
				return int(int64(frames) * 1152 * 1000 / int64(sr)), nil
			}
		}
		return int(audio * 8 / int64(br)), nil // bits / (kbit/s) = ms
	}
	return 0, errors.New("no MP3 frame found")
}

// ---- EXIF capture time -----------------------------------------------------

// exifTakenMs reads a JPEG's DateTimeOriginal (or DateTime) as Unix ms in local
// time; 0 when there is none.
func exifTakenMs(path string) int64 {
	f, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer f.Close()
	buf := make([]byte, 128<<10)
	n, _ := io.ReadFull(f, buf)
	buf = buf[:n]
	if len(buf) < 4 || buf[0] != 0xff || buf[1] != 0xd8 {
		return 0
	}
	pos := 2
	for pos+4 <= len(buf) {
		if buf[pos] != 0xff {
			return 0
		}
		marker := buf[pos+1]
		if marker == 0xd9 || marker == 0xda {
			return 0
		}
		size := int(binary.BigEndian.Uint16(buf[pos+2:]))
		if marker == 0xe1 && pos+4+6 <= len(buf) && string(buf[pos+4:pos+10]) == "Exif\x00\x00" {
			end := min(pos+2+size, len(buf))
			return tiffTaken(buf[pos+10 : end])
		}
		pos += 2 + size
	}
	return 0
}

func tiffTaken(t []byte) int64 {
	if len(t) < 8 {
		return 0
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return 0
	}
	readIFD := func(off int) map[uint16][]byte {
		out := map[uint16][]byte{}
		if off < 8 || off+2 > len(t) {
			return out
		}
		count := int(bo.Uint16(t[off:]))
		for i := 0; i < count; i++ {
			e := off + 2 + i*12
			if e+12 > len(t) {
				break
			}
			tag := bo.Uint16(t[e:])
			typ := bo.Uint16(t[e+2:])
			cnt := int(bo.Uint32(t[e+4:]))
			val := t[e+8 : e+12]
			switch typ {
			case 2: // ASCII
				if cnt <= 4 {
					out[tag] = val[:min(cnt, 4)]
				} else if o := int(bo.Uint32(val)); o >= 0 && o+cnt <= len(t) {
					out[tag] = t[o : o+cnt]
				}
			case 4: // LONG
				out[tag] = val
			}
		}
		return out
	}
	ifd0 := readIFD(int(bo.Uint32(t[4:])))
	var s []byte
	if p, ok := ifd0[0x8769]; ok && len(p) == 4 {
		sub := readIFD(int(bo.Uint32(p)))
		s = sub[0x9003]
		if s == nil {
			s = sub[0x9004]
		}
	}
	if s == nil {
		s = ifd0[0x0132]
	}
	if len(s) < 19 {
		return 0
	}
	tm, err := time.ParseInLocation("2006:01:02 15:04:05", string(s[:19]), time.Local)
	if err != nil {
		return 0
	}
	return tm.UnixMilli()
}
