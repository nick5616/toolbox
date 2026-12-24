package overprint

import (
	"context"
	"strings"

	"toolbox/core/arrange"
	"toolbox/modules/arrangework"
)

// Words come from Transcribe: a transcript already made from a file (found
// through lineage) is used again; otherwise the voices are read in the background
// once their songs have been heard (arrangework/words.go).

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
					if w := arrangework.ReadWords(o.Path); len(w) > 0 {
						out = w
						break
					}
				}
			}
		}
		if len(out) == 0 && m.cfg.Work != nil {
			out, _ = m.cfg.Work.Sung(path)
		}
		cache[path] = out
		return out
	}
}
