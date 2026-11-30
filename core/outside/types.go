// Package outside makes programs the user registers into Toolbox tools
// (Phase 24, SPEC.md). A tool is described by a manifest
// (toolbox-tool.json); it runs at one of three levels: launch (open the
// program), command (a command line per job, described by the manifest) or
// protocol (a program speaking TTP 1, JSON lines on stdio).
//
// This file is the frozen contract (Wave 0): types, validation and option
// decoding. template.go, checks.go, command.go and protocol.go hold the
// runners; store.go the registry file.
package outside

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"toolbox/core"
)

// Limits and names.
const (
	ManifestVersion = 1
	ManifestName    = "toolbox-tool.json"
	ModulePrefix    = "ext-"
	MaxTools        = 50
	MaxOptions      = 24
	MaxExtensions   = 64
	MaxChecks       = 8
	MaxProduces     = 12
	MaxVars         = 12
	MaxConcurrency  = 4
	MaxInputsCap    = 5000
	MaxTableRows    = 5000
	MaxTableColumns = 12
	// MaxLine is the longest stdout line a runner reads whole (longer lines
	// are cut and logged; a JSON line that long is an error).
	MaxLine = 1 << 20
)

// Kinds.
const (
	KindLaunch   = "launch"
	KindCommand  = "command"
	KindProtocol = "protocol"
)

// Option types.
const (
	OptNumber = "number"
	OptText   = "text"
	OptBool   = "bool"
	OptChoice = "choice"
	OptFile   = "file"
	OptFolder = "folder"
)

var (
	idPattern     = regexp.MustCompile(`^[a-z][a-z0-9-]{1,30}$`)
	optIDPattern  = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	varPattern    = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	rolePattern   = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)
	extPattern    = regexp.MustCompile(`^\.[a-z0-9]{1,10}$`)
	knownCategory = []core.Category{core.CategoryMedia, core.CategoryAudio, core.CategoryImage, core.CategoryDocument, core.CategoryAI, core.CategoryUtility}
)

// ModuleID is the module ID of the outside tool with manifest id `id`.
func ModuleID(id string) string { return ModulePrefix + id }

// ToolID is the manifest id of an outside tool's module ID ("" when it isn't one).
func ToolID(moduleID string) string {
	if !strings.HasPrefix(moduleID, ModulePrefix) {
		return ""
	}
	return strings.TrimPrefix(moduleID, ModulePrefix)
}

// Accepts says which files a tool takes.
type Accepts struct {
	// Extensions are lowercase with a leading dot. Empty = the tool takes no
	// files (a launch tool, or a command with no {input}).
	Extensions []string `json:"extensions"`
	// MaxInputs caps inputs per submission (0 = 500).
	MaxInputs int `json:"maxInputs,omitempty"`
	// PerFile makes one job per input ({input}); else one job gets every
	// input ({inputs}).
	PerFile bool `json:"perFile,omitempty"`
}

// Option is one setting of a tool, shown in its view and step editor and
// passed to it as {opt_<id>} (command) or params.options (protocol).
type Option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Type  string `json:"type"`
	Help  string `json:"help,omitempty"`
	// Default is a JSON value of the option's type.
	Default json.RawMessage `json:"default,omitempty"`
	Min     *float64        `json:"min,omitempty"`
	Max     *float64        `json:"max,omitempty"`
	Step    *float64        `json:"step,omitempty"`
	// Choices are [value, label] pairs (choice options).
	Choices [][2]string `json:"choices,omitempty"`
	Primary bool        `json:"primary,omitempty"`
}

// Check is a condition the tool needs. Exactly one of Exists, Runs and
// Version is set. Runs must exit 0 within 10 s; Version's output (stdout
// and stderr) must match Match.
type Check struct {
	Exists  string   `json:"exists,omitempty"`
	Runs    []string `json:"runs,omitempty"`
	Version []string `json:"version,omitempty"`
	Match   string   `json:"match,omitempty"`
	Message string   `json:"message"`
	Hint    string   `json:"hint,omitempty"`
}

// ProgressRule reads progress from a command's output lines: one capture
// group divided by Scale (default 100), or two groups done/total.
type ProgressRule struct {
	Regex string  `json:"regex"`
	Scale float64 `json:"scale,omitempty"`
}

// OutputRule picks a command's outputs: files new in {output_dir} after
// the run that match Glob (default "*").
type OutputRule struct {
	Glob string `json:"glob,omitempty"`
}

// Manifest is toolbox-tool.json (version 1).
type Manifest struct {
	V            int                `json:"v"`
	ID           string             `json:"id"`
	Name         string             `json:"name"`
	Tagline      string             `json:"tagline,omitempty"`
	Description  string             `json:"description,omitempty"`
	Icon         string             `json:"icon,omitempty"`
	Category     string             `json:"category,omitempty"`
	Kind         string             `json:"kind"`
	Accepts      Accepts            `json:"accepts"`
	OutputSubdir string             `json:"outputSubdir,omitempty"`
	Concurrency  int                `json:"concurrency,omitempty"`
	Run          []string           `json:"run,omitempty"`
	Launch       []string           `json:"launch,omitempty"`
	Cwd          string             `json:"cwd,omitempty"`
	Env          map[string]string  `json:"env,omitempty"`
	Options      []Option           `json:"options,omitempty"`
	Checks       []Check            `json:"checks,omitempty"`
	Produces     []core.StepProduct `json:"produces,omitempty"`
	Vars         []core.StepVar     `json:"vars,omitempty"`
	// Command only.
	Progress *ProgressRule `json:"progress,omitempty"`
	Outputs  *OutputRule   `json:"outputs,omitempty"`
	OK       []int         `json:"ok,omitempty"`
	// Detect (catalogue entries only) lists files, relative to a folder,
	// that identify the tool there ("desktop_app/workers/pipeline.py").
	Detect []string `json:"detect,omitempty"`
}

// Registration is one entry of the registry file (<support>/outside-tools/tools.json).
type Registration struct {
	ID  string `json:"id"`
	Dir string `json:"dir"`
	// Source is "folder" (the folder's own toolbox-tool.json), "catalog:<name>"
	// or "file:<path>" (a manifest written in Settings, stored in
	// <support>/outside-tools/<id>/toolbox-tool.json).
	Source  string `json:"source"`
	Enabled bool   `json:"enabled"`
	Added   int64  `json:"added"`
	// Approved is ApprovalHash of the commands the user approved.
	Approved string `json:"approved"`
}

// CheckResult is one check's outcome.
type CheckResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message"`
	Hint    string `json:"hint"`
}

// ToolInfo is a registered tool as Settings lists it.
type ToolInfo struct {
	ID       string `json:"id"`
	ModuleID string `json:"moduleId"`
	Name     string `json:"name"`
	Icon     string `json:"icon"`
	Kind     string `json:"kind"`
	Dir      string `json:"dir"`
	Source   string `json:"source"`
	Enabled  bool   `json:"enabled"`
	Added    int64  `json:"added"`
	// Status is a core.Outside* status, or StatusInvalid.
	Status  string `json:"status"`
	Message string `json:"message"`
	Hint    string `json:"hint"`
	// Command, Launch and Cwd are what Toolbox runs (expanded; job values
	// such as {input} stay as written).
	Command []string `json:"command"`
	Launch  []string `json:"launch"`
	Cwd     string   `json:"cwd"`
}

// StatusInvalid is a ToolInfo status: the manifest can't be read or isn't valid.
const StatusInvalid = "invalid"

// Candidate is what adding a folder would register, for the consent card.
type Candidate struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Dir    string `json:"dir"`
	Source string `json:"source"`
	// Command, Launch and Cwd as ToolInfo.
	Command []string `json:"command"`
	Launch  []string `json:"launch"`
	Cwd     string   `json:"cwd"`
	// Hash is the ApprovalHash to pass back to Add/Approve.
	Hash string `json:"hash"`
	// Problem is why it can't be added ("" = it can).
	Problem string `json:"problem"`
	// Checks are the tool's checks evaluated in that folder.
	Checks []CheckResult `json:"checks"`
}

// Parse decodes and validates a manifest (unknown fields are refused).
func Parse(data []byte) (Manifest, error) {
	var m Manifest
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&m); err != nil {
		return Manifest{}, fmt.Errorf("read the manifest: %w", err)
	}
	m.Normalize()
	if err := m.Validate(); err != nil {
		return Manifest{}, err
	}
	return m, nil
}

// Normalize lowercases extensions and fills defaults.
func (m *Manifest) Normalize() {
	for i, e := range m.Accepts.Extensions {
		e = strings.ToLower(strings.TrimSpace(e))
		if e != "" && !strings.HasPrefix(e, ".") {
			e = "." + e
		}
		m.Accepts.Extensions[i] = e
	}
	if m.Accepts.Extensions == nil {
		m.Accepts.Extensions = []string{}
	}
	if m.Accepts.MaxInputs == 0 {
		m.Accepts.MaxInputs = 500
	}
	if m.Concurrency == 0 {
		m.Concurrency = 1
	}
	if m.Category == "" {
		m.Category = string(core.CategoryUtility)
	}
	if m.Icon == "" {
		m.Icon = "box"
	}
	if m.Kind == KindCommand {
		if len(m.OK) == 0 {
			m.OK = []int{0}
		}
		if m.Outputs == nil {
			m.Outputs = &OutputRule{}
		}
		if m.Outputs.Glob == "" {
			m.Outputs.Glob = "*"
		}
	}
	if m.Progress != nil && m.Progress.Scale == 0 {
		m.Progress.Scale = 100
	}
	if m.Options == nil {
		m.Options = []Option{}
	}
	if m.Checks == nil {
		m.Checks = []Check{}
	}
	if m.Produces == nil {
		m.Produces = []core.StepProduct{}
	}
	if m.Vars == nil {
		m.Vars = []core.StepVar{}
	}
}

func textOK(s string, max int) bool { return len([]rune(s)) <= max && !strings.ContainsAny(s, "\x00") }

// Validate checks everything that doesn't need the tool folder (see
// ValidateFor for the run command's program).
func (m Manifest) Validate() error {
	bad := func(format string, args ...any) error {
		return core.ValidationError("This tool's manifest isn't valid: "+fmt.Sprintf(format, args...), nil)
	}
	if m.V != ManifestVersion {
		return bad("version %d isn't supported (Toolbox reads version %d)", m.V, ManifestVersion)
	}
	if !idPattern.MatchString(m.ID) {
		return bad("the id %q must be 2 to 31 lowercase letters, digits or dashes, starting with a letter", m.ID)
	}
	if strings.TrimSpace(m.Name) == "" || !textOK(m.Name, 40) {
		return bad("the name must be 1 to 40 characters")
	}
	if !textOK(m.Tagline, 120) || !textOK(m.Description, 1000) || !textOK(m.Icon, 40) {
		return bad("the tagline, description or icon is too long")
	}
	if !slices.Contains(knownCategory, core.Category(m.Category)) {
		return bad("unknown category %q", m.Category)
	}
	switch m.Kind {
	case KindLaunch:
		if len(m.Launch) == 0 {
			return bad("a launch tool needs a launch command")
		}
	case KindCommand, KindProtocol:
		if len(m.Run) == 0 {
			return bad("a %s tool needs a run command", m.Kind)
		}
	default:
		return bad("unknown kind %q", m.Kind)
	}
	for _, argv := range [][]string{m.Run, m.Launch} {
		if len(argv) > 64 {
			return bad("a command has more than 64 words")
		}
		for _, w := range argv {
			if !textOK(w, 2000) {
				return bad("a command word is too long")
			}
		}
		if len(argv) > 0 && strings.Contains(argv[0], "{inputs}") {
			return bad("a command can't start with {inputs}")
		}
	}
	if len(m.Accepts.Extensions) > MaxExtensions {
		return bad("more than %d extensions", MaxExtensions)
	}
	for _, e := range m.Accepts.Extensions {
		if !extPattern.MatchString(e) {
			return bad("the extension %q isn't valid", e)
		}
	}
	if m.Accepts.MaxInputs < 0 || m.Accepts.MaxInputs > MaxInputsCap {
		return bad("maxInputs must be 1 to %d", MaxInputsCap)
	}
	if m.Concurrency < 1 || m.Concurrency > MaxConcurrency {
		return bad("concurrency must be 1 to %d", MaxConcurrency)
	}
	if m.OutputSubdir != "" && (!textOK(m.OutputSubdir, 60) || strings.ContainsAny(m.OutputSubdir, `/\:*?"<>|`) || strings.HasPrefix(m.OutputSubdir, ".")) {
		return bad("outputSubdir must be one folder name")
	}
	if len(m.Env) > 32 {
		return bad("more than 32 environment variables")
	}
	for k, v := range m.Env {
		if k == "" || strings.ContainsAny(k, "=\x00") || !textOK(v, 2000) {
			return bad("the environment variable %q isn't valid", k)
		}
	}
	if len(m.Options) > MaxOptions {
		return bad("more than %d options", MaxOptions)
	}
	seen := map[string]bool{}
	for _, o := range m.Options {
		if err := o.validate(); err != nil {
			return bad("option %q: %v", o.ID, err)
		}
		if seen[o.ID] {
			return bad("two options are called %q", o.ID)
		}
		seen[o.ID] = true
	}
	if len(m.Checks) > MaxChecks {
		return bad("more than %d checks", MaxChecks)
	}
	for i, c := range m.Checks {
		n := 0
		if c.Exists != "" {
			n++
		}
		if len(c.Runs) > 0 {
			n++
		}
		if len(c.Version) > 0 {
			n++
		}
		if n != 1 {
			return bad("check %d must have exactly one of exists, runs and version", i+1)
		}
		if len(c.Version) > 0 {
			if c.Match == "" {
				return bad("check %d: a version check needs match", i+1)
			}
			if _, err := regexp.Compile(c.Match); err != nil {
				return bad("check %d: match isn't a valid pattern", i+1)
			}
		}
		if strings.TrimSpace(c.Message) == "" || !textOK(c.Message, 200) || !textOK(c.Hint, 300) {
			return bad("check %d needs a message (and a hint of at most 300 characters)", i+1)
		}
	}
	if len(m.Produces) > MaxProduces {
		return bad("more than %d produces entries", MaxProduces)
	}
	for _, p := range m.Produces {
		if p.Role != "" && !rolePattern.MatchString(p.Role) {
			return bad("the role %q isn't valid", p.Role)
		}
		if !textOK(p.Label, 60) {
			return bad("a produces label is too long")
		}
	}
	if len(m.Vars) > MaxVars {
		return bad("more than %d vars", MaxVars)
	}
	for _, v := range m.Vars {
		if !varPattern.MatchString(v.Name) {
			return bad("the variable name %q isn't valid", v.Name)
		}
	}
	if m.Progress != nil {
		re, err := regexp.Compile(m.Progress.Regex)
		if err != nil || (re.NumSubexp() != 1 && re.NumSubexp() != 2) {
			return bad("progress.regex must be a pattern with one or two groups")
		}
		if m.Progress.Scale <= 0 {
			return bad("progress.scale must be positive")
		}
	}
	if m.Outputs != nil && m.Outputs.Glob != "" {
		if strings.ContainsAny(m.Outputs.Glob, `/\`) {
			return bad("outputs.glob must be a file name pattern")
		}
	}
	if len(m.Detect) > 8 {
		return bad("more than 8 detect entries")
	}
	for _, d := range m.Detect {
		if d == "" || strings.Contains(d, "..") || strings.HasPrefix(d, "/") || strings.Contains(d, ":") {
			return bad("detect entries must be paths inside the folder")
		}
	}
	return nil
}

func (o Option) validate() error {
	if !optIDPattern.MatchString(o.ID) {
		return fmt.Errorf("the id must be lowercase letters, digits or _")
	}
	if strings.TrimSpace(o.Label) == "" || !textOK(o.Label, 60) || !textOK(o.Help, 300) {
		return fmt.Errorf("the label must be 1 to 60 characters (help at most 300)")
	}
	switch o.Type {
	case OptNumber:
		if o.Min != nil && o.Max != nil && *o.Min > *o.Max {
			return fmt.Errorf("min is above max")
		}
		if o.Step != nil && *o.Step <= 0 {
			return fmt.Errorf("step must be positive")
		}
	case OptChoice:
		if len(o.Choices) == 0 || len(o.Choices) > 50 {
			return fmt.Errorf("a choice needs 1 to 50 choices")
		}
		for _, c := range o.Choices {
			if c[0] == "" || !textOK(c[0], 100) || !textOK(c[1], 100) {
				return fmt.Errorf("a choice's value or label isn't valid")
			}
		}
	case OptText, OptBool, OptFile, OptFolder:
	default:
		return fmt.Errorf("unknown type %q", o.Type)
	}
	if len(o.Default) > 0 {
		if _, err := o.value(o.Default); err != nil {
			return fmt.Errorf("the default: %w", err)
		}
	}
	return nil
}

// DefaultValue is the option's default as a Go value (float64, string or
// bool); the zero value of its type when the manifest has none.
func (o Option) DefaultValue() any {
	if len(o.Default) > 0 {
		if v, err := o.value(o.Default); err == nil {
			return v
		}
	}
	switch o.Type {
	case OptNumber:
		if o.Min != nil {
			return *o.Min
		}
		return 0.0
	case OptBool:
		return false
	case OptChoice:
		if len(o.Choices) > 0 {
			return o.Choices[0][0]
		}
	}
	return ""
}

// value decodes raw as this option's value and checks it.
func (o Option) value(raw json.RawMessage) (any, error) {
	switch o.Type {
	case OptNumber:
		var f float64
		if err := json.Unmarshal(raw, &f); err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil, fmt.Errorf("%s must be a number", o.Label)
		}
		if o.Min != nil && f < *o.Min {
			return nil, fmt.Errorf("%s must be at least %v", o.Label, *o.Min)
		}
		if o.Max != nil && f > *o.Max {
			return nil, fmt.Errorf("%s must be at most %v", o.Label, *o.Max)
		}
		return f, nil
	case OptBool:
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return nil, fmt.Errorf("%s must be on or off", o.Label)
		}
		return b, nil
	default:
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return nil, fmt.Errorf("%s must be text", o.Label)
		}
		if !textOK(s, 4000) {
			return nil, fmt.Errorf("%s is too long", o.Label)
		}
		if o.Type == OptChoice {
			ok := false
			for _, c := range o.Choices {
				if c[0] == s {
					ok = true
				}
			}
			if !ok {
				return nil, fmt.Errorf("%s can't be %q", o.Label, s)
			}
		}
		return s, nil
	}
}

// Defaults returns every option's default, by id.
func (m Manifest) Defaults() map[string]any {
	out := make(map[string]any, len(m.Options))
	for _, o := range m.Options {
		out[o.ID] = o.DefaultValue()
	}
	return out
}

// DecodeOptions reads a job's options (a JSON object of option id → value;
// missing options take their defaults, unknown ones are refused) and
// checks every value. "" or "null" means all defaults.
func (m Manifest) DecodeOptions(raw json.RawMessage) (map[string]any, error) {
	out := m.Defaults()
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return out, nil
	}
	var in map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &in); err != nil {
		return nil, core.ValidationError("The options can't be read", nil)
	}
	for id, v := range in {
		idx := slices.IndexFunc(m.Options, func(o Option) bool { return o.ID == id })
		if idx < 0 {
			return nil, core.ValidationError(fmt.Sprintf("%s has no option %q", m.Name, id), nil)
		}
		val, err := m.Options[idx].value(v)
		if err != nil {
			return nil, core.ValidationError(err.Error(), map[string]string{id: err.Error()})
		}
		out[id] = val
	}
	return out, nil
}

// Info is the descriptor's view of the manifest (status fields left for the caller).
func (m Manifest) Info(dir string) core.OutsideInfo {
	opts := make([]core.OutsideOption, 0, len(m.Options))
	for _, o := range m.Options {
		w := core.OutsideOption{ID: o.ID, Label: o.Label, Type: o.Type, Help: o.Help, Min: o.Min, Max: o.Max, Step: o.Step,
			Choices: []core.OutsideChoice{}, Primary: o.Primary}
		switch v := o.DefaultValue().(type) {
		case float64:
			w.DefaultNum = v
		case bool:
			w.DefaultBool = v
		case string:
			w.DefaultText = v
		}
		for _, c := range o.Choices {
			w.Choices = append(w.Choices, core.OutsideChoice{Value: c[0], Label: c[1]})
		}
		opts = append(opts, w)
	}
	return core.OutsideInfo{Tool: m.ID, Kind: m.Kind, Options: opts, CanLaunch: len(m.Launch) > 0, Dir: dir, Status: core.OutsideUnchecked}
}

// Descriptor is the module descriptor of the tool (Outside set from Info).
func (m Manifest) Descriptor(dir string) core.Descriptor {
	info := m.Info(dir)
	exts := append([]string{}, m.Accepts.Extensions...)
	maxIn := m.Accepts.MaxInputs
	if m.Kind == KindLaunch {
		maxIn = 0
	}
	return core.Descriptor{
		ID: ModuleID(m.ID), Name: m.Name, Tagline: m.Tagline, Description: m.Description, Icon: m.Icon,
		Category: core.Category(m.Category), Status: core.StatusReady,
		Accepts:  core.Accepts{Extensions: exts},
		Requires: []string{}, Recommends: []string{}, Parts: []string{},
		OutputSubdir: m.OutputSubdir, Order: 900,
		SplitInputs: m.Accepts.PerFile, MaxConcurrent: m.Concurrency, MaxInputs: maxIn,
		JobLess: m.Kind == KindLaunch,
		Outside: &info,
	}
}
