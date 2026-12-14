package atlas

import "toolbox/core"

// ModuleID is Atlas's module ID.
const ModuleID = "atlas"

// OutputSubdir is where "Find related" lists go: <library>/Related/.
const OutputSubdir = "Related"

// Options are the "Find related" step's options (the job module's options).
type Options struct {
	// Limit caps the related items per input (1-50).
	Limit int `json:"limit"`
	// Similar adds files that look or read alike through Smart search
	// (when it is installed); links, lineage and projects always count.
	Similar bool `json:"similar"`
}

// DefaultOptions: ten per input, Smart search similarity on.
func DefaultOptions() Options { return Options{Limit: 10, Similar: true} }

// Validate checks the options.
func (o Options) Validate() error {
	if o.Limit < 1 || o.Limit > 50 {
		return core.ValidationError("Choose between 1 and 50", map[string]string{"limit": "Choose between 1 and 50"})
	}
	return nil
}
