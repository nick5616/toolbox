package pcm

import (
	"context"
	"encoding/binary"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func cache(t *testing.T) *Cache {
	p, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	return New(t.TempDir(), func(context.Context) (string, error) { return p, nil })
}

func wav(t *testing.T, ch, frames int) string {
	b := []byte("RIFF\x00\x00\x00\x00WAVEfmt ")
	le := binary.LittleEndian
	b = le.AppendUint32(b, 16)
	b = le.AppendUint16(b, 1)
	b = le.AppendUint16(b, uint16(ch))
	b = le.AppendUint32(b, 48000)
	b = le.AppendUint32(b, uint32(48000*2*ch))
	b = le.AppendUint16(b, uint16(2*ch))
	b = le.AppendUint16(b, 16)
	b = append(b, "data"...)
	b = le.AppendUint32(b, uint32(frames*ch*2))
	for i := range frames * ch {
		b = le.AppendUint16(b, uint16(int16(i%30000)))
	}
	p := filepath.Join(t.TempDir(), "a.wav")
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestPrepareKeepsSamplesAndChannels(t *testing.T) {
	c := cache(t)
	for _, ch := range []int{1, 2} {
		src := wav(t, ch, 1000)
		var wg sync.WaitGroup
		for range 4 {
			wg.Go(func() {
				f, err := c.Prepare(t.Context(), src)
				if err != nil || f.Channels != ch || f.Frames != 1000 {
					t.Errorf("%+v %v", f, err)
					return
				}
				data, _ := os.ReadFile(f.Path)
				if len(data) != 2000*ch || int16(binary.LittleEndian.Uint16(data[200:])) != 100 {
					t.Errorf("bad samples (%d bytes)", len(data))
				}
			})
		}
		wg.Wait()
	}
}

func TestPrepareFails(t *testing.T) {
	c := cache(t)
	bad := filepath.Join(t.TempDir(), "bad.mp3")
	_ = os.WriteFile(bad, []byte("not sound"), 0o600)
	if _, err := c.Prepare(t.Context(), bad); err == nil {
		t.Error("read nonsense")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.Prepare(ctx, wav(t, 2, 100)); err == nil {
		t.Error("ignored cancel")
	}
}

func TestBudgetRemovesOldestNotInUse(t *testing.T) {
	c := cache(t)
	c.Budget = 9000
	stale := filepath.Join(c.Dir, "stale-2.pcm")
	_ = os.WriteFile(stale, make([]byte, 8000), 0o600)
	_ = os.Chtimes(stale, time.Unix(0, 0), time.Unix(0, 0))
	a, err := c.Prepare(t.Context(), wav(t, 2, 1000))
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.Prepare(t.Context(), wav(t, 2, 1500))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); err == nil {
		t.Error("the old one stayed")
	}
	for _, p := range []string{a.Path, b.Path} {
		if _, err := os.Stat(p); err != nil {
			t.Error("removed one in use")
		}
	}
}
