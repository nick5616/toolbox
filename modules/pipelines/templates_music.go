package pipelines

import (
	"toolbox/core"
	"toolbox/modules/cabinet"
	"toolbox/modules/horizon"
	"toolbox/modules/jam"
	"toolbox/modules/livingpage"
	"toolbox/modules/loopkit"
	"toolbox/modules/overprint"
	"toolbox/modules/paperwork"
	"toolbox/modules/stems"
	"toolbox/modules/visualizer"
)

// The ready-made music workflows (SPEC "Ready-made workflows"; the full list
// and the five tests are in docs/specs/phase-29-workflows.md). Times in the
// blurbs were measured on a two-core Linux machine, slower than a Mac.
const (
	TplEDMRemix     = "edm-remix"
	TplPopBanger    = "pop-banger"
	TplLivingSong   = "living-song"
	TplEvilTwin     = "evil-twin"
	TplOneSound     = "one-sound-only"
	TplScoreKit     = "score-kit"
	TplGraveyard    = "graveyard-shift"
	TplExplodedView = "exploded-view"
	TplMusicBox     = "music-box-strip"
	TplSlowLetter   = "slow-letter"
	TplSolitaire    = "arrangement-solitaire"
	TplFieldGuide   = "field-guide"
	TplBlindDate    = "blind-date-sleeve"
	TplSameHands    = "same-hands"
	letterToVar     = "for_whom"
	letterNoteVar   = "letter"
)

var musicPacks = []string{"music"}

// musicTemplates are in gallery order: the two starters first.
func musicTemplates() []core.PipelineTemplate {
	return []core.PipelineTemplate{
		edmRemix(), popBanger(), livingSong(), evilTwin(), oneSoundOnly(), scoreKit(), graveyardShift(),
		explodedView(), musicBoxStrip(), slowLetter(), solitaire(), fieldGuide(), blindDate(), sameHands(),
	}
}

// readyStems splits a song, and lets files that are already stems pass through.
func readyStems() tstep {
	o := stems.DefaultOptions()
	o.SkipReady = true
	return tstep{id: "split", typ: stems.ModuleID, opts: o, note: "A whole song is split into parts; files that are already parts pass straight through."}
}

func growStep(change func(*horizon.Options)) tstep {
	o := horizon.DefaultOptions()
	change(&o)
	return tstep{id: "grow", typ: horizon.ModuleID, opts: o, keep: true}
}

func pageStep(id, mode, title string) tstep {
	o := livingpage.DefaultOptions()
	o.Mode, o.Title = mode, title
	return tstep{id: id, typ: livingpage.ModuleID, opts: o, keep: true}
}

func paperStep(id, kind, title string) tstep {
	o := paperwork.DefaultOptions()
	o.Kind, o.Title = kind, title
	return tstep{id: id, typ: paperwork.ModuleID, opts: o, keep: true}
}

func kitStep(kind string) tstep {
	o := loopkit.DefaultOptions()
	o.Kind = kind
	return tstep{id: "kit", typ: loopkit.ModuleID, opts: o, keep: true}
}

func after(s tstep, from string, r ...string) tstep {
	s.from, s.filter = from, roles(r...)
	return s
}

func edmRemix() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Form, o.Finish = "edm", "club" })
	j := jam.DefaultOptions()
	j.Action = "stage"
	return buildTemplate(TplEDMRemix, "EDM remix", "rocket",
		"A song or its stems become a club remix with a build and two drops, then a Jam with four hot cues so you can play it. About 1 minute for a two-minute song with ready stems.",
		musicPacks,
		readyStems(), g,
		after(tstep{id: "stage", typ: jam.ModuleID, opts: j, keep: true}, "grow", "stem", "sheet"),
	)
}

func popBanger() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Form = "pop" })
	v := visualizer.DefaultStepOptions()
	v.PresetID, v.ShowJSON = "golden-hour", ""
	v.Mode, v.Aspect, v.Height, v.FPS = visualizer.ModeFull, "1:1", 720, 30
	v.Stems, v.Words, v.Mood = false, "none", false
	return buildTemplate(TplPopBanger, "Pop banger", "star",
		"A song or its stems become a tight pop cut that opens on the hook, plus a 20-second hook with a moving square cover to post. The window must be open; about 3 minutes.",
		musicPacks,
		readyStems(), g,
		after(tstep{id: "cover", typ: visualizer.ModuleID, opts: v, keep: true}, "grow", "hook"),
	)
}

func livingSong() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Shape, o.Bars = "wave", 48 })
	return buildTemplate(TplLivingSong, "Living song", "infinity",
		"One small web page that plays your sounds and never the same way twice. It works offline and is small enough to email. About 1 minute.",
		musicPacks,
		readyStems(), g,
		after(pageStep("page", "living", "{title}"), "grow", "stem", "sheet"),
	)
}

func evilTwin() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Shape, o.Bars, o.Twin = "rise", 32, true })
	return buildTemplate(TplEvilTwin, "Evil twin", "blend",
		"Your sounds grow into a piece and its upside-down twin, on one page with a slider between them. About 1 minute.",
		musicPacks,
		readyStems(), g,
		after(pageStep("page", "twin", "{title}"), "grow", "mix"),
	)
}

func oneSoundOnly() core.PipelineTemplate {
	kit := kitStep("onesound")
	g := growStep(func(o *horizon.Options) { o.Shape, o.Bars, o.Name = "cliff", 32, "{title}" })
	p := pageStep("page", "toy", "{title}")
	o := p.opts.(livingpage.Options)
	o.Note = "one sound"
	p.opts = o
	return buildTemplate(TplOneSound, "One sound only", "dices",
		"One recording, any sound at all, becomes drums, bass, chords and a lead, a short piece, and a page you can play. About 1 minute.",
		musicPacks,
		kit,
		after(g, "kit", "loop"),
		after(p, "kit", "hit", "loop"),
	)
}

func scoreKit() core.PipelineTemplate {
	return buildTemplate(TplScoreKit, "Score kit", "shield",
		"A theme becomes calm, tense and danger loops that swap on the bar, with a cue sheet and a page to try them: for a game, a tabletop night or a play. Under 1 minute.",
		musicPacks,
		readyStems(), kitStep("layers"),
		after(pageStep("page", "game", "{title}"), "kit", "loop"),
	)
}

func graveyardShift() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Pick, o.Shape, o.Bars = 3, "valley", 32 })
	c := cabinet.DefaultOptions()
	c.Effect, c.Preset, c.Name = "black-hole", "last-train", "{name} (from the far side)"
	return buildTemplate(TplGraveyard, "Graveyard shift", "moon",
		"Give it a heap of old sounds: the three that get on best are dug up into a new piece, heard once from far away, with two postcards saying which came back. About 1 minute; the window must be open.",
		musicPacks,
		g,
		after(tstep{id: "far", typ: cabinet.ModuleID, opts: c, keep: true}, "grow", "mix"),
		after(paperStep("cards", "postcard", "{name}"), "grow", "picture", "sheet", "stem"),
	)
}

func explodedView() core.PipelineTemplate {
	return buildTemplate(TplExplodedView, "Exploded view", "layers",
		"A poster of how a track works: each part drawn bar by bar, where it comes in and leaves, the chords and each part's rhythm. Under 1 minute.",
		musicPacks,
		readyStems(), paperStep("poster", "map", "{name}"),
	)
}

func musicBoxStrip() core.PipelineTemplate {
	return buildTemplate(TplMusicBox, "Music box strip", "music",
		"The tune from your song, ready to print, punch and crank through a 15-note music box. Under 1 minute, then an evening with a hole punch.",
		musicPacks,
		readyStems(), paperStep("strip", "musicbox", "{name}"),
	)
}

func slowLetter() core.PipelineTemplate {
	g := growStep(func(o *horizon.Options) { o.Shape, o.Bars = "rise", 32 })
	p := after(pageStep("page", "slow", "{title}"), "grow", "stem", "sheet")
	p.binds = []core.StepBind{{Option: "/to", Var: letterToVar}, {Option: "/note", Var: letterNoteVar}}
	t := buildTemplate(TplSlowLetter, "Slow letter", "send",
		"A song and a few lines for one person, in a page that opens a little more each day for a week. Send it and wait. About 1 minute.",
		musicPacks,
		readyStems(), g, p,
	)
	t.Pipeline.Params = []core.PipelineParam{
		{Name: letterToVar, Label: "Who is it for?", Type: core.ValueText, Default: "", Choices: []string{}},
		{Name: letterNoteVar, Label: "What should it say?", Type: core.ValueText, Default: "I made this slowly. Open it slowly.", Choices: []string{}},
	}
	return t
}

func solitaire() core.PipelineTemplate {
	return buildTemplate(TplSolitaire, "Arrangement solitaire", "grid-3x3",
		"Your song cut into a numbered card deck with rules, and a table on a page where the row you win is the song you hear. About 1 minute, then scissors.",
		musicPacks,
		readyStems(), kitStep("cells"),
		after(paperStep("deck", "cards", "{title}"), "kit", "loop"),
		after(pageStep("table", "table", "{title}"), "kit", "loop"),
	)
}

func fieldGuide() core.PipelineTemplate {
	return buildTemplate(TplFieldGuide, "Field guide to your sounds", "book-open",
		"A pocket book from one sheet of paper: each sound drawn and named like a creature, with its habits measured. Plus a page where you can hear them. Under 1 minute.",
		musicPacks,
		paperStep("guide", "guide", "{name}"),
		after(pageStep("hear", "toy", "{title}"), "input"),
	)
}

func blindDate() core.PipelineTemplate {
	o := overprint.DefaultOptions()
	o.Mutation = 60
	return buildTemplate(TplBlindDate, "Blind date sleeve", "heart",
		"Two songs that have never met are printed over each other, and come with a record sleeve to fold and hand to one person. If a beat is unsure it waits for you once. About 1 minute, plus your look at the beat.",
		musicPacks,
		readyStems(),
		tstep{id: "print", typ: overprint.ModuleID, opts: o, keep: true},
		after(paperStep("sleeve", "sleeve", "{title}"), "print", "picture", "sheet", "stem"),
	)
}

func sameHands() core.PipelineTemplate {
	o := jam.DefaultOptions()
	o.Moves = "strip-back"
	return buildTemplate(TplSameHands, "Same hands", "hand",
		"The same set of moves (drop out, filter, echo, slam back) played on whatever song you give it. Run it on ten songs and hear one person's hands. The window must be open; under 1 minute.",
		musicPacks,
		readyStems(),
		tstep{id: "replay", typ: jam.ModuleID, opts: o, keep: true},
	)
}
