package notes

import "context"

// Event names (registered by wiring_mind_notes.go).
const (
	// EventChanged is emitted with Changed when notes were added, edited,
	// moved or removed outside the caller (an external edit, a rename that
	// rewrote links, an append from another tool).
	EventChanged = "notes:changed"
)

// Changed is the payload of EventChanged. Paths are relative to Notes/.
type Changed struct {
	Paths   []string `json:"paths"`
	Removed []string `json:"removed"`
}

// Row is a note as the index keeps it.
type Row struct {
	Path  string   `json:"path"`  // relative to <library>/Notes, forward slashes
	Title string   `json:"title"` // first # heading, else the file name
	MTime int64    `json:"mtime"` // Unix ms
	Size  int64    `json:"size"`
	Daily string   `json:"daily"` // YYYY-MM-DD for Daily/ notes, else ""
	Tags  []string `json:"tags"`
}

// Entry is one note to write into the index.
type Entry struct {
	Row
	Links []Link
}

// TagCount is a tag and how many notes carry it.
type TagCount struct {
	Tag   string `json:"tag"`
	Count int    `json:"count"`
}

// Store is the SQLite side of the index (core/store implements it).
type Store interface {
	// ApplyNotes upserts entries (replacing their links and tags) and deletes
	// rows (with their links and tags) in one transaction.
	ApplyNotes(ctx context.Context, upsert []Entry, remove []string) error
	// Notes lists every row with its tags, by title.
	Notes(ctx context.Context) ([]Row, error)
	// Note is one row; ok is false when there is none.
	Note(ctx context.Context, path string) (Row, bool, error)
	// BacklinkSources lists the notes holding a [[link]] to any of targets
	// (NormTarget forms), by path.
	BacklinkSources(ctx context.Context, targets []string) ([]string, error)
	// LinksFrom lists a note's links.
	LinksFrom(ctx context.Context, path string) ([]Link, error)
	// Tags lists tags with their note counts.
	Tags(ctx context.Context) ([]TagCount, error)
	// NotesWithTag lists the notes carrying a tag.
	NotesWithTag(ctx context.Context, tag string) ([]Row, error)
	// SearchNotes finds notes whose title or path contains q (case-insensitive).
	SearchNotes(ctx context.Context, q string, limit int) ([]Row, error)
}
