package core

// OutsideInfo describes an outside tool (Phase 24): a program the user
// registered with a manifest (core/outside), run as module "ext-<tool>".
// The frontend picks the generic view and step editor from it.
type OutsideInfo struct {
	// Tool is the manifest's id ("chaos"); the module ID is "ext-" + Tool.
	Tool string `json:"tool"`
	// Kind is "launch", "command" or "protocol".
	Kind string `json:"kind"`
	// Options are the manifest's options, in order.
	Options []OutsideOption `json:"options"`
	// CanLaunch is true when the manifest has a launch command ("Open <name>").
	CanLaunch bool `json:"canLaunch"`
	// Dir is the tool folder.
	Dir string `json:"dir"`
	// Status is OutsideReady, OutsideUnchecked, OutsideNotSetUp,
	// OutsideNeedsApproval or OutsideDisabled.
	Status string `json:"status"`
	// Message and Hint explain a status other than ready ("CHAOS isn't set
	// up", "Run setup.bat in the CHAOS folder").
	Message string `json:"message"`
	Hint    string `json:"hint"`
}

// Outside tool statuses.
const (
	OutsideReady         = "ready"
	OutsideUnchecked     = "unchecked" // checks not run yet this session
	OutsideNotSetUp      = "not-set-up"
	OutsideNeedsApproval = "needs-approval"
	OutsideDisabled      = "disabled"
)

// OutsideOption is one option of an outside tool, typed for the wire.
type OutsideOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Type is "number", "text", "bool", "choice", "file" or "folder".
	Type string `json:"type"`
	Help string `json:"help"`
	// The default, in the field its Type uses (number: DefaultNum; bool:
	// DefaultBool; text, choice, file, folder: DefaultText).
	DefaultNum  float64 `json:"defaultNum"`
	DefaultText string  `json:"defaultText"`
	DefaultBool bool    `json:"defaultBool"`
	// Min, Max and Step bound a number (nil = unbounded / any step).
	Min  *float64 `json:"min"`
	Max  *float64 `json:"max"`
	Step *float64 `json:"step"`
	// Choices are a choice option's values with their labels.
	Choices []OutsideChoice `json:"choices"`
	// Primary options show inline; the rest go in the advanced slot.
	Primary bool `json:"primary"`
}

// OutsideChoice is one value of a choice option.
type OutsideChoice struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// ModulesChanged is emitted ("modules:changed") when modules are registered
// or unregistered after start-up (outside tools added or removed).
type ModulesChanged struct {
	IDs []string `json:"ids"`
}
