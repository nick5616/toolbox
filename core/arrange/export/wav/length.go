package wav

import (
	"encoding/binary"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Length reads how long a WAV or FLAC file is from its header, without
// decoding it. ok is false for other files.
func Length(path string) (sec float64, rate int, ok bool) {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".wav":
		r, err := Open(path)
		if err != nil {
			return 0, 0, false
		}
		defer r.Close()
		return float64(r.Frames) / float64(r.Rate), r.Rate, r.Rate > 0
	case ".flac":
		f, err := os.Open(path)
		if err != nil {
			return 0, 0, false
		}
		defer f.Close()
		// "fLaC", a block header, then STREAMINFO
		h := make([]byte, 42)
		if _, err := io.ReadFull(f, h); err != nil || string(h[:4]) != "fLaC" || h[4]&0x7f != 0 {
			return 0, 0, false
		}
		v := binary.BigEndian.Uint64(h[18:26])
		rate, frames := int(v>>44), v&(1<<36-1)
		if rate == 0 || frames == 0 {
			return 0, 0, false
		}
		return float64(frames) / float64(rate), rate, true
	}
	return 0, 0, false
}
