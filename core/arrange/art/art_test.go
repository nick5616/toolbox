package art

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// A stem finds its song's art two ways, and the colours come out of the picture.
func TestStemsTakeTheirSongsArt(t *testing.T) {
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("needs ffmpeg")
	}
	lib := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		if b, err := exec.Command(ff, append([]string{"-nostdin", "-v", "error", "-y"}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("%v: %s", err, b)
		}
	}
	for _, d := range []string{"Downloads", "Stems/A Song [x1]", "Stems/Plain"} {
		if err := os.MkdirAll(filepath.Join(lib, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	png := filepath.Join(lib, "art.png")
	// grey wall, a teal block, a smaller orange one
	run("-f", "lavfi", "-i", "color=0x777777:s=300x300,drawbox=0:0:300:120:0x10a0a0:fill,drawbox=20:200:90:70:0xff7a10:fill", "-frames:v", "1", png)
	song := filepath.Join(lib, "Downloads", "A Song [x1].mp3")
	run("-f", "lavfi", "-i", "sine=d=1", "-i", png, "-map", "0:a", "-map", "1:v", "-c:v", "mjpeg", "-id3v2_version", "3", "-disposition:v", "attached_pic", song)
	stem := filepath.Join(lib, "Stems/A Song [x1]", "A Song [x1] - Vocals.wav")
	run("-f", "lavfi", "-i", "sine=d=1", stem)
	plain := filepath.Join(lib, "Stems/Plain", "Plain - Vocals.wav")
	run("-f", "lavfi", "-i", "sine=d=1", plain)

	near := func(got string, want [3]int) bool {
		var c [3]int
		for i := range c {
			v := 0
			for _, ch := range got[1+2*i : 3+2*i] {
				d := int(ch - '0')
				if ch >= 'a' {
					d = int(ch-'a') + 10
				}
				v = v*16 + d
			}
			c[i] = v
		}
		for i := range c {
			if d := c[i] - want[i]; d > 14 || d < -14 {
				return false
			}
		}
		return true
	}
	byName := Places([]string{stem}, nil)
	byOrigin := Places([]string{plain}, func(p string) string {
		if p == plain {
			return song
		}
		return ""
	})
	for _, places := range [][]string{byName, byOrigin} {
		got := Colors(context.Background(), ff, places)
		if len(got) != 2 || !(near(got[0], [3]int{0x10, 0xa0, 0xa0}) && near(got[1], [3]int{0xff, 0x7a, 0x10}) || near(got[1], [3]int{0x10, 0xa0, 0xa0}) && near(got[0], [3]int{0xff, 0x7a, 0x10})) {
			t.Errorf("%v gave %v", places, got)
		}
	}
	if got := Colors(context.Background(), ff, Places([]string{plain}, nil)); got != nil {
		t.Errorf("a song without art got %v", got)
	}
	grey := make([]byte, side*side*3)
	for i := range grey {
		grey[i] = byte(i / 3 % 200)
	}
	if got := Telling(grey); got != nil {
		t.Errorf("a black and white picture got %v", got)
	}
}
