package flipbook

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// Step roles.
const (
	RoleVideo = "video"
	RoleImage = "image"
)

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o := DefaultStepOptions()
	if len(bytes.TrimSpace(raw)) != 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&o); err != nil {
			return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
		}
	}
	return o, o.Validate()
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable ("Make a stop-motion"): one job over
// all the run's pictures (Together), an MP4 or a GIF out.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	product := core.StepProduct{Role: RoleVideo, Label: "Stop-motion video", Kind: core.KindVideo, Exts: []string{".mp4"}}
	format := "MP4"
	if o.Format == FormatGIF {
		product = core.StepProduct{Role: RoleImage, Label: "Stop-motion GIF", Kind: core.KindImage, Exts: []string{".gif"}}
		format = "GIF"
	}
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: append(append([]string{}, core.ImageExtensions...), core.VideoExtensions...)},
		Produces: []core.StepProduct{product},
		Vars: []core.StepVar{
			{Name: "frames", Label: "Frames in the animation", Type: core.ValueNumber},
			{Name: "seconds", Label: "Length in seconds", Type: core.ValueNumber},
		},
		Together:  true,
		Templates: []string{"/name"},
		Warnings:  []string{},
		Secrets:   []core.StepSecret{},
		Summary:   fmt.Sprintf("%s · %d fps · %s", format, o.FPS, o.Size),
	}, nil
}

// PrepareStep implements core.Chainable (Wave 1, F3).
func (m *Module) PrepareStep(_ context.Context, _ core.StepRequest) ([]core.StepJob, error) {
	return nil, core.NotImplemented("Make a stop-motion")
}

// StepOutputs implements core.Chainable (Wave 1, F3).
func (m *Module) StepOutputs(_ core.Job) (core.StepResult, error) {
	return core.StepResult{}, core.NotImplemented("Make a stop-motion")
}
