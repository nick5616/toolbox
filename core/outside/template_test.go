package outside

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"toolbox/core"
)

func tv() Vars {
	return Vars{
		ToolDir: filepath.FromSlash("/t/tool"), AdapterDir: filepath.FromSlash("/t/adapter"), DataDir: filepath.FromSlash("/t/data"),
		TempDir: filepath.FromSlash("/t/tmp"), OutputDir: filepath.FromSlash("/t/out"),
		Inputs:  []string{"/in/a{x}.wav"},
		Options: map[string]any{"q": 5.0, "f": 0.25, "loud": true, "name": "hi there", "big": 1e21},
		Extra:   map[string]string{"title": "My {y} song"},
	}
}

func TestExpand(t *testing.T) {
	sep := string(filepath.Separator)
	two := tv()
	two.Inputs = []string{"/in/a.wav", "/in/b.wav"}
	none := tv()
	none.Inputs = nil
	cases := []struct {
		name string
		tpl  []string
		v    Vars
		want []string
		err  string
	}{
		{"folders and separators", []string{"{tool_dir}/bin/x", "--in", "--out={output_dir}/r/s", "a/b"},
			tv(), []string{tv().ToolDir + sep + "bin" + sep + "x", "--in", "--out=" + tv().OutputDir + sep + "r" + sep + "s", "a/b"}, ""},
		{"input value kept", []string{"--f", "{input}"}, tv(), []string{"--f", "/in/a{x}.wav"}, ""},
		{"options", []string{"{opt_q}", "{opt_f}", "{opt_loud}", "{opt_name}", "{opt_big}"}, tv(),
			[]string{"5", "0.25", "true", "hi there", "1000000000000000000000"}, ""},
		{"extra not re-expanded", []string{"t={title}"}, tv(), []string{"t=My {y} song"}, ""},
		{"inputs fan out", []string{"x", "{inputs}", "y"}, two, []string{"x", "/in/a.wav", "/in/b.wav", "y"}, ""},
		{"inputs none", []string{"x", "{inputs}"}, none, []string{"x"}, ""},
		{"inputs inside a word", []string{"--f={inputs}"}, two, nil, "{inputs}"},
		{"input needs one", []string{"{input}"}, two, nil, "{input} needs exactly one input"},
		{"input none", []string{"{input}"}, none, nil, "{input} needs exactly one input"},
		{"unknown option", []string{"{opt_nope}"}, tv(), nil, "opt_nope"},
		{"unknown var", []string{"{nope}"}, tv(), nil, "{nope}"},
		{"builtin wins over extra", []string{"{tool_dir}"}, func() Vars { v := tv(); v.Extra = map[string]string{"tool_dir": "evil"}; return v }(),
			[]string{tv().ToolDir}, ""},
		{"escaped braces", []string{"{{x}}"}, tv(), []string{"{x}"}, ""},
		{"absolute template converted", []string{"/usr/bin/x"}, tv(), []string{filepath.FromSlash("/usr/bin/x")}, ""},
		{"flag slash untouched", []string{"--in/out"}, tv(), []string{"--in/out"}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := Expand(c.tpl, c.v)
			if c.err != "" {
				if err == nil || !strings.Contains(err.Error(), c.err) {
					t.Fatalf("err = %v, want %q", err, c.err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %q want %q", got, c.want)
			}
		})
	}
}

func TestExpandWord(t *testing.T) {
	got, err := ExpandWord("{data_dir}/cache/{opt_q}", tv())
	if err != nil || got != tv().DataDir+filepath.FromSlash("/cache/5") {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := ExpandWord("{inputs}", tv()); err == nil {
		t.Fatal("{inputs} in ExpandWord should fail")
	}
}

func TestProgram(t *testing.T) {
	dir := t.TempDir()
	prog := filepath.Join(dir, "bin", "tool.exe")
	_ = os.MkdirAll(filepath.Dir(prog), 0o755)
	_ = os.WriteFile(prog, []byte("x"), 0o755)

	m := Manifest{Kind: KindCommand, Run: []string{"{tool_dir}/bin/tool.exe", "--x"}}
	got, err := Program(m, dir, "")
	if err != nil || got != prog {
		t.Fatalf("%q %v", got, err)
	}
	launch := Manifest{Kind: KindLaunch, Launch: []string{"{tool_dir}/bin/tool.exe"}}
	if got, err := Program(launch, dir, ""); err != nil || got != prog {
		t.Fatalf("launch: %q %v", got, err)
	}
	if _, err := Program(Manifest{Kind: KindCommand, Run: []string{"python", "x.py"}}, dir, ""); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("bare name: %v", err)
	}
	if _, err := Program(Manifest{Kind: KindCommand, Run: []string{"{tool_dir}/missing.exe"}}, dir, ""); err == nil {
		t.Fatal("missing file should fail")
	}
	if _, err := Program(Manifest{Kind: KindCommand, Run: []string{"{tool_dir}/bin"}}, dir, ""); err == nil {
		t.Fatal("folder should fail")
	}
	if _, err := Program(Manifest{Kind: KindCommand, Run: []string{"{input}"}}, dir, ""); err == nil {
		t.Fatal("job var in program should fail")
	}
}

func TestCommandsAndHash(t *testing.T) {
	m := Manifest{Kind: KindCommand,
		Run:    []string{"{tool_dir}/run.exe", "{adapter_dir}/a", "{input}", "{inputs}", "{temp_dir}/x", "{opt_q}", "{title}", "{data_dir}"},
		Launch: []string{"{tool_dir}/app.exe"}, Cwd: "{tool_dir}/work", Env: map[string]string{"B": "{tool_dir}", "A": "1"}}
	run, launch, cwd := Commands(m, "/T", "/A", "/D")
	sep := string(filepath.Separator)
	want := []string{"/T" + sep + "run.exe", "/A" + sep + "a", "{input}", "{inputs}", "{temp_dir}" + sep + "x", "{opt_q}", "{title}", "/D"}
	if !reflect.DeepEqual(run, want) {
		t.Fatalf("run %q want %q", run, want)
	}
	if len(launch) != 1 || launch[0] != "/T"+sep+"app.exe" || cwd != "/T"+sep+"work" {
		t.Fatalf("launch %q cwd %q", launch, cwd)
	}
	_, _, cwd2 := Commands(Manifest{Run: []string{"x"}}, "/T", "", "")
	if cwd2 != "" {
		t.Fatal("empty cwd stays empty")
	}

	base := ApprovalHash(m, "/T", "/A", "/D")
	if len(base) != 64 || base != ApprovalHash(m, "/T", "/A", "/D") {
		t.Fatal("hash not stable")
	}
	mut := func(f func(*Manifest)) Manifest {
		c := m
		c.Run = append([]string{}, m.Run...)
		c.Env = map[string]string{"B": "{tool_dir}", "A": "1"}
		f(&c)
		return c
	}
	changed := map[string]string{
		"run":    ApprovalHash(mut(func(c *Manifest) { c.Run[1] = "other" }), "/T", "/A", "/D"),
		"launch": ApprovalHash(mut(func(c *Manifest) { c.Launch = []string{"x"} }), "/T", "/A", "/D"),
		"cwd":    ApprovalHash(mut(func(c *Manifest) { c.Cwd = "/x" }), "/T", "/A", "/D"),
		"env":    ApprovalHash(mut(func(c *Manifest) { c.Env["A"] = "2" }), "/T", "/A", "/D"),
		"envkey": ApprovalHash(mut(func(c *Manifest) { c.Env["C"] = "2" }), "/T", "/A", "/D"),
		"folder": ApprovalHash(m, "/T2", "/A", "/D"),
		"adapt":  ApprovalHash(m, "/T", "/A2", "/D"),
		"data":   ApprovalHash(m, "/T", "/A", "/D2"),
	}
	for name, h := range changed {
		if h == base {
			t.Errorf("%s change didn't change the hash", name)
		}
	}
	// Same env in another map order hashes the same.
	if ApprovalHash(mut(func(c *Manifest) {}), "/T", "/A", "/D") != base {
		t.Error("hash depends on map order")
	}
}
