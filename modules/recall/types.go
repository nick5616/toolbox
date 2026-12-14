package recall

import (
	"strings"

	"toolbox/core"
)

// ModuleID is Recall's module ID; it is a variant of Local Chat.
const ModuleID = "recall"

// OutputSubdir is where "Ask your notes" step answers go: <library>/Recall/.
const OutputSubdir = "Recall"

// ScopeKind narrows what Recall reads.
type ScopeKind string

// Scope kinds.
const (
	ScopeAll     ScopeKind = "all"     // notes, Inbox and every indexed text
	ScopeNotes   ScopeKind = "notes"   // only <library>/Notes
	ScopeProject ScopeKind = "project" // a Workbench project: its note, files and Inbox items
	ScopeFolder  ScopeKind = "folder"  // a folder of the library
	ScopeWeek    ScopeKind = "week"    // anything written or made in the last 7 days
)

// Scope is the scope chip.
type Scope struct {
	Kind ScopeKind `json:"kind"`
	// Ref is the project ID (ScopeProject) or the folder's absolute path
	// (ScopeFolder); "" otherwise.
	Ref string `json:"ref"`
}

// Limits.
const (
	MinSources     = 1
	MaxSources     = 12
	DefaultSources = 8
	MaxQuestion    = 1000
)

// SourceKind says where a passage came from.
type SourceKind string

// Source kinds.
const (
	SourceNote  SourceKind = "note"
	SourceFile  SourceKind = "file"
	SourceInbox SourceKind = "inbox"
)

// Source is one numbered passage the model was given.
type Source struct {
	N    int        `json:"n"`
	Kind SourceKind `json:"kind"`
	// Path is the note's or file's absolute path ("" for an Inbox text).
	Path  string `json:"path"`
	Title string `json:"title"`
	// Heading is the note section the passage sits in.
	Heading string `json:"heading"`
	// Line is the passage's first line in a note (1-based; 0 = unknown).
	Line int `json:"line"`
	// Pos is a file text's position: ms for speech, page for PDFs; -1 = none.
	Pos int64 `json:"pos"`
	// Via is how it was found: "note", "inbox", or a Smart search text
	// source (ocr, pdf, doc, speech, subs, caption) or "look".
	Via string `json:"via"`
	// Text is the passage.
	Text string `json:"text"`
	// ItemID is the Inbox item.
	ItemID string  `json:"itemId"`
	Score  float64 `json:"score"`
}

// AskRequest is one question.
type AskRequest struct {
	// ID lets Cancel stop it ("" = not cancellable).
	ID       string `json:"id"`
	Question string `json:"question"`
	Scope    Scope  `json:"scope"`
	// Limit is how many passages to read (1-12, 0 = 8).
	Limit int `json:"limit"`
}

// Answer is the reply with its sources.
type Answer struct {
	Question string `json:"question"`
	Text     string `json:"text"`
	// Sources are every passage the model read, numbered from 1; Cited are
	// the numbers its answer cites.
	Sources []Source `json:"sources"`
	Cited   []int    `json:"cited"`
	Scope   Scope    `json:"scope"`
	Model   string   `json:"model"`
	// Empty is true when nothing matched: the model was not asked.
	Empty bool `json:"empty"`
	// AskedAt is Unix ms.
	AskedAt int64 `json:"askedAt"`
}

// Status says whether Recall can answer and what it can read.
type Status struct {
	Ready bool   `json:"ready"`
	Model string `json:"model"`
	// Problem says why not ("Download a model in Local Chat first").
	Problem string `json:"problem"`
	// Notes counts the notes in <library>/Notes.
	Notes int `json:"notes"`
	// SearchReady is true when Smart search is installed, so files' text
	// (transcripts, scans, PDFs, captions) is searched too.
	SearchReady bool `json:"searchReady"`
}

// ProjectChip is a Workbench project offered as a scope.
type ProjectChip struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Options are the "Ask your notes" step's options.
type Options struct {
	// Question may use {variables}.
	Question string `json:"question"`
	Scope    Scope  `json:"scope"`
	Limit    int    `json:"limit"`
}

// DefaultOptions: ask about the last week, across everything.
func DefaultOptions() Options {
	return Options{Question: "What did I work on this week?", Scope: Scope{Kind: ScopeWeek}, Limit: DefaultSources}
}

// Validate checks the options (the question may still hold {variables}).
func (o Options) Validate() error {
	fields := map[string]string{}
	if q := strings.TrimSpace(o.Question); q == "" {
		fields["question"] = "Type a question"
	} else if len([]rune(q)) > MaxQuestion {
		fields["question"] = "Too long"
	}
	if o.Limit < MinSources || o.Limit > MaxSources {
		fields["limit"] = "Between 1 and 12"
	}
	switch o.Scope.Kind {
	case ScopeAll, ScopeNotes, ScopeWeek:
	case ScopeProject, ScopeFolder:
		if o.Scope.Ref == "" {
			fields["scope"] = "Choose which one"
		}
	default:
		fields["scope"] = "Choose a scope"
	}
	if len(fields) == 0 {
		return nil
	}
	msg := "Check the options"
	for _, k := range []string{"question", "scope", "limit"} {
		if f, ok := fields[k]; ok {
			msg = f
			break
		}
	}
	return core.ValidationError(msg, fields)
}
