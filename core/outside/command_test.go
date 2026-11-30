package outside

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func TestRunCommandProgress(t *testing.T) {
	cases := []struct {
		mode string
		rule ProgressRule
		want []float64
	}{
		{"progress1", ProgressRule{Regex: `(\d+)%`}, []float64{0.25, 0.5, 1}},
		{"progress1", ProgressRule{Regex: `(\d+)%`, Scale: 200}, []float64{0.125, 0.25, 1}},
		{"progress2", ProgressRule{Regex: `file (\d+)/(\d+)`}, []float64{0.25, 0.75}},
	}
	for _, c := range cases {
		t.Run(c.mode, func(t *testing.T) {
			m := fakeManifest(t, KindCommand, c.mode)
			rule := c.rule
			m.Progress = &rule
			m.Normalize()
			job := &fakeJob{}
			if err := RunCommand(context.Background(), m, fakeVars(t), job); err != nil {
				t.Fatal(err)
			}
			if len(job.progress) != len(c.want) {
				t.Fatalf("progress %v want %v", job.progress, c.want)
			}
			for i, w := range c.want {
				if job.progress[i] != w {
					t.Fatalf("progress %v want %v", job.progress, c.want)
				}
			}
			if !strings.Contains(job.msgs[0], "%") && !strings.Contains(job.msgs[0], "file") {
				t.Fatalf("message should be the line: %q", job.msgs[0])
			}
			if !job.hasLog("stdout: ") {
				t.Fatal("stdout should be logged")
			}
		})
	}
}

func TestRunCommandOutputs(t *testing.T) {
	v := fakeVars(t)
	v.Inputs = []string{filepath.Join(t.TempDir(), "in.wav")}
	// old.txt exists and gets changed; keep.txt exists and is untouched.
	_ = os.WriteFile(filepath.Join(v.OutputDir, "old.txt"), []byte("o"), 0o644)
	_ = os.WriteFile(filepath.Join(v.OutputDir, "keep.txt"), []byte("k"), 0o644)
	m := fakeManifest(t, KindCommand, "write", "{output_dir}")
	m.Outputs = &OutputRule{Glob: "*.txt"}
	m.Produces = []core.StepProduct{{Role: "text", Exts: []string{".txt"}}, {Role: "image", Exts: []string{".png"}}}
	job := &fakeJob{}
	if err := RunCommand(context.Background(), m, v, job); err != nil {
		t.Fatal(err)
	}
	if len(job.outputs) != 2 || filepath.Base(job.outputs[0]) != "a.txt" || filepath.Base(job.outputs[1]) != "old.txt" {
		t.Fatalf("outputs %v", job.outputs)
	}
	if len(job.from[0]) != 1 || job.from[0][0] != v.Inputs[0] {
		t.Fatalf("lineage %v", job.from)
	}
	res := job.result.(Result)
	if res.Summary != "2 files" || res.Vars == nil || len(res.Outputs) != 2 || res.Outputs[0].Role != "text" {
		t.Fatalf("result %+v", res)
	}

	// Default glob takes all new files and roles by extension.
	v2 := fakeVars(t)
	m2 := fakeManifest(t, KindCommand, "write", "{output_dir}")
	m2.Produces = m.Produces
	job2 := &fakeJob{}
	if err := RunCommand(context.Background(), m2, v2, job2); err != nil {
		t.Fatal(err)
	}
	res2 := job2.result.(Result)
	if len(res2.Outputs) != 4 || res2.Outputs[1].Role != "image" || res2.Outputs[2].Role != "" {
		t.Fatalf("result %+v", res2)
	}
}

func TestRunCommandExit(t *testing.T) {
	m := fakeManifest(t, KindCommand, "exit3")
	job := &fakeJob{}
	err := RunCommand(context.Background(), m, fakeVars(t), job)
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeToolFailed || ae.Message != "Fake exited with code 3" || !strings.Contains(ae.Hint, "boom line") {
		t.Fatalf("err = %#v", err)
	}
	if job.result != nil {
		t.Fatal("no result on failure")
	}
	m.OK = []int{0, 3}
	if err := RunCommand(context.Background(), m, fakeVars(t), &fakeJob{}); err != nil {
		t.Fatalf("code 3 is ok: %v", err)
	}
}

func TestRunCommandEnvCwd(t *testing.T) {
	v := fakeVars(t)
	m := fakeManifest(t, KindCommand, "env")
	m.Env["FOO"] = "{opt_x}-{temp_dir}"
	v.Options = map[string]any{"x": 2.0}
	job := &fakeJob{}
	if err := RunCommand(context.Background(), m, v, job); err != nil {
		t.Fatal(err)
	}
	if !job.hasLog("FOO=2-"+v.TempDir) || !job.hasLog("WD="+v.TempDir) {
		t.Fatalf("logs %v", job.logs)
	}
	m.Cwd = "{data_dir}"
	job = &fakeJob{}
	if err := RunCommand(context.Background(), m, v, job); err != nil {
		t.Fatal(err)
	}
	if !job.hasLog("WD=" + v.DataDir) {
		t.Fatalf("logs %v", job.logs)
	}
}

func TestRunCommandRefusals(t *testing.T) {
	v := fakeVars(t)
	m := fakeManifest(t, KindCommand, "progress1")
	m.Run = []string{"python"}
	if err := RunCommand(context.Background(), m, v, &fakeJob{}); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("bare name: %v", err)
	}
	m = fakeManifest(t, KindCommand, "progress1", "{input}")
	if err := RunCommand(context.Background(), m, v, &fakeJob{}); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("no input: %v", err)
	}
}

func TestRunCommandCancel(t *testing.T) {
	m := fakeManifest(t, KindCommand, "sleep")
	ctx, cancel := context.WithCancel(context.Background())
	job := &fakeJob{}
	done := make(chan error, 1)
	go func() { done <- RunCommand(ctx, m, fakeVars(t), job) }()
	deadline := time.Now().Add(10 * time.Second)
	for !job.hasLog("started") && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("cancel didn't stop the command")
	}
}
