package pipelines

import (
	"toolbox/core"
	"toolbox/modules/archiver"
	"toolbox/modules/flipbook"
	"toolbox/modules/notes"
	"toolbox/modules/recall"
	"toolbox/modules/transcribe"
	"toolbox/modules/workbench"
)

// Phase 28 Part B (SPEC §B2.9): the second brain's pipelines. Every schedule
// ships off.
const (
	TplInboxZero        = "inbox-zero"
	TplVoiceMemoToNote  = "voice-memo-to-note"
	TplArchiveWhatIRead = "archive-what-i-read"
	TplWeeklyReview     = "weekly-review"
	TplProgressTimelaps = "progress-timelapse"
)

// everyDay lists all seven days for a schedule.
func everyDay() []int { return []int{0, 1, 2, 3, 4, 5, 6} }

// inboxZero: every morning, Recall reads what has sat in the Inbox for more
// than a week and a note lists it with what each item looks like it wants to
// be. No step reads or sorts Inbox items by itself (sorting is a click-and-drag
// job in the Inbox), so the pipeline does the noticing and the sorting stays
// yours.
func inboxZero() core.PipelineTemplate {
	ask := recall.DefaultOptions()
	ask.Question = "List everything in my Inbox that I captured more than 7 days ago, one line each, and say whether it looks like a note, a task for a project, something to read later or something to throw away."
	ask.Scope = recall.Scope{Kind: recall.ScopeAll}
	ask.Limit = recall.MaxSources
	add := notes.DefaultAppendOptions()
	add.Note, add.Text, add.LinkFiles = "Reviews/Inbox zero", "{answer}", false
	t := buildTemplate(TplInboxZero, "Inbox zero", "inbox",
		"Each morning, list what has waited in your Inbox for more than a week, with a suggestion for each, in one note. Sort them from the Inbox. Turn the schedule on to run it daily.",
		[]string{"chat"},
		tstep{id: "stale", typ: recall.ModuleID, from: "none", opts: ask},
		tstep{id: "note", typ: notes.ModuleID, from: "stale", opts: add, keep: true},
	)
	t.Pipeline.Schedule = core.ScheduleTrigger{Enabled: false, Days: everyDay(), Times: []string{"09:00"}, CatchUpMin: 30}
	return t
}

// voiceMemoToNote: voice memos (drop them, or point a watch folder at
// <library>/Inbox) → their words → today's note.
func voiceMemoToNote() core.PipelineTemplate {
	add := notes.DefaultAppendOptions()
	add.Text, add.LinkFiles = "Voice memo: {transcript}", false
	return buildTemplate(TplVoiceMemoToNote, "Voice memo to note", "mic",
		"Turn voice memos into text and add the words to today's note.",
		[]string{"speech"},
		tstep{id: "words", typ: transcribe.ModuleID, opts: transcriptText()},
		tstep{id: "note", typ: notes.ModuleID, from: "words", opts: add, keep: true},
	)
}

// archiveWhatIRead: links → a saved copy of each page → a line in a reading note.
func archiveWhatIRead() core.PipelineTemplate {
	page := archiver.DefaultOptions()
	page.AlsoPDF = false
	add := notes.DefaultAppendOptions()
	add.Note, add.Text, add.LinkFiles = "Reading/Archive", "Archived [{title}]({url})", true
	return buildTemplate(TplArchiveWhatIRead, "Archive what I read", "archive",
		"Save each link you finish as a self-contained page and note it in a reading note. Change the note to a project's note to keep it with the project.",
		[]string{"docs"},
		tstep{id: "archive", typ: archiver.ModuleID, opts: page, keep: true},
		tstep{id: "note", typ: notes.ModuleID, from: "archive", opts: add, keep: true},
	)
}

// weeklyReview: on Sunday evening, Recall answers "what did I work on this
// week?" and the answer becomes a note in Notes/Reviews/.
func weeklyReview() core.PipelineTemplate {
	ask := recall.DefaultOptions()
	ask.Question = "What did I work on this week? Group it by project and mention what I started but didn't finish."
	ask.Scope = recall.Scope{Kind: recall.ScopeWeek}
	mk := notes.DefaultMakeOptions()
	mk.Title, mk.Folder, mk.Body, mk.LinkFiles = "Week review {date}", "Reviews", "{answer}", false
	t := buildTemplate(TplWeeklyReview, "Weekly review", "calendar-days",
		"On Sunday evening, ask your notes what you worked on this week and keep the answer as a note in Reviews. Turn the schedule on to run it every week.",
		[]string{"chat"},
		tstep{id: "week", typ: recall.ModuleID, from: "none", opts: ask},
		tstep{id: "review", typ: notes.MakeModuleID, from: "week", opts: mk, keep: true},
	)
	t.Pipeline.Schedule = core.ScheduleTrigger{Enabled: false, Days: []int{0}, Times: []string{"18:00"}, CatchUpMin: 120}
	return t
}

// progressTimelapse: a project's progress pictures → a looping GIF → logged to
// the project. The project is the user's choice.
func progressTimelapse() core.PipelineTemplate {
	st := flipbook.DefaultStepOptions()
	st.FPS, st.Hold, st.Loops, st.Format = 6, 1, 1, flipbook.FormatGIF
	lg := workbench.DefaultStepOptions()
	lg.Note, lg.Attach = "Progress timelapse", workbench.AttachFiles
	return buildTemplate(TplProgressTimelaps, "Progress timelapse", "gauge",
		"Turn a project's progress pictures into a looping GIF and log it to the project. Choose the project in the last step.",
		[]string{"media"},
		tstep{id: "gif", typ: flipbook.ModuleID, opts: st, keep: true},
		tstep{id: "log", typ: workbench.ModuleID, from: "gif", opts: lg, keep: true},
	)
}
