package overprint

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"

	"toolbox/core/arrange"
)

// Words come from Transcribe: a transcript already made from a file (found
// through lineage) is used again, and nothing is listened to unasked.

const transcribeID = "transcribe"

// words returns a lookup of a file's transcribed words (nil = none yet).
func (m *Module) words(ctx context.Context) func(path string) []arrange.Word {
	cache := map[string][]arrange.Word{}
	return func(path string) []arrange.Word {
		if w, ok := cache[path]; ok {
			return w
		}
		var out []arrange.Word
		if m.cfg.Lineage != nil {
			made, err := m.cfg.Lineage.OutputsFromInput(ctx, path)
			if err == nil {
				for _, o := range made { // newest first
					if o.ModuleID != transcribeID || !strings.HasSuffix(strings.ToLower(o.Path), ".json") {
						continue
					}
					if w := readWords(o.Path); len(w) > 0 {
						out = w
						break
					}
				}
			}
		}
		cache[path] = out
		return out
	}
}

// readWords reads the word timings of a Transcribe JSON file.
func readWords(path string) []arrange.Word {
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
