package grade

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"toolbox/core"
	"toolbox/core/sidecar"
	"toolbox/core/viz"
)

// Selective Color (docs/specs/selective-color.md): a variant of Color Grader
// (Descriptor.Base) for pictures. In the app it is Color Grader's view opened
// on its Selective panel; its jobs are grade jobs. Its pipeline step "Keep a
// colour" grades with a look and keeps up to three colours, or the picture's
// own selections when it has them.

// SelectiveModuleID is the variant's module ID.
const SelectiveModuleID = "selective-color"

// SelectiveModule implements core.Module and core.Chainable.
type SelectiveModule struct{ m *Module }

// Selective returns the module's Selective Color variant (register it in main.go).
func (m *Module) Selective() *SelectiveModule { return &SelectiveModule{m: m} }

var _ core.Chainable = (*SelectiveModule)(nil)

// Descriptor implements core.Module.
func (s *SelectiveModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: SelectiveModuleID, Name: "Selective Color", Icon: "pipette", Category: core.CategoryImage,
		Tagline:     "Black and white with the parts you click in colour",
		Description: "Grades a picture with any look and keeps the parts you click (nails, lips, a dress) in their own colour, with a pop of saturation, brightness, warmth or a new hue. Click an object to select it, or a colour to select everything like it.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: pictureExtensions()},
		Requires:    []string{"ffmpeg", "ffprobe"},
		Recommends:  []string{sidecar.DepID},
		Order:       129, OutputSubdir: "Graded",
		SplitInputs: true, MaxInputs: 200,
		Base:  ModuleID,
		Parts: []string{},
	}
}

// Validate implements core.Module (the jobs are grade jobs on pictures).
func (s *SelectiveModule) Validate(inputs []string, raw json.RawMessage) error {
	if err := core.ValidateFileInputs(inputs, pictureExtensions()); err != nil {
		return err
	}
	o, err := decodeOptions(raw)
	if err != nil {
		return err
	}
	if o.Action != ActionGrade {
		return core.ValidationError("Selective Color only grades", nil)
	}
	return checkOptions(o)
}

// Run implements core.Module.
func (s *SelectiveModule) Run(ctx context.Context, job *core.JobContext) error {
	return s.m.Run(ctx, job)
}

// KeepColor is a colour the step keeps.
type KeepColor struct {
	Hex string  `json:"hex"` // #rrggbb
	Tol float64 `json:"tol"` // 0..1
}

// SelectiveStepOptions are the "Keep a colour" step's options.
type SelectiveStepOptions struct {
	Look   string      `json:"look"` // a built-in or saved look id
	Wild   float64     `json:"wild"`
	Format string      `json:"format"`
	Colors []KeepColor `json:"colors"` // 1..3
	Keep   string      `json:"keep"`   // "color" | "shot"
	Pop    float64     `json:"pop"`    // 0..1
	// UseSaved uses a picture's own selections (made in the app) when it has them.
	UseSaved bool `json:"useSaved"`
	// Recipe is the resolved look (the step editor stores it; nil = Noir).
	Recipe *Recipe `json:"recipe,omitempty"`
}

// DefaultSelectiveStep is a new step's options: Noir with reds kept.
func DefaultSelectiveStep() SelectiveStepOptions {
	return SelectiveStepOptions{
		Look: "noir", Wild: 0.5, Format: "same", Colors: []KeepColor{{Hex: "#c8102e", Tol: 0.35}},
		Keep: "color", Pop: 0.4, UseSaved: true,
	}
}

// noirRecipe is the built-in Noir look (frontend/src/grade/looks/film.ts),
// used when a step carries no resolved recipe.
func noirRecipe() Recipe {
	p := func(v any) json.RawMessage { b, _ := json.Marshal(v); return b }
	return Recipe{V: RecipeVersion, Name: "Noir", Tier: TierFilm, Seed: 0, WildCurve: "linear", Ops: []Op{
		{ID: "noir01", Kind: "balance", On: true, Amount: 1, Region: Region{Kind: "all"}, Params: map[string]json.RawMessage{"saturation": p(0), "contrast": p(1.3)}},
		{ID: "noir02", Kind: "curves", On: true, Amount: 1, Region: Region{Kind: "all"}, Params: map[string]json.RawMessage{"master": p([]float64{0, 0.18, 0.5, 0.83, 1})}},
		{ID: "noir03", Kind: "grain", On: true, Amount: 0.6, Region: Region{Kind: "all"}, Params: map[string]json.RawMessage{"size": p(1.6), "colored": p(0)}},
		{ID: "noir04", Kind: "vignette", On: true, Amount: 0.5, Region: Region{Kind: "all"}, Params: map[string]json.RawMessage{"size": p(0.45), "softness": p(0.6), "roundness": p(0.5)}},
	}}
}

func decodeSelectiveStep(raw json.RawMessage) (SelectiveStepOptions, error) {
	o := DefaultSelectiveStep()
	if len(bytes.TrimSpace(raw)) == 0 {
		return o, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	return o, nil
}

func checkSelectiveStep(o SelectiveStepOptions) error {
	if o.Wild < 0 || o.Wild > 1 {
		return core.ValidationError("Wildness is 0 to 1", map[string]string{"wild": "Wildness is 0 to 1"})
	}
	switch o.Format {
	case "same", "jpg", "png", "webp":
	default:
		return core.ValidationError("Pick a format", map[string]string{"format": "Pick a format"})
	}
	if len(o.Colors) == 0 || len(o.Colors) > MaxSpots {
		return core.ValidationError("Keep one to three colours", map[string]string{"colors": "Keep one to three colours"})
	}
	for _, c := range o.Colors {
		if spotHex(c.Hex) == "" {
			return core.ValidationError("Pick the colours to keep", map[string]string{"colors": "Pick the colours to keep"})
		}
	}
	if o.Keep != "color" && o.Keep != "shot" {
		return core.ValidationError("Choose how the colours come back", map[string]string{"keep": "Choose how the colours come back"})
	}
	return nil
}

// stepSpots are the selections a step's colours make: one per colour, every
// pixel like it (not only connected ones).
func stepSpots(o SelectiveStepOptions) SpotSet {
	set := EmptySpots()
	for i, c := range o.Colors {
		id := fmt.Sprintf("keep%02d", i)
		set.Spots = append(set.Spots, Spot{
			ID: id, Name: "Colour " + spotHex(c.Hex), On: true, Keep: o.Keep, Pop: clamp(o.Pop, 0, 1), Soft: 0.1,
			Limit: SpotLimit{Tol: 0.3},
			Pieces: []SpotPiece{{ID: fmt.Sprintf("col%03d", i), Kind: "color", Points: []SpotPoint{}, Crop: []float64{},
				X: 0.5, Y: 0.5, Hex: spotHex(c.Hex), Tol: clamp(c.Tol, 0, 1)}},
		})
	}
	return NormalizeSpots(set)
}

// StepDefaults implements core.Chainable.
func (s *SelectiveModule) StepDefaults() any { return DefaultSelectiveStep() }

// DescribeStep implements core.Chainable.
func (s *SelectiveModule) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeSelectiveStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	if err := checkSelectiveStep(o); err != nil {
		return core.StepInfo{}, err
	}
	hexes := make([]string, 0, len(o.Colors))
	for _, c := range o.Colors {
		hexes = append(hexes, spotHex(c.Hex))
	}
	look := o.Look
	if o.Recipe != nil && o.Recipe.Name != "" {
		look = o.Recipe.Name
	}
	return core.StepInfo{
		Accepts: s.Descriptor().Accepts,
		Produces: []core.StepProduct{
			{Role: "graded", Label: "Graded picture", Kind: core.KindImage, Exts: []string{".jpg", ".png", ".webp"}},
		},
		Vars:      []core.StepVar{},
		Templates: []string{},
		Summary:   fmt.Sprintf("%s, keeping %s", look, strings.Join(hexes, ", ")),
	}, nil
}

// PrepareStep implements core.Chainable: one grade job per picture.
func (s *SelectiveModule) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeSelectiveStep(req.Options)
	if err != nil {
		return nil, err
	}
	if err := checkSelectiveStep(o); err != nil {
		return nil, err
	}
	recipe := noirRecipe()
	if o.Recipe != nil {
		if recipe, err = Normalize(*o.Recipe); err != nil {
			return nil, core.ValidationError("This step's look isn't valid. Pick it again", map[string]string{"look": "Pick the look again"})
		}
	}
	if err := hostWaitFn(s.m.cfg.Broker); err != nil {
		return nil, viz.ErrNoHost()
	}
	set := stepSpots(o)
	mode := SpotsGiven
	if o.UseSaved {
		mode = SpotsSavedOrGiven
	}
	items := req.Items
	if len(items) == 0 {
		items = []core.StepItem{req.Item}
	}
	jobs := []core.StepJob{}
	for _, it := range items {
		for _, f := range it.Files {
			if isVideo(f.Path) {
				continue // selections are for pictures
			}
			jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: Options{Recipe: recipe, Wild: o.Wild, Format: o.Format, SpotsMode: mode, Spots: &set}})
		}
	}
	return jobs, nil
}

// StepOutputs implements core.Chainable.
func (s *SelectiveModule) StepOutputs(job core.Job) (core.StepResult, error) {
	return s.m.StepOutputs(job)
}
