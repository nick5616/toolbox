package glam

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"toolbox/core"
)

// Action is what a glam job does (SPEC §8.2).
type Action string

// Job actions.
const (
	ActionSave    Action = ""        // one photo in its look
	ActionGrid    Action = "grid"    // one photo in 4–16 looks, one grid picture
	ActionMove    Action = "move"    // one photo → a 2–10 s loop (mp4, + gif)
	ActionCompare Action = "compare" // before / after
	ActionStrip   Action = "strip"   // 2–4 photos in one strip (one job)
)

// Limits.
const (
	MaxLookBytes = 64 << 10
	MaxAmount    = 1.5
	MaxFaces     = 6
	MaxInputs    = 500
)

// Options are a glam job's options.
type Options struct {
	Action   Action   `json:"action,omitempty"`
	LookJSON string   `json:"lookJson"` // the effective look (stack merged), ≤ 64 KiB; frontend/src/glam/types.ts GlamLook
	Amount   float64  `json:"amount"`   // 0..1.5
	Seed     uint32   `json:"seed"`
	Faces    FacePick `json:"faces"`
	Format   string   `json:"format"` // "same" | "jpg" | "png" | "webp"
	Grid     *Grid    `json:"grid,omitempty"`
	Move     *Move    `json:"move,omitempty"`
	Compare  *Compare `json:"compare,omitempty"`
	Strip    *Strip   `json:"strip,omitempty"`
}

// FacePick says which faces get the look.
type FacePick struct {
	Mode string `json:"mode"` // "all" | "largest" | "picked"
	IDs  []int  `json:"ids"`  // face numbers (picked)
}

// Grid is a look grid: one photo through several looks.
type Grid struct {
	LooksJSON []string  `json:"looksJson"` // 4..16 looks (each ≤ 64 KiB)
	Amounts   []float64 `json:"amounts"`   // one per look (0..1.5); empty = Options.Amount for all
	Cols      int       `json:"cols"`      // 2..4
	Labels    bool      `json:"labels"`    // look names under each tile
}

// Move makes a photo into a short loop.
type Move struct {
	Seconds int  `json:"seconds"` // 2..10
	GIF     bool `json:"gif"`     // also a .gif
}

// Compare is a before / after picture.
type Compare struct {
	Layout string `json:"layout"` // "side" | "split"
}

// Strip is a photo strip of 2–4 photos.
type Strip struct {
	Text string `json:"text"` // ≤ 40 chars; "{date}" allowed
}

// DefaultOptions are a new job's options: no look yet (the UI always sends one).
func DefaultOptions() Options {
	return Options{Amount: 1, Faces: FacePick{Mode: "all", IDs: []int{}}, Format: "same"}
}

// FacesString is the GlamPlan form of a pick ("all" | "largest" | "picked:0,2").
func (p FacePick) FacesString() string {
	if p.Mode != "picked" {
		if p.Mode == "" {
			return "all"
		}
		return p.Mode
	}
	ids := make([]string, len(p.IDs))
	for i, id := range p.IDs {
		ids[i] = fmt.Sprint(id)
	}
	return "picked:" + strings.Join(ids, ",")
}

var lookIDRe = regexp.MustCompile(`^[a-z0-9-]{1,48}$`)

// lookHead is the part of a look Go checks; the frontend's validator is the authority on the rest.
type lookHead struct {
	V    int    `json:"v"`
	ID   string `json:"id"`
	Name string `json:"name"`
}

// CheckLook checks a look's JSON as far as Go needs to (version, size, id, name).
func CheckLook(raw string) error {
	if len(raw) > MaxLookBytes {
		return core.ValidationError("The look is too big", map[string]string{"lookJson": "at most 64 KiB"})
	}
	var h lookHead
	if err := json.Unmarshal([]byte(raw), &h); err != nil {
		return core.ValidationError("The look can't be read", map[string]string{"lookJson": "not a look"})
	}
	if h.V != 1 {
		return core.ValidationError("This look is from a newer version of Toolbox", map[string]string{"lookJson": "unknown version"})
	}
	if !lookIDRe.MatchString(h.ID) {
		return core.ValidationError("The look has a bad id", map[string]string{"lookJson": "id"})
	}
	if n := len([]rune(strings.TrimSpace(h.Name))); n < 1 || n > 40 {
		return core.ValidationError("A look's name has 1 to 40 characters", map[string]string{"lookJson": "name"})
	}
	return nil
}

// LookName is a valid look's name ("" when it can't be read).
func LookName(raw string) string {
	var h lookHead
	if json.Unmarshal([]byte(raw), &h) != nil {
		return ""
	}
	return strings.TrimSpace(h.Name)
}

// decodeOptions decodes a job's options strictly.
func decodeOptions(raw json.RawMessage) (Options, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return DefaultOptions(), nil
	}
	o, err := core.DecodeOptionsJSON[Options](raw)
	if err != nil {
		return o, err
	}
	if o.Faces.IDs == nil {
		o.Faces.IDs = []int{}
	}
	if o.Faces.Mode == "" {
		o.Faces.Mode = "all"
	}
	return o, nil
}

// validate checks options against n inputs.
func (o Options) validate(n int) error {
	bad := func(field, msg string) error { return core.ValidationError(msg, map[string]string{field: msg}) }
	if o.Amount < 0 || o.Amount > MaxAmount {
		return bad("amount", "Amount goes from 0 to 150 %")
	}
	switch o.Faces.Mode {
	case "all", "largest":
	case "picked":
		if len(o.Faces.IDs) == 0 || len(o.Faces.IDs) > MaxFaces {
			return bad("faces", "Pick 1 to 6 faces")
		}
		for _, id := range o.Faces.IDs {
			if id < 0 || id >= MaxFaces {
				return bad("faces", "Unknown face")
			}
		}
	default:
		return bad("faces", "Unknown face choice")
	}
	if !slices.Contains([]string{"same", "jpg", "png", "webp"}, o.Format) {
		return bad("format", "Pick JPEG, PNG, WebP or the photo's own format")
	}
	if o.Action != ActionGrid {
		if err := CheckLook(o.LookJSON); err != nil {
			return err
		}
	}
	switch o.Action {
	case ActionSave, ActionCompare:
		if o.Action == ActionCompare && (o.Compare == nil || (o.Compare.Layout != "side" && o.Compare.Layout != "split")) {
			return bad("compare", "Pick side by side or split")
		}
	case ActionGrid:
		if o.Grid == nil || len(o.Grid.LooksJSON) < 4 || len(o.Grid.LooksJSON) > 16 {
			return bad("grid", "A look grid has 4 to 16 looks")
		}
		if o.Grid.Cols < 2 || o.Grid.Cols > 4 {
			return bad("grid", "A look grid has 2 to 4 columns")
		}
		if len(o.Grid.Amounts) != 0 && len(o.Grid.Amounts) != len(o.Grid.LooksJSON) {
			return bad("grid", "One amount per look")
		}
		for _, a := range o.Grid.Amounts {
			if a < 0 || a > MaxAmount {
				return bad("grid", "Amount goes from 0 to 150 %")
			}
		}
		for _, l := range o.Grid.LooksJSON {
			if err := CheckLook(l); err != nil {
				return err
			}
		}
	case ActionMove:
		if o.Move == nil || o.Move.Seconds < 2 || o.Move.Seconds > 10 {
			return bad("move", "A moving photo lasts 2 to 10 seconds")
		}
	case ActionStrip:
		if n < 2 || n > 4 {
			return bad("strip", "A photo strip has 2 to 4 photos")
		}
		if o.Strip != nil && len([]rune(o.Strip.Text)) > 40 {
			return bad("strip", "The strip's text has at most 40 characters")
		}
	default:
		return bad("action", "Unknown action")
	}
	if o.Action != ActionStrip && n != 1 {
		return bad("inputs", "One photo per job")
	}
	return nil
}

// StepOptions are the pipeline step's options (SPEC §9).
type StepOptions struct {
	Look           string   `json:"look"`     // a built-in or saved look id ("" with Mix)
	LookJSON       string   `json:"lookJson"` // resolved by the step editor (hidden)
	Amount         float64  `json:"amount"`
	Mix            bool     `json:"mix"`
	MixCollections []string `json:"mixCollections"`
	Seed           uint32   `json:"seed"`
	Faces          string   `json:"faces"`  // "all" | "largest"
	Format         string   `json:"format"` // as Options.Format
	Move           bool     `json:"move"`
	MoveSeconds    int      `json:"moveSeconds"`
}

// DefaultStepOptions are a new step's options.
func DefaultStepOptions() StepOptions {
	return StepOptions{Amount: 1, Mix: true, MixCollections: []string{"kawaii", "moods", "y2k"}, Faces: "all", Format: "same", MoveSeconds: 4}
}
