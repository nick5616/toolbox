// Package pcm keeps sounds as raw 48 kHz 16-bit little-endian interleaved PCM,
// so the window can read any piece of any song with a byte range instead of
// holding whole songs decoded. Each file is decoded once by FFmpeg.
package pcm

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/proc"
)

// SampleRate of every file here.
const SampleRate = 48000

// DefaultBudget is what the folder may hold before the least recently used go.
const DefaultBudget int64 = 8 << 30

// File is one sound, ready to be read.
type File struct {
	Path     string `json:"path"`
	Frames   int64  `json:"frames"`
	Channels int    `json:"channels"` // 1 or 2, interleaved
}

// Cache is the folder of decoded sounds.
type Cache struct {
	Dir    string
	Budget int64
	// FFmpeg finds the program.
	FFmpeg func(ctx context.Context) (string, error)

	mu    sync.Mutex
	busy  map[string]*job
	used  map[string]bool // handed out by this run: never removed
	slots chan struct{}
}

type job struct {
	done    chan struct{}
	file    File
	err     error
	waiters int
	cancel  context.CancelFunc
}

// New makes a cache that decodes a few files at a time.
func New(dir string, ffmpeg func(context.Context) (string, error)) *Cache {
	return &Cache{Dir: dir, Budget: DefaultBudget, FFmpeg: ffmpeg, busy: map[string]*job{}, used: map[string]bool{}, slots: make(chan struct{}, 3)}
}

func key(path string, fi os.FileInfo) string {
	h := sha256.Sum256([]byte(path + "\x00" + strconv.FormatInt(fi.Size(), 10) + "\x00" + strconv.FormatInt(fi.ModTime().UnixNano(), 10)))
	return hex.EncodeToString(h[:16])
}

func (c *Cache) lookup(k string) (File, bool) {
	for ch := 1; ch <= 2; ch++ {
		p := filepath.Join(c.Dir, fmt.Sprintf("%s-%d.pcm", k, ch))
		if fi, err := os.Stat(p); err == nil && fi.Size() > 0 {
			now := time.Now()
			_ = os.Chtimes(p, now, now)
			return File{Path: p, Frames: fi.Size() / int64(2*ch), Channels: ch}, true
		}
	}
	return File{}, false
}

func unreadable(path string, err error) error {
	return core.Errorf(core.CodeToolFailed, "Couldn't read the sound in %s", filepath.Base(path)).WithCause(err)
}

// Prepare decodes path unless that was done before. Callers asking for the same
// file share one decode, which stops when the last of them gives up.
func (c *Cache) Prepare(ctx context.Context, path string) (File, error) {
	fi, err := os.Stat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return File{}, unreadable(path, err)
	}
	k := key(path, fi)
	c.mu.Lock()
	if f, ok := c.lookup(k); ok {
		c.used[f.Path] = true
		c.mu.Unlock()
		return f, nil
	}
	j := c.busy[k]
	if j == nil {
		run, cancel := context.WithCancel(context.WithoutCancel(ctx))
		j = &job{done: make(chan struct{}), cancel: cancel}
		c.busy[k] = j
		go c.run(run, j, k, path)
	}
	j.waiters++
	c.mu.Unlock()
	select {
	case <-j.done:
		return j.file, j.err
	case <-ctx.Done():
		c.mu.Lock()
		j.waiters--
		last := j.waiters == 0
		if last {
			j.cancel()
			if c.busy[k] == j {
				delete(c.busy, k)
			}
		}
		c.mu.Unlock()
		if last {
			<-j.done // nothing of ours is still writing
		}
		return File{}, ctx.Err()
	}
}

func (c *Cache) run(ctx context.Context, j *job, k, path string) {
	defer j.cancel()
	var f File
	var err error
	select {
	case c.slots <- struct{}{}:
		f, err = c.decode(ctx, k, path)
		<-c.slots
	case <-ctx.Done():
		err = ctx.Err()
	}
	c.mu.Lock()
	if err == nil {
		c.used[f.Path] = true
		c.trim()
	}
	j.file, j.err = f, err
	if c.busy[k] == j {
		delete(c.busy, k)
	}
	c.mu.Unlock()
	close(j.done)
}

func (c *Cache) decode(ctx context.Context, k, path string) (File, error) {
	if c.FFmpeg == nil {
		return File{}, core.ErrDependencyMissing("ffmpeg", "")
	}
	ffmpeg, err := c.FFmpeg(ctx)
	if err != nil {
		return File{}, err
	}
	if err := os.MkdirAll(c.Dir, 0o755); err != nil {
		return File{}, fmt.Errorf("create sound cache: %w", err)
	}
	tmp, err := os.MkdirTemp(c.Dir, "tmp-")
	if err != nil {
		return File{}, fmt.Errorf("create sound cache: %w", err)
	}
	defer os.RemoveAll(tmp)
	wav := filepath.Join(tmp, "a.wav")
	// "file:" so a name is never read as a protocol or an option.
	_, err = proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{
		"-v", "error", "-nostdin", "-i", "file:" + path, "-map", "0:a:0",
		"-af", "aformat=sample_fmts=s16:sample_rates=48000:channel_layouts=mono|stereo",
		"-c:a", "pcm_s16le", "-f", "wav", "file:" + wav,
	}})
	if ctx.Err() != nil {
		return File{}, ctx.Err()
	}
	if err != nil {
		return File{}, unreadable(path, err)
	}
	raw := filepath.Join(tmp, "a.pcm")
	ch, n, err := strip(wav, raw)
	if err != nil {
		return File{}, unreadable(path, err)
	}
	out := filepath.Join(c.Dir, fmt.Sprintf("%s-%d.pcm", k, ch))
	if err := os.Rename(raw, out); err != nil {
		return File{}, fmt.Errorf("keep decoded sound: %w", err)
	}
	return File{Path: out, Frames: n / int64(2*ch), Channels: ch}, nil
}

// strip copies a WAV file's samples to out, returning the channels and bytes.
func strip(wav, out string) (int, int64, error) {
	in, err := os.Open(wav)
	if err != nil {
		return 0, 0, err
	}
	defer in.Close()
	var head [12]byte
	if _, err := io.ReadFull(in, head[:]); err != nil {
		return 0, 0, err
	}
	ch := 0
	for {
		var h [8]byte
		if _, err := io.ReadFull(in, h[:]); err != nil {
			return 0, 0, errors.New("no sound in it")
		}
		size := int64(binary.LittleEndian.Uint32(h[4:]))
		switch string(h[:4]) {
		case "fmt ":
			b := make([]byte, size+size%2)
			if _, err := io.ReadFull(in, b); err != nil || len(b) < 4 {
				return 0, 0, errors.New("bad header")
			}
			ch = int(binary.LittleEndian.Uint16(b[2:]))
		case "data":
			if ch < 1 || ch > 2 {
				return 0, 0, errors.New("bad header")
			}
			f, err := os.Create(out)
			if err != nil {
				return 0, 0, err
			}
			// to the end of the file: the size field is only 32 bits
			n, err := io.Copy(f, in)
			if cerr := f.Close(); err == nil {
				err = cerr
			}
			if err == nil && n < int64(2*ch) {
				err = errors.New("no sound in it")
			}
			return ch, n - n%int64(2*ch), err
		default:
			if _, err := in.Seek(size+size%2, io.SeekCurrent); err != nil {
				return 0, 0, err
			}
		}
	}
}

// trim removes the least recently used files over budget. c.mu is held.
func (c *Cache) trim() {
	entries, err := os.ReadDir(c.Dir)
	if err != nil {
		return
	}
	type old struct {
		path string
		size int64
		at   time.Time
	}
	var list []old
	var total int64
	for _, e := range entries {
		fi, err := e.Info()
		if err != nil || e.IsDir() || !strings.HasSuffix(e.Name(), ".pcm") {
			continue
		}
		total += fi.Size()
		list = append(list, old{filepath.Join(c.Dir, e.Name()), fi.Size(), fi.ModTime()})
	}
	sort.Slice(list, func(i, j int) bool { return list[i].at.Before(list[j].at) })
	for _, f := range list {
		if total <= c.Budget {
			return
		}
		if !c.used[f.path] && os.Remove(f.path) == nil {
			total -= f.size
		}
	}
}
