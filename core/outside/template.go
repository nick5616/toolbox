package outside

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"toolbox/core"
)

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

// errStub marks stubs still waiting for their work package (store.go uses it).
var errStub = errors.New("outside: not implemented yet")

var (
	folderVars = []string{"tool_dir", "adapter_dir", "data_dir", "temp_dir", "output_dir"}
	driveStart = regexp.MustCompile(`^[A-Za-z]:/`)
)

// tok is a piece of a template word: literal text or a {name} reference.
type tok struct {
	ref string // set for a reference
	lit string // literal text (already unescaped)
	raw string // the source text as written
}

// tokenize splits a word with core's template syntax: "{{" and "}}" are
// literal braces, a "{name}" with a valid variable name is a reference, any
// other "{" is literal. Substituted values are never tokenized again.
func tokenize(s string) []tok {
	var out []tok
	for i := 0; i < len(s); {
		c := s[i]
		switch {
		case c == '{' && i+1 < len(s) && s[i+1] == '{':
			out = append(out, tok{lit: "{", raw: "{{"})
			i += 2
		case c == '}' && i+1 < len(s) && s[i+1] == '}':
			out = append(out, tok{lit: "}", raw: "}}"})
			i += 2
		case c == '{':
			if end := strings.IndexByte(s[i+1:], '}'); end >= 0 && core.VarName.MatchString(s[i+1:i+1+end]) {
				out = append(out, tok{ref: s[i+1 : i+1+end], raw: s[i : i+end+2]})
				i += end + 2
				continue
			}
			out = append(out, tok{lit: "{", raw: "{"})
			i++
		default:
			j := i + 1
			for j < len(s) && s[j] != '{' && s[j] != '}' {
				j++
			}
			out = append(out, tok{lit: s[i:j], raw: s[i:j]})
			i = j
		}
	}
	return out
}

// namesPath reports whether a template word is a path: it uses a folder
// variable or starts like an absolute path.
func namesPath(toks []tok, word string) bool {
	for _, t := range toks {
		if t.ref != "" && slices.Contains(folderVars, t.ref) {
			return true
		}
	}
	return strings.HasPrefix(word, "/") || driveStart.MatchString(word)
}

func (v Vars) folder(name string) (string, bool) {
	switch name {
	case "tool_dir":
		return v.ToolDir, true
	case "adapter_dir":
		return v.AdapterDir, true
	case "data_dir":
		return v.DataDir, true
	case "temp_dir":
		return v.TempDir, true
	case "output_dir":
		return v.OutputDir, true
	}
	return "", false
}

func optionText(x any) string {
	switch t := x.(type) {
	case string:
		return t
	case bool:
		return strconv.FormatBool(t)
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(t), 'f', -1, 32)
	case int:
		return strconv.Itoa(t)
	case int64:
		return strconv.FormatInt(t, 10)
	case nil:
		return ""
	}
	return fmt.Sprint(x)
}

func (v Vars) resolve(name string) (string, error) {
	if s, ok := v.folder(name); ok {
		return s, nil
	}
	switch {
	case name == "input":
		if len(v.Inputs) != 1 {
			return "", core.ValidationError("{input} needs exactly one input", nil)
		}
		return v.Inputs[0], nil
	case name == "inputs":
		return "", core.ValidationError("{inputs} must be a word on its own", nil)
	case strings.HasPrefix(name, "opt_"):
		if x, ok := v.Options[strings.TrimPrefix(name, "opt_")]; ok {
			return optionText(x), nil
		}
		return "", core.ValidationError(fmt.Sprintf("{%s} isn't an option of this tool", name), nil)
	}
	if s, ok := v.Extra[name]; ok {
		return s, nil
	}
	return "", core.ValidationError(fmt.Sprintf("{%s} isn't a known variable", name), nil)
}

// expandWord expands one word. In partial mode only the tool, adapter and
// data folders are expanded and everything else stays as written.
func expandWord(s string, v Vars, partial bool) (string, error) {
	toks := tokenize(s)
	pathy := namesPath(toks, s)
	var b strings.Builder
	for _, t := range toks {
		switch {
		case t.ref == "":
			switch {
			case partial && t.raw != t.lit:
				b.WriteString(t.raw)
			case pathy:
				b.WriteString(filepath.FromSlash(t.lit))
			default:
				b.WriteString(t.lit)
			}
		case partial:
			if t.ref == "tool_dir" || t.ref == "adapter_dir" || t.ref == "data_dir" {
				d, _ := v.folder(t.ref)
				b.WriteString(d)
			} else {
				b.WriteString(t.raw)
			}
		default:
			val, err := v.resolve(t.ref)
			if err != nil {
				return "", err
			}
			b.WriteString(val)
		}
	}
	return b.String(), nil
}

// Expand expands an argv template: every {var} in every word, "{inputs}"
// words into one word per input, and "/" into the OS separator in words
// that name paths. An unknown {var} is an error.
func Expand(tpl []string, v Vars) ([]string, error) {
	out := make([]string, 0, len(tpl)+len(v.Inputs))
	for _, w := range tpl {
		if w == "{inputs}" {
			out = append(out, v.Inputs...)
			continue
		}
		e, err := expandWord(w, v, false)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
}

// ExpandWord expands one word (no {inputs}).
func ExpandWord(s string, v Vars) (string, error) { return expandWord(s, v, false) }

// checkProgram requires an absolute path to an existing regular file.
func checkProgram(p string) error {
	if !filepath.IsAbs(p) {
		return core.ValidationError(fmt.Sprintf("The program %q isn't a full path", p), nil).
			WithHint("Start the command with {tool_dir} or write the program's full path; names such as python are never looked up")
	}
	st, err := os.Stat(p)
	if err != nil {
		return core.Errorf(core.CodeDependencyMissing, "%s can't be found", filepath.Base(p)).WithHint("Looked for " + p)
	}
	if !st.Mode().IsRegular() {
		return core.ValidationError(fmt.Sprintf("%s isn't a program", filepath.Base(p)), nil)
	}
	return nil
}

// Program returns the run command's program (its first word expanded for
// the tool folder) and checks it is an absolute path to a file. Bare
// program names are refused so PATH can't pick something else.
func Program(m Manifest, dir, adapterDir string) (string, error) {
	argv := m.Run
	if m.Kind == KindLaunch {
		argv = m.Launch
	}
	if len(argv) == 0 {
		return "", core.ValidationError("This tool has no command to run", nil)
	}
	p, err := expandWord(argv[0], Vars{ToolDir: dir, AdapterDir: adapterDir}, false)
	if err != nil {
		return "", err
	}
	if err := checkProgram(p); err != nil {
		return "", err
	}
	return p, nil
}

func partialArgv(tpl []string, v Vars) []string {
	out := make([]string, 0, len(tpl))
	for _, w := range tpl {
		e, _ := expandWord(w, v, true)
		out = append(out, e)
	}
	return out
}

// Commands returns the run and launch commands and the working folder as
// the consent card shows them: tool, adapter and data folders expanded, job
// values ({input}, {inputs}, {temp_dir}, {output_dir}, {opt_*}) as written.
func Commands(m Manifest, dir, adapterDir, dataDir string) (run, launch []string, cwd string) {
	v := Vars{ToolDir: dir, AdapterDir: adapterDir, DataDir: dataDir}
	run, launch = partialArgv(m.Run, v), partialArgv(m.Launch, v)
	if m.Cwd != "" {
		cwd, _ = expandWord(m.Cwd, v, true)
	}
	return run, launch, cwd
}

// ApprovalHash is the sha256 (hex) of Commands plus the environment: what
// the user approves. Any change to it needs a new approval.
func ApprovalHash(m Manifest, dir, adapterDir, dataDir string) string {
	run, launch, cwd := Commands(m, dir, adapterDir, dataDir)
	v := Vars{ToolDir: dir, AdapterDir: adapterDir, DataDir: dataDir}
	keys := make([]string, 0, len(m.Env))
	for k := range m.Env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	env := make([][2]string, 0, len(keys))
	for _, k := range keys {
		e, _ := expandWord(m.Env[k], v, true)
		env = append(env, [2]string{k, e})
	}
	b, _ := json.Marshal(struct {
		Run    []string    `json:"run"`
		Launch []string    `json:"launch"`
		Cwd    string      `json:"cwd"`
		Env    [][2]string `json:"env"`
	}{run, launch, cwd, env})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
