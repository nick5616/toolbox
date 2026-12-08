package pipelines

import (
	"toolbox/core"
	"toolbox/modules/glam"
)

// Phase 25: Glam.
const TplGlamPartyPack = "glam-party-pack"

// glamPartyPack: photos → each in a different mixed look (Kawaii, Moods and
// Y2K) → one zip. The run parameter "collections" (comma-separated ids)
// changes which collections the looks are mixed from; the Glam step reads it
// as {collections}.
func glamPartyPack() core.PipelineTemplate {
	st := glam.DefaultStepOptions()
	st.Mix, st.MixCollections = true, []string{"kawaii", "moods", "y2k"}
	t := buildTemplate(TplGlamPartyPack, "Glam party pack", "sparkles",
		"Give every photo its own cute look, mixed from Kawaii, Moods and Y2K, and get them all in one zip.",
		[]string{"glam"},
		tstep{id: "glam", typ: glam.ModuleID, opts: st},
		tstep{id: "zip", typ: TypeZip, opts: ZipStep{Together: true, Name: "{pipeline} {date}"}, filter: roles(glam.RoleGlammed), keep: true},
	)
	t.Pipeline.Params = []core.PipelineParam{
		{Name: glam.CollectionsVar, Label: "Collections", Type: core.ValueText, Default: "kawaii, moods, y2k", Choices: []string{}},
	}
	return t
}
