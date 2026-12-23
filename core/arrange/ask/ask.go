// Package ask is Ask (SPEC "AI chat (optional)"): the local chat model reads a
// piece as compact text and suggests edits in a fixed shape. It never hears the
// audio and never makes sound. Everything it says is validated here, checked by
// the craft floor, and laid beside the piece: nothing changes until chosen.
package ask

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"toolbox/core"
	"toolbox/core/arrange"
)

// Limits on what is sent and what is taken back.
const (
	MaxEdits      = 12
	MaxReplyBytes = 16 << 10
	maxWish       = 300
	maxName       = 40
	maxReason     = 160
	maxBlocks     = 160
	// PreferredModel is used when it has been downloaded.
	PreferredModel = "qwen3.5-4b"
)

// Timeout bounds one suggestion, model start included.
var Timeout = 4 * time.Minute

// Angle is an Overprint recipe the model may choose.
type Angle struct{ ID, Name, Line string }

// Piece is what Ask reads.
type Piece struct {
	// Score is the piece as it is: sources and blocks without per-part gain
	// added back (edits are written onto these blocks).
	Score arrange.Score
	// Locked are block or source IDs that must not change.
	Locked []string
	Tracks map[string]*arrange.Track // by source ID
	// Threads are Overprint's handshakes, one line each.
	Threads []string
	// Angles are what choose_angle may pick (empty = not offered).
	Angles []Angle
}

// Edit is one accepted change.
type Edit struct {
	Op     string `json:"op"`
	Text   string `json:"text"`   // what it does, in words
	Reason string `json:"reason"` // why, from the model
}

// Skipped is an edit that wasn't made, and why.
type Skipped struct {
	Text string `json:"text"`
	Why  string `json:"why"`
}

// Suggestion is the piece with the accepted edits made, beside the original.
type Suggestion struct {
	Blocks   []arrange.Block   `json:"blocks"`
	Sections []arrange.Section `json:"sections"`
	Bars     float64           `json:"bars"`
	Edits    []Edit            `json:"edits"`
	Skipped  []Skipped         `json:"skipped"`
	// Angle is set by choose_angle (the caller pulls the new print).
	Angle     string  `json:"angle"`
	AngleName string  `json:"angleName"`
	From      float64 `json:"from"` // the first bar that differs
}

// State is what the panel shows about Ask.
type State struct {
	Enabled bool   `json:"enabled"`
	Ready   bool   `json:"ready"`
	Model   string `json:"model"`
	Problem string `json:"problem"`
}

type settings struct {
	Enabled bool `json:"enabled"`
}

func settingsPath(stateDir string) string { return filepath.Join(stateDir, "ask.json") }

// Enabled says whether Ask has been switched on. It is off until then.
func Enabled(stateDir string) bool {
	b, err := os.ReadFile(settingsPath(stateDir))
	if err != nil {
		return false
	}
	var s settings
	return json.Unmarshal(b, &s) == nil && s.Enabled
}

// SetEnabled switches Ask on or off for every music tool.
func SetEnabled(stateDir string, on bool) error {
	if stateDir == "" {
		return core.Errorf(core.CodeInternal, "Ask can't be switched on here")
	}
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save that").WithCause(err)
	}
	b, _ := json.Marshal(settings{Enabled: on})
	if err := os.WriteFile(settingsPath(stateDir), b, 0o644); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save that").WithCause(err)
	}
	return nil
}

// Read is the panel's state. It never starts the model.
func Read(stateDir string, gen core.TextGenerator) State {
	s := State{Enabled: Enabled(stateDir)}
	if gen == nil {
		s.Problem = "Local Chat isn't part of this build"
		return s
	}
	model, err := gen.Ready()
	if err != nil {
		s.Problem = "Download a model in Local Chat first"
		return s
	}
	s.Ready, s.Model = true, model
	return s
}

// gate refuses to run when Ask is off or has no model.
func gate(stateDir string, gen core.TextGenerator) error {
	if !Enabled(stateDir) {
		return core.ValidationError("Ask is off. Turn it on in its panel", nil)
	}
	if gen == nil {
		return core.Errorf(core.CodeDependencyMissing, "Download a model in Local Chat first")
	}
	_, err := gen.Ready()
	return err
}

// complete asks the model, preferring PreferredModel when it is there.
func complete(ctx context.Context, gen core.TextGenerator, req core.CompletionRequest) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, Timeout)
	defer cancel()
	req.Model = PreferredModel
	out, err := gen.Complete(ctx, req)
	var app *core.AppError
	if err != nil && errors.As(err, &app) && app.Code == core.CodeNotFound {
		req.Model = ""
		out, err = gen.Complete(ctx, req)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "", core.Errorf(core.CodeToolFailed, "The model took too long. Try a shorter piece or a smaller model")
	}
	return out, err
}

// clean makes a name or a model's sentence safe to show and to send: one line,
// no control or bidi characters, no quotes to break out of, capped.
func clean(s string, max int) string {
	var b strings.Builder
	space := false
	n := 0
	for _, r := range s {
		if unicode.IsSpace(r) || unicode.IsControl(r) || r == '"' || r == '`' || r == '<' || r == '>' || r == '{' || r == '}' {
			space = b.Len() > 0
			continue
		}
		if unicode.Is(unicode.Cf, r) {
			continue
		}
		if space {
			b.WriteByte(' ')
			n++
			space = false
		}
		if n >= max {
			break
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

// decode reads one JSON object strictly: unknown fields, trailing text and
// oversize replies are refused.
func decode(reply string, into any) error {
	if len(reply) > MaxReplyBytes {
		return errGarbage
	}
	s := strings.TrimSpace(reply)
	// models sometimes fence their answer even when told not to
	s = strings.TrimPrefix(strings.TrimPrefix(s, "```json"), "```")
	s = strings.TrimSpace(strings.TrimSuffix(s, "```"))
	d := json.NewDecoder(strings.NewReader(s))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err != nil {
		return errGarbage
	}
	if d.More() {
		return errGarbage
	}
	return nil
}

var errGarbage = core.Errorf(core.CodeToolFailed, "The model didn't answer in a form Ask can use. Try asking again")

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

func barName(bar float64) string { return fmt.Sprintf("bar %g", math.Round(bar*4)/4+1) }
