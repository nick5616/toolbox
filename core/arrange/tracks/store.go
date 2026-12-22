// Package tracks is how Go code reads what arrange.prepare heard: file keys,
// the cache under cache/arrange/<key>/, and questions about a Track (the chord
// at a bar, where the singer breathes, where a bar falls in milliseconds).
//
// Bars here are a track's own bars: bar 0 starts at its first downbeat.
package tracks

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"toolbox/core/arrange"
)

// Version is the track.json format arrange.prepare writes.
const Version = 1

// The cache is trimmed at start: files unused for MaxAge, then the least
// recently used until it is under MaxBytes.
const (
	MaxAge   = 30 * 24 * time.Hour
	MaxBytes = int64(10) << 30
)

const sample = 64 << 10

// FileKey identifies a file by what is in it (its size and five 64 KB samples),
// so a moved, renamed or copied sound keeps everything prepared for it.
func FileKey(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
	}
	if fi.IsDir() {
		return "", fmt.Errorf("%s is a folder", filepath.Base(path))
	}
	size := fi.Size()
	h := sha1.New()
	fmt.Fprintf(h, "%d|", size)
	offsets := []int64{0}
	if size > sample {
		for i := int64(1); i <= 4; i++ {
			offsets = append(offsets, (size-sample)*i/4)
		}
	}
	buf := make([]byte, sample)
	for _, off := range offsets {
		n, err := f.ReadAt(buf, off)
		if err != nil && !errors.Is(err, io.EOF) {
			return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
		}
		h.Write(buf[:n])
	}
	return hex.EncodeToString(h.Sum(nil)[:10]), nil
}

// Store is the cache of prepared tracks. It is safe for concurrent use.
type Store struct {
	Dir string // <support>/cache/arrange

	mu   sync.Mutex
	mem  map[string]memo
	keys map[string]keyed
}

type memo struct {
	mod   time.Time
	size  int64
	track *arrange.Track
}

type keyed struct {
	mod  time.Time
	size int64
	key  string
}

// NewStore reads and writes under dir.
func NewStore(dir string) *Store { return &Store{Dir: dir} }

// Key is FileKey, remembered while the file's size and time don't change.
func (s *Store) Key(path string) (string, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("reading %s: %w", filepath.Base(path), err)
	}
	s.mu.Lock()
	k, ok := s.keys[path]
	s.mu.Unlock()
	if ok && k.size == fi.Size() && k.mod.Equal(fi.ModTime()) {
		return k.key, nil
	}
	key, err := FileKey(path)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	if s.keys == nil {
		s.keys = map[string]keyed{}
	}
	s.keys[path] = keyed{fi.ModTime(), fi.Size(), key}
	s.mu.Unlock()
	return key, nil
}

// KeyDir is where everything made from one file is kept (track.json, and the
// bloom/ and warp/ folders of other packages).
func (s *Store) KeyDir(key string) string { return filepath.Join(s.Dir, key) }

// TrackPath is the track.json of a key.
func (s *Store) TrackPath(key string) string { return filepath.Join(s.Dir, key, "track.json") }

// Track returns the prepared track of the file at path, or nil (and no error)
// when it hasn't been prepared.
func (s *Store) Track(path string) (*arrange.Track, error) {
	key, err := s.Key(path)
	if err != nil {
		return nil, err
	}
	return s.ByKey(key)
}

// ByKey is Track for a key already known. The result is shared: don't change it.
func (s *Store) ByKey(key string) (*arrange.Track, error) {
	p := s.TrackPath(key)
	fi, err := os.Stat(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading a prepared sound: %w", err)
	}
	s.touch(key)
	s.mu.Lock()
	m, ok := s.mem[key]
	s.mu.Unlock()
	if ok && m.size == fi.Size() && m.mod.Equal(fi.ModTime()) {
		return m.track, nil
	}
	t, err := Load(p)
	if err != nil || t == nil {
		return nil, err
	}
	s.mu.Lock()
	if s.mem == nil || len(s.mem) > 256 {
		s.mem = map[string]memo{}
	}
	s.mem[key] = memo{fi.ModTime(), fi.Size(), t}
	s.mu.Unlock()
	return t, nil
}

// touch marks a key as used: the folder's time is what Prune goes by.
func (s *Store) touch(key string) {
	now := time.Now()
	_ = os.Chtimes(s.KeyDir(key), now, now) // best effort
}

// Load reads one track.json. A damaged or older-format file reads as nil
// (not prepared), so it is simply made again.
func Load(path string) (*arrange.Track, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading a prepared sound: %w", err)
	}
	var t arrange.Track
	if json.Unmarshal(b, &t) != nil || t.Version != Version {
		return nil, nil
	}
	return &t, nil
}

// Prune deletes key folders unused for maxAge, then the least recently used
// until the cache is under maxBytes.
func (s *Store) Prune(maxAge time.Duration, maxBytes int64) {
	entries, err := os.ReadDir(s.Dir)
	if err != nil {
		return
	}
	type dir struct {
		path string
		used time.Time
		size int64
	}
	var dirs []dir
	var total int64
	for _, e := range entries {
		info, err := e.Info()
		if err != nil {
			continue
		}
		d := dir{path: filepath.Join(s.Dir, e.Name()), used: info.ModTime()}
		_ = filepath.WalkDir(d.path, func(_ string, x fs.DirEntry, err error) error {
			if err != nil || x.IsDir() {
				return nil
			}
			if fi, err := x.Info(); err == nil {
				d.size += fi.Size()
				if fi.ModTime().After(d.used) {
					d.used = fi.ModTime()
				}
			}
			return nil
		})
		dirs = append(dirs, d)
		total += d.size
	}
	sort.Slice(dirs, func(i, j int) bool { return dirs[i].used.Before(dirs[j].used) })
	for _, d := range dirs {
		if time.Since(d.used) <= maxAge && total <= maxBytes {
			continue
		}
		if os.RemoveAll(d.path) == nil {
			total -= d.size
		}
	}
}
