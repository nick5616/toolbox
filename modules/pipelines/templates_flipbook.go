package pipelines

import (
	"toolbox/core"
	"toolbox/modules/compress"
	"toolbox/modules/flipbook"
)

// Phase 22: Flipbook.
const TplPhotoStopMotion = "photo-stop-motion"

// photoStopMotion: photos → a stop-motion MP4 (12 fps, each photo held 2
// ticks, played 3 times) → under Discord's limit.
func photoStopMotion() core.PipelineTemplate {
	st := flipbook.DefaultStepOptions()
	st.FPS, st.Hold, st.Loops, st.Format = 12, 2, 3, flipbook.FormatMP4
	cmp := compress.DefaultOptions()
	cmp.TargetID = "discord"
	return buildTemplate(TplPhotoStopMotion, "Photo stop-motion", "book-open",
		"Turn a folder of photos into a looping stop-motion video, then make it small enough to post in Discord.",
		[]string{"media"},
		tstep{id: "anim", typ: flipbook.ModuleID, opts: st, keep: true},
		tstep{id: "small", typ: compress.ModuleID, opts: cmp, filter: roles("video"), keep: true},
	)
}
