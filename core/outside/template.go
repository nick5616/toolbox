package outside

import "errors"

// W1 implements this file (Wave 0 stub: the signatures are frozen).

// Vars are what templates can name (SPEC §3.2).
type Vars struct {
	ToolDir    string // {tool_dir}
	AdapterDir string // {adapter_dir}
	DataDir    string // {data_dir}
	TempDir    string // {temp_dir}
	OutputDir  string // {output_dir}
	// Inputs is {inputs} (a word that is exactly "{inputs}" becomes one
	// argument per input); {input} is the one input of a per-file job.
	Inputs []string
	// Options are the decoded option values ({opt_<id>}): numbers are
	// written in their shortest form, bools as true/false.
	Options map[string]any
	// Extra are a pipeline run's variables ({name}), expanded with
	// core.ExpandVars after the built-ins.
	Extra map[string]string
}

// errStub marks Wave 0 stubs.
var errStub = errors.New("outside: not implemented yet")

// Expand expands an argv template: every {var} in every word, "{inputs}"
// words into one word per input, and "/" into the OS separator in words
// that name paths. An unknown {var} is an error.
func Expand(tpl []string, v Vars) ([]string, error) { return nil, errStub }

// ExpandWord expands one word (no {inputs}).
func ExpandWord(s string, v Vars) (string, error) { return "", errStub }

// Program returns the run command's program (its first word expanded for
// the tool folder) and checks it is an absolute path to a file. Bare
// program names are refused so PATH can't pick something else.
func Program(m Manifest, dir, adapterDir string) (string, error) { return "", errStub }

// Commands returns the run and launch commands and the working folder as
// the consent card shows them: tool, adapter and data folders expanded, job
// values ({input}, {inputs}, {temp_dir}, {output_dir}, {opt_*}) as written.
func Commands(m Manifest, dir, adapterDir, dataDir string) (run, launch []string, cwd string) {
	return nil, nil, ""
}

// ApprovalHash is the sha256 (hex) of Commands plus the environment: what
// the user approves. Any change to it needs a new approval.
func ApprovalHash(m Manifest, dir, adapterDir, dataDir string) string { return "" }
