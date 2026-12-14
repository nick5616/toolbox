package inbox

import "toolbox/core/store"

// Item is one captured thing (see store.InboxItem).
type Item = store.InboxItem

// Options are the "Add to Inbox" step's (and job's) options.
type Options struct {
	// Text is a thought or a link to add; it takes {vars}. Empty = add only
	// the files the step receives.
	Text string `json:"text"`
	// Project is the optional "For:" project, free text; it takes {vars}.
	Project string `json:"project"`
}

// DefaultOptions adds the step's files and nothing else.
func DefaultOptions() Options { return Options{} }

// CaptureKind is what the capture box is sending.
type CaptureKind string

const (
	CaptureText  CaptureKind = "text"
	CaptureLink  CaptureKind = "link"
	CaptureFiles CaptureKind = "files"
	CaptureClip  CaptureKind = "clip"
)

// LinkAction is what to do with a captured link besides remembering it.
type LinkAction string

const (
	LinkSave     LinkAction = "save"     // just keep the link
	LinkArchive  LinkAction = "archive"  // also archive the page (Web Archiver)
	LinkDownload LinkAction = "download" // also download it (Downloader)
)

// CaptureRequest is what the capture popup, the Inbox window and the
// clipboard chip send.
type CaptureRequest struct {
	Kind CaptureKind `json:"kind"`
	// Text is a thought, a link's note, or the clipboard's text.
	Text string `json:"text"`
	// URL is the link (kind "link").
	URL    string     `json:"url"`
	Action LinkAction `json:"action"`
	// Files are copied into <library>/Inbox/ (kind "files").
	Files []string `json:"files"`
	// Project is the optional "For:" project.
	Project string `json:"project"`
	// Source says where it came from: "popup", "window", "clipboard"…
	Source string `json:"source"`
}

// CaptureResult is what Capture saved. Warning is non-empty when the item was
// kept but something extra (archiving, downloading) couldn't start.
type CaptureResult struct {
	Items   []Item `json:"items"`
	Warning string `json:"warning"`
}

// DestKind is where triage sends items.
type DestKind string

const (
	DestNote    DestKind = "note"
	DestProject DestKind = "project"
	DestLater   DestKind = "later"
	DestBoard   DestKind = "board"
)

// Destination is the target of Route.
type Destination struct {
	Kind DestKind `json:"kind"`
	// NewNote (kind "note") makes one new note from the whole selection
	// instead of appending to today's daily note.
	NewNote bool `json:"newNote"`
	// Board (kind "board") names the board; empty = the board called "Inbox"
	// (made when there is none).
	Board string `json:"board"`
	// Project (kind "project") names the project.
	Project string `json:"project"`
}

// RouteResult is what Route did.
type RouteResult struct {
	Routed int `json:"routed"`
	// Note is the note written (relative to <library>/Notes, "/" separated), "" otherwise.
	Note string `json:"note"`
	// Board is the board the tiles went to ("" for other destinations).
	Board string `json:"board"`
}

// Changed is the payload of the inbox:changed event.
type Changed struct {
	// Open is how many items are waiting to be sorted.
	Open int `json:"open"`
}

// EventChanged is emitted after anything in the Inbox changes, to every window.
const EventChanged = "inbox:changed"
