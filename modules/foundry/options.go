package foundry

// Split says how request files become items.
type Split string

const (
	SplitFile Split = "file" // one item per file
	SplitList Split = "list" // one item per top-level list item / paragraph
)

// WaitUntil is how far the "Queue features" step waits.
type WaitUntil string

const (
	WaitQueued WaitUntil = "queued"
	WaitReady  WaitUntil = "ready"
	WaitDone   WaitUntil = "done"
)

// JobOptions are a "Queue features" job's (and step's) options.
type JobOptions struct {
	Project   string    `json:"project"`
	Split     Split     `json:"split"`
	Quick     bool      `json:"quick"`
	WaitUntil WaitUntil `json:"waitUntil"`
	Text      string    `json:"text"` // a request typed into the step ({vars} allowed); used when there are no files
	// Items is set by PrepareStep on later attempts: items already queued
	// for this cell (so a retry never queues twice).
	Items []string `json:"items"`
}

// DefaultOptions are the step defaults.
func DefaultOptions() JobOptions {
	return JobOptions{Split: SplitFile, WaitUntil: WaitQueued, Items: []string{}}
}

// DeployOptions are "Deploy ready items" options.
type DeployOptions struct {
	Project string `json:"project"`
}
