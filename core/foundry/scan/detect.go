package scan

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// detected is the stack and the suggested commands.
type detected struct {
	stack                  []string
	test, build, lint, dev []string
}

// has reports whether a root entry exists (case-insensitive name match).
type rootSet map[string]bool

func newRootSet(root []os.DirEntry) rootSet {
	r := rootSet{}
	for _, e := range root {
		r[strings.ToLower(e.Name())] = true
	}
	return r
}

func (r rootSet) has(names ...string) bool {
	for _, n := range names {
		if r[strings.ToLower(n)] {
			return true
		}
	}
	return false
}

func (r rootSet) hasExt(exts ...string) bool {
	for n := range r {
		for _, e := range exts {
			if strings.HasSuffix(n, e) {
				return true
			}
		}
	}
	return false
}

// readSmall reads up to 256 KiB of a root file ("" if missing).
func readSmall(dir, name string) string {
	f, err := os.Open(filepath.Join(dir, name))
	if err != nil {
		return ""
	}
	defer f.Close()
	b, _ := io.ReadAll(io.LimitReader(f, 256<<10))
	return string(b)
}

// detect finds the stack from root manifests (and, for the stack tags only,
// manifests one folder down among the tracked files: a Wails app keeps its
// package.json in frontend/) and suggests commands from the root.
func detect(dir string, rootEntries []os.DirEntry, tracked []string) detected {
	root := newRootSet(rootEntries)
	var d detected
	add := func(tags ...string) {
		for _, t := range tags {
			if !slices.Contains(d.stack, t) {
				d.stack = append(d.stack, t)
			}
		}
	}
	// What each manifest says about nested projects (stack tags only).
	nested := map[string]bool{}
	for _, p := range tracked {
		parts := strings.Split(p, "/")
		if len(parts) == 2 {
			nested[strings.ToLower(parts[1])] = true
		}
	}

	var cmds []cmdSet

	if root.has("go.mod") {
		add("go")
		cmds = append(cmds, cmdSet{test: sl("go", "test", "./..."), build: sl("go", "build", "./..."), lint: sl("go", "vet", "./...")})
	} else if nested["go.mod"] {
		add("go")
	}

	if root.has("package.json") {
		pm := nodePM(root)
		add("node", pm)
		cmds = append(cmds, nodeCommands(readSmall(dir, "package.json"), pm))
	} else if nested["package.json"] {
		add("node")
		switch {
		case nested["pnpm-lock.yaml"]:
			add("pnpm")
		case nested["yarn.lock"]:
			add("yarn")
		case nested["bun.lockb"], nested["bun.lock"]:
			add("bun")
		default:
			add("npm")
		}
	}

	if root.has("pyproject.toml", "requirements.txt", "setup.py", "setup.cfg", "pipfile") {
		pyproject := readSmall(dir, "pyproject.toml")
		reqs := readSmall(dir, "requirements.txt")
		uv := root.has("uv.lock") || strings.Contains(pyproject, "[tool.uv")
		add("python")
		if uv {
			add("uv")
		}
		pytest := strings.Contains(strings.ToLower(pyproject+"\n"+reqs), "pytest") || root.has("pytest.ini", "conftest.py")
		var c cmdSet
		switch {
		case pytest && uv:
			c.test = sl("uv", "run", "pytest")
		case pytest:
			c.test = sl("python", "-m", "pytest")
		default:
			c.test = sl("python", "-m", "unittest")
		}
		cmds = append(cmds, c)
	} else if nested["pyproject.toml"] || nested["requirements.txt"] {
		add("python")
	}

	if root.has("cargo.toml") {
		add("rust")
		cmds = append(cmds, cmdSet{test: sl("cargo", "test"), build: sl("cargo", "build"), lint: sl("cargo", "clippy")})
	} else if nested["cargo.toml"] {
		add("rust")
	}

	if root.hasExt(".csproj", ".sln", ".slnx") {
		add("dotnet")
		cmds = append(cmds, cmdSet{test: sl("dotnet", "test"), build: sl("dotnet", "build")})
	}
	if root.has("assets") && root.has("projectsettings") {
		add("unity")
	}
	if root.has("pom.xml") {
		add("java")
		cmds = append(cmds, cmdSet{test: sl("mvn", "test"), build: sl("mvn", "package")})
	} else if root.has("build.gradle", "build.gradle.kts") {
		add("java")
		cmds = append(cmds, cmdSet{test: sl("gradle", "test"), build: sl("gradle", "build")})
	}
	if root.has("gemfile") {
		add("ruby")
		if root.has("spec") {
			cmds = append(cmds, cmdSet{test: sl("bundle", "exec", "rspec")})
		} else {
			cmds = append(cmds, cmdSet{test: sl("bundle", "exec", "rake", "test")})
		}
	}
	if len(d.stack) == 0 && root.has("index.html") {
		add("html")
	}

	// Native commands first; Taskfile/Makefile targets fill what's left.
	cmds = append(cmds, taskCommands(dir, root))
	for _, c := range cmds {
		d.test = firstNonEmpty(d.test, c.test)
		d.build = firstNonEmpty(d.build, c.build)
		d.lint = firstNonEmpty(d.lint, c.lint)
		d.dev = firstNonEmpty(d.dev, c.dev)
	}
	if d.stack == nil {
		d.stack = []string{}
	}
	return d
}

type cmdSet struct{ test, build, lint, dev []string }

func sl(a ...string) []string { return a }

func firstNonEmpty(a, b []string) []string {
	if len(a) > 0 {
		return a
	}
	return b
}

func nodePM(root rootSet) string {
	switch {
	case root.has("pnpm-lock.yaml"):
		return "pnpm"
	case root.has("yarn.lock"):
		return "yarn"
	case root.has("bun.lockb", "bun.lock"):
		return "bun"
	}
	return "npm"
}

// nodeCommands suggests commands from package.json scripts.
func nodeCommands(pkgJSON, pm string) cmdSet {
	var pkg struct {
		Scripts map[string]string `json:"scripts"`
	}
	_ = json.Unmarshal([]byte(pkgJSON), &pkg)
	run := func(script string) []string {
		switch {
		case script == "test" && pm != "bun":
			return sl(pm, "test")
		case script == "start" && pm != "bun":
			return sl(pm, "start")
		case pm == "npm":
			return sl("npm", "run", script)
		case pm == "bun":
			return sl("bun", "run", script)
		}
		return sl(pm, "run", script)
	}
	pick := func(names ...string) []string {
		for _, n := range names {
			if s, ok := pkg.Scripts[n]; ok && strings.TrimSpace(s) != "" {
				if n == "test" && strings.Contains(s, "no test specified") {
					continue
				}
				return run(n)
			}
		}
		return nil
	}
	return cmdSet{
		test:  pick("test"),
		build: pick("build"),
		lint:  pick("lint", "typecheck", "check"),
		dev:   pick("dev", "start"),
	}
}

var (
	taskNameRe = regexp.MustCompile(`^  ([A-Za-z][A-Za-z0-9_:-]*):\s*(#.*)?$`)
	makeNameRe = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9_-]*)\s*:($|[^=])`)
)

// taskCommands reads Taskfile and Makefile targets named test, check, lint,
// typecheck, build or dev. They only count when the tool is installed.
func taskCommands(dir string, root rootSet) cmdSet {
	var c cmdSet
	set := func(prog string, names map[string]bool) {
		if _, err := exec.LookPath(prog); err != nil {
			return
		}
		cmd := func(n string) []string { return sl(prog, n) }
		for _, n := range []string{"test"} {
			if names[n] && c.test == nil {
				c.test = cmd(n)
			}
		}
		if names["build"] && c.build == nil {
			c.build = cmd("build")
		}
		for _, n := range []string{"lint", "typecheck", "check"} {
			if names[n] && c.lint == nil {
				c.lint = cmd(n)
			}
		}
		if names["dev"] && c.dev == nil {
			c.dev = cmd("dev")
		}
	}
	for _, f := range []string{"Taskfile.yml", "Taskfile.yaml", "taskfile.yml", "taskfile.yaml"} {
		if root.has(f) {
			set("task", targets(dir, f, taskNameRe, "tasks:"))
			break
		}
	}
	for _, f := range []string{"Makefile", "makefile", "GNUmakefile"} {
		if root.has(f) {
			set("make", targets(dir, f, makeNameRe, ""))
			break
		}
	}
	return c
}

// targets lists the wanted target names found in a file. When after is set,
// only lines after the first line equal to it count (Taskfile's "tasks:").
func targets(dir, name string, re *regexp.Regexp, after string) map[string]bool {
	out := map[string]bool{}
	f, err := os.Open(filepath.Join(dir, name))
	if err != nil {
		return out
	}
	defer f.Close()
	sc := bufio.NewScanner(io.LimitReader(f, 512<<10))
	armed := after == ""
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), " \t\r")
		if !armed {
			armed = line == after
			continue
		}
		if m := re.FindStringSubmatch(line); m != nil {
			switch m[1] {
			case "test", "check", "lint", "typecheck", "build", "dev":
				out[m[1]] = true
			}
		}
	}
	return out
}
