// Package bloom holds a sound's Bloom stages (SPEC "Bloom"): where they are
// cached, how the engine grows them, and how the renderer reads them. The
// audio work is the engine's arrange.bloom handler.
package bloom

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/sidecar"
)

// Version is the stage format; older caches are grown again.
const Version = 1

// Method is the engine handler.
const Method = "arrange.bloom"

// Take is one seeded variant of a stage.
type Take struct {
	// File is exactly as long as the source. Tail ("" = none) is what rings on
	// after it: the renderer places it at the end of each pass.
	File    string  `json:"file"`
	Tail    string  `json:"tail"`
	TailSec float64 `json:"tailSec"`
	GainDB  float64 `json:"gainDb"`
	// Corr is how alike the take is to the source (-1..1); crossfades use it.
	Corr float64 `json:"corr"`
}

// Set is every stage grown for one file. File paths are absolute once loaded.
// The stage "bloom" has no entry: it is the source itself.
type Set struct {
	Version    int                      `json:"version"`
	SampleRate int                      `json:"sampleRate"`
	Frames     int                      `json:"frames"`
	DurationMs float64                  `json:"durationMs"`
	BPM        float64                  `json:"bpm"`
	Loop       bool                     `json:"loop"`
	Sustained  bool                     `json:"sustained"`
	Seed       int64                    `json:"seed"`
	Stages     map[arrange.Stage][]Take `json:"stages"`
}

// Takes returns a stage's variants (nil when it hasn't been grown).
func (s *Set) Takes(stage arrange.Stage) []Take {
	if s == nil {
		return nil
	}
	return s.Stages[stage]
}

// Options is what the engine should know about the sound. Zero values let it
// find out for itself.
type Options struct {
	BPM     float64         `json:"bpm"`
	FirstMs float64         `json:"firstMs"`
	Role    arrange.Role    `json:"role"`
	HitsMs  []float64       `json:"hitsMs,omitempty"`
	HitsAmt []float32       `json:"hitsAmt,omitempty"`
	Notes   []arrange.Note  `json:"notes,omitempty"`
	Seed    int64           `json:"seed"`
	Stages  []arrange.Stage `json:"stages,omitempty"`
	// Variants is how many takes of each stage (0 = 3, or 1 for sounds over 45 s).
	Variants int `json:"variants,omitempty"`
}

// FromTrack takes the grid, hits and notes from a prepared track.
func FromTrack(t *arrange.Track, role arrange.Role) Options {
	o := Options{Role: role, Seed: 1}
	if t != nil {
		o.BPM, o.FirstMs = t.Grid.BPM, t.Grid.FirstMs
		o.HitsMs, o.HitsAmt, o.Notes = t.HitsMs, t.HitsAmt, t.Notes
	}
	return o
}

// PreparedTrack reads what arrange.prepare cached for a file
// (<cacheDir>/<file key>/track.json); nil when there is none.
func PreparedTrack(cacheDir, path string) *arrange.Track {
	key, err := tracks.FileKey(path)
	if err != nil {
		return nil
	}
	b, err := os.ReadFile(filepath.Join(cacheDir, key, "track.json"))
	if err != nil {
		return nil
	}
	var t arrange.Track
	if json.Unmarshal(b, &t) != nil {
		return nil
	}
	return &t
}

// Dir is where a file's stages are cached: <cacheDir>/<file key>/bloom.
func Dir(cacheDir, path string) (string, error) {
	key, err := tracks.FileKey(path)
	if err != nil {
		return "", err
	}
	return filepath.Join(cacheDir, key, "bloom"), nil
}

const requestFile = "request.sha"

func requestHash(o Options) string {
	b, _ := json.Marshal(o)
	h := sha1.Sum(b)
	return hex.EncodeToString(h[:])
}

// Load returns a file's cached stages, or nil when none are complete.
func Load(cacheDir, path string) (*Set, error) {
	dir, err := Dir(cacheDir, path)
	if err != nil {
		return nil, err
	}
	return LoadDir(dir)
}

// LoadDir reads a stage folder; nil (and no error) when it isn't complete.
func LoadDir(dir string) (*Set, error) {
	b, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read bloom stages: %w", err)
	}
	var s Set
	if json.Unmarshal(b, &s) != nil || s.Version != Version {
		return nil, nil
	}
	for stage, takes := range s.Stages {
		for i := range takes {
			t := &takes[i]
			t.File = filepath.Join(dir, filepath.Base(t.File))
			if t.Tail != "" {
				t.Tail = filepath.Join(dir, filepath.Base(t.Tail))
			}
			if !isFile(t.File) || (t.Tail != "" && !isFile(t.Tail)) {
				return nil, nil
			}
		}
		s.Stages[stage] = takes
	}
	return &s, nil
}

func isFile(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && fi.Mode().IsRegular()
}

// Grow returns a file's stages, asking the engine to make them when they aren't
// cached for these options. ffmpeg may be "" (WAV, FLAC, OGG and MP3 still read).
func Grow(ctx context.Context, engine sidecar.Caller, cacheDir, ffmpeg, path string, o Options, onEvent func(sidecar.Event)) (*Set, error) {
	dir, err := Dir(cacheDir, path)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "This file doesn't exist any more").WithHint(path)
	}
	want := requestHash(o)
	if have, err := os.ReadFile(filepath.Join(dir, requestFile)); err == nil && string(have) == want {
		if s, err := LoadDir(dir); err == nil && s != nil {
			return s, nil
		}
	}
	if engine == nil {
		return nil, core.Errorf(core.CodeInternal, "The AI engine isn't available")
	}
	// Grown aside and swapped in whole, so a cancelled run leaves the old ones.
	if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
		return nil, fmt.Errorf("create bloom cache: %w", err)
	}
	tmp, err := os.MkdirTemp(filepath.Dir(dir), "bloom-*")
	if err != nil {
		return nil, fmt.Errorf("create bloom cache: %w", err)
	}
	defer os.RemoveAll(tmp)
	params := struct {
		Input     string `json:"input"`
		OutputDir string `json:"outputDir"`
		FFmpeg    string `json:"ffmpeg,omitempty"`
		Options
	}{path, tmp, ffmpeg, o}
	if _, err := engine.Call(ctx, Method, params, onEvent); err != nil {
		return nil, fmt.Errorf("grow stages of %s: %w", filepath.Base(path), err)
	}
	if err := os.WriteFile(filepath.Join(tmp, requestFile), []byte(want), 0o644); err != nil {
		return nil, fmt.Errorf("save bloom stages: %w", err)
	}
	if err := os.RemoveAll(dir); err != nil {
		return nil, fmt.Errorf("replace bloom stages: %w", err)
	}
	if err := os.Rename(tmp, dir); err != nil {
		return nil, fmt.Errorf("save bloom stages: %w", err)
	}
	s, err := LoadDir(dir)
	if err == nil && s == nil {
		return nil, core.Errorf(core.CodeInternal, "The engine didn't write the stages")
	}
	return s, err
}
