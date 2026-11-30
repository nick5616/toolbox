package pipelines

import (
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/modules/clipboard"
	"toolbox/modules/compress"
)

// Phase 24: templates built on outside tools. They are offered only while
// their tool is registered (an outside tool exists only once the user adds it).
const (
	TplSessionHighlights = "session-to-highlights"
	chaosModuleID        = "ext-chaos" // outside.ModuleID("chaos")
)

// outsideTemplates are the templates that need an outside tool.
func outsideTemplates() []core.PipelineTemplate {
	t := sessionToHighlights()
	t.Group = core.TemplateGroupCool
	return []core.PipelineTemplate{t, chaosReelsAndFilm()}
}

// sessionToHighlights: a recording lands in the captures folder → CHAOS cuts
// its highlights → each clip fits Discord → a line on the clipboard. The
// watch folder is off and unset: the user picks their captures folder.
func sessionToHighlights() core.PipelineTemplate {
	fit := compress.DefaultOptions() // Discord
	return buildTemplate(TplSessionHighlights, "Session to highlights", "crosshair",
		"When a Counter-Strike recording lands in your captures folder, CHAOS cuts its highlights, each clip is made small enough for Discord, and a line with the count and the best score goes on the clipboard.",
		[]string{},
		tstep{id: "chaos", typ: chaosModuleID, opts: map[string]any{"workers": 1, "subtitles": "off", "moments": true, "gaming": false}, keep: true},
		tstep{id: "fit", typ: compress.ModuleID, opts: fit, filter: roles("clip"), keep: true},
		tstep{id: "say", typ: clipboard.ModuleID, from: "chaos", opts: clipboard.StepOptions{Text: "{clips} highlights, best {top_score}"}, filter: roles("highlights")},
	)
}

// templatesFor lists the built-in templates plus the outside ones whose
// tools are in the step catalogue.
func templatesFor(catalog []core.StepType) []core.PipelineTemplate {
	out := Templates()
	for _, t := range outsideTemplates() {
		ok := true
		for _, s := range t.Pipeline.Steps {
			if strings.HasPrefix(s.Type, "ext-") {
				if !slices.ContainsFunc(catalog, func(st core.StepType) bool { return st.ID == s.Type }) {
					ok = false
				}
			}
		}
		if ok {
			out = append(out, t)
		}
	}
	return out
}
