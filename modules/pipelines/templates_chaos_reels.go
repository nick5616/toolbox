package pipelines

import (
	"toolbox/core"
	"toolbox/modules/editstudio"
)

// TplChaosReels: a folder of recordings → CHAOS → Local Chat reads the mood
// of every highlight and plans a flow → two vertical reels and a full-length
// video, cut in that order (Phase 24, asked for on 2026-11-30).
const TplChaosReels = "chaos-reels-and-film"

const (
	chaosMoodPrompt = `You are the editor of a Counter-Strike highlight video. Below is a list of highlight clips, one block per clip: its file name, score, kind (kill, funny, conversation), tags, the recording it came from, and anything said during it.

1. Read the mood of every clip: hype, clutch, funny, banter, tense, frustrated or chill. Use the tags (headshot, multi-kill, smoke, laughter, yelling, team_hype, enemy_rage…) and what was said. Give each clip one mood and one short reason.
2. Plan a flow for a full-length video that uses every clip once: open with something strong, build up, put the biggest moments near the end, and let funny or chill clips give the viewer a breather between intense ones. Explain the arc in two or three sentences.
3. Pick two short reels for social media, 3 to 6 clips each, under a minute: one for the best plays, one for the funniest moments (or a second batch of plays when there aren't funny ones). Give each a short title.

Write Markdown with these sections: "Moods" (a table: clip file name, mood, reason), "Flow" (the arc, then the full video's clips as a numbered list of exact file names), "Reel 1" and "Reel 2" (a title, then a numbered list of exact file names). Always copy file names exactly as written.

{file}`

	chaosPlanPrompt = `Below is an editor's plan for a highlight video. Copy out exactly what it says, using the clip file names exactly as written (with their extension), separated by commas, in the plan's order.

{file}`
)

func chaosReelsAndFilm() core.PipelineTemplate {
	mood := DefaultChat()
	mood.Mode, mood.Prompt, mood.OutputName, mood.Format, mood.Temperature = ChatWrite, chaosMoodPrompt, "{pipeline} {date} mood and flow", FormatMD, 0.4
	plan := DefaultChat()
	plan.Mode, plan.Prompt, plan.Temperature = ChatExtract, chaosPlanPrompt, 0
	plan.Fields = []ChatField{
		{Name: "full_order", Label: "Every clip of the full video, in the plan's order (file names, comma separated)", Type: "text"},
		{Name: "reel_1", Label: "Reel 1's clips in order (file names, comma separated)", Type: "text"},
		{Name: "reel_1_title", Label: "Reel 1's title", Type: "text"},
		{Name: "reel_2", Label: "Reel 2's clips in order (file names, comma separated)", Type: "text"},
		{Name: "reel_2_title", Label: "Reel 2's title", Type: "text"},
	}

	full := editstudio.DefaultAssembleRequest()
	full.Aspect, full.Fit, full.Transition, full.TransitionMs = "16:9", "fit", "crossfade", 400
	full.Order, full.Name = "{full_order}", "{pipeline} {date} full video"
	reel := func(n string) editstudio.AssembleRequest {
		r := editstudio.DefaultAssembleRequest()
		r.Aspect, r.Fit = "9:16", "fit-blur"
		r.Order, r.Title, r.Name = "{reel_"+n+"}", "{reel_"+n+"_title}", "{pipeline} {date} reel "+n
		return r
	}

	t := buildTemplate(TplChaosReels, "CHAOS session to reels and a full video", "clapperboard",
		"Point it at a folder of Counter-Strike recordings: CHAOS cuts the highlights, Local Chat reads the mood of every clip and plans a flow, then the Video Editor cuts two vertical reels and a full-length video in that order.",
		[]string{"chat"},
		tstep{id: "chaos", typ: chaosModuleID, opts: map[string]any{"workers": 1, "subtitles": "off", "moments": true, "gaming": false}, keep: true},
		tstep{id: "mood", typ: TypeChat, from: "chaos", opts: mood, filter: roles("highlights"), keep: true, label: "Mood and flow"},
		tstep{id: "plan", typ: TypeChat, from: "mood", opts: plan, label: "Clip order"},
		tstep{id: "full", typ: stVideoStudio, from: "chaos", opts: full, filter: roles("clip"), keep: true, label: "Full-length video"},
		tstep{id: "reel1", typ: stVideoStudio, from: "chaos", opts: reel("1"), filter: roles("clip"), keep: true, label: "Reel 1"},
		tstep{id: "reel2", typ: stVideoStudio, from: "chaos", opts: reel("2"), filter: roles("clip"), keep: true, label: "Reel 2"},
	)
	t.Group = core.TemplateGroupCool
	return t
}
