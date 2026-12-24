package arrangework

// The words of a voice, by speech to text, kept beside what else is known of
// the file. A module of its own, one voice at a time, so that it never holds up
// anything she is waiting for.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/sidecar"
)

// WordsModuleID is the hidden module that reads the words of voices.
const WordsModuleID = "words-work"

const (
	wordsFile = "words.json"
	// the small Whisper model, in the folder the Transcribe tool keeps it in
	wordsRepo   = "Systran/faster-whisper-small"
	wordsPreset = "small"
)

type sung struct {
	Language string         `json:"language"`
	Words    []arrange.Word `json:"words"`
}

// Words is the module.
type Words struct{ m *Module }

// NewWords builds it beside the work module.
func NewWords(m *Module) *Words { return &Words{m: m} }

// Descriptor implements core.Module.
func (w *Words) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: WordsModuleID, Name: "Words", Icon: "captions", Category: core.CategoryAudio,
		Tagline: "Reads the words of the voices in your songs", Status: core.StatusReady,
		Accepts: core.Accepts{Any: true}, Hidden: true, Quiet: true, NotAStep: true, Beside: true, SplitInputs: true, MaxConcurrent: 1, Order: 999,
	}
}

// Validate implements core.Module.
func (w *Words) Validate(inputs []string, _ json.RawMessage) error {
	for _, p := range inputs {
		if !filepath.IsAbs(p) {
			return core.ValidationError("Files must have absolute paths", nil)
		}
	}
	return nil
}

// Run implements core.Module.
func (w *Words) Run(ctx context.Context, job *core.JobContext) error {
	if len(job.Inputs) == 0 {
		return core.ValidationError("Choose a sound first", nil)
	}
	path := job.Inputs[0]
	job.SetTitle("Reading the words of " + filepath.Base(path))
	if _, ok := w.m.Sung(path); ok {
		return nil
	}
	if _, err := job.Tool(sidecar.DepID); err != nil {
		return err
	}
	key, err := w.m.Tracks().Key(path)
	if err != nil {
		return core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(path)).WithCause(err)
	}
	if err := os.MkdirAll(job.TempDir, 0o755); err != nil {
		return fmt.Errorf("make a scratch folder: %w", err)
	}
	raw, err := w.m.Cfg.Engine.Call(ctx, "transcribe.run", map[string]any{
		"input": path, "outputDir": job.TempDir, "baseName": "words", "model": wordsRepo,
		"modelDir": filepath.Join(w.m.Cfg.ModelsDir, "whisper", wordsPreset),
		"language": nil, "task": "transcribe", "formats": []string{"json"}, "vad": true, "singing": true,
	}, func(e sidecar.Event) {
		if e.Kind == "progress" {
			job.Progress(e.Pct, e.Msg)
		}
	})
	if err != nil {
		return err
	}
	var res struct {
		Language string   `json:"language"`
		Outputs  []string `json:"outputs"`
	}
	if err := json.Unmarshal(raw, &res); err != nil || len(res.Outputs) == 0 {
		return core.Errorf(core.CodeInternal, "The AI engine returned an unreadable result").WithCause(err)
	}
	t, _ := w.m.Tracks().ByKey(key)
	got := sung{Language: res.Language, Words: heardOnly(ReadWords(res.Outputs[0]), t)}
	b, err := json.Marshal(got)
	if err != nil {
		return fmt.Errorf("encode the words: %w", err)
	}
	dir := w.m.Tracks().KeyDir(key)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("make the sound cache: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, wordsFile), b, 0o644); err != nil {
		return fmt.Errorf("keep the words: %w", err)
	}
	return job.SetResult(map[string]int{"words": len(got.Words)})
}

// heardOnly drops words where nothing is sung: over silence and bleed the model
// makes sentences up. A track nobody has listened to keeps them all.
func heardOnly(words []arrange.Word, t *arrange.Track) []arrange.Word {
	out := []arrange.Word{}
	for _, w := range words {
		if t == nil || len(t.Phrases) == 0 || slices.ContainsFunc(t.Phrases, func(p arrange.Phrase) bool {
			return w.EndMs > p.StartMs-250 && w.StartMs < p.EndMs+250
		}) {
			out = append(out, w)
		}
	}
	return out
}

// ReadWords reads the word timings of a Transcribe JSON file.
func ReadWords(path string) []arrange.Word {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var doc struct {
		Segments []struct {
			Words []struct {
				Start float64 `json:"start"`
				End   float64 `json:"end"`
				Word  string  `json:"word"`
			} `json:"words"`
		} `json:"segments"`
	}
	if json.Unmarshal(raw, &doc) != nil {
		return nil
	}
	var out []arrange.Word
	for _, s := range doc.Segments {
		for _, w := range s.Words {
			if t := strings.TrimSpace(w.Word); t != "" && w.End >= w.Start {
				out = append(out, arrange.Word{Text: t, StartMs: w.Start * 1000, EndMs: w.End * 1000})
			}
		}
	}
	slices.SortStableFunc(out, func(a, b arrange.Word) int {
		switch {
		case a.StartMs < b.StartMs:
			return -1
		case a.StartMs > b.StartMs:
			return 1
		}
		return 0
	})
	return out
}

// Sung is what a file sings; ok says it has been read, even when there was
// nothing to read.
func (m *Module) Sung(path string) (words []arrange.Word, ok bool) {
	key, err := m.Tracks().Key(path)
	if err != nil {
		return nil, false
	}
	b, err := os.ReadFile(filepath.Join(m.Tracks().KeyDir(key), wordsFile))
	if err != nil {
		return nil, false
	}
	var s sung
	if json.Unmarshal(b, &s) != nil {
		return nil, false
	}
	return s.Words, true
}

// HearWords queues reading the words of files, one job each.
func (m *Module) HearWords(paths []string) ([]core.Job, error) {
	var inputs []string
	for _, p := range paths {
		if _, err := os.Stat(p); err == nil && !slices.Contains(inputs, p) {
			inputs = append(inputs, p)
		} else if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("look at the voice: %w", err)
		}
	}
	if len(inputs) == 0 || m.Cfg.Jobs == nil {
		return []core.Job{}, nil
	}
	return m.Cfg.Jobs.Submit(context.Background(), WordsModuleID, inputs, "{}")
}
