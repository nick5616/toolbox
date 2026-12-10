package agent

import (
	"bufio"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed fakes/*.jsonl
var fakeScripts embed.FS

// fakeKeywords pick a script variant when the prompt contains them (checked
// in this order, case-insensitively).
var fakeKeywords = []string{"fail", "collide", "stuck", "slow", "limit"}

// NewFake returns a runner that replays JSONL scripts instead of running a
// model (tests, and sandbox QA with TOOLBOX_FOUNDRY_FAKE_AGENT=1).
//
// A script line is either a stream-json line (handed to the parser as is) or
// a directive:
//
//	{"$":"sleep","ms":200}
//	{"$":"write","path":"rel/file","content":"..."}   (a real file under Spec.Dir)
//	{"$":"exit","code":0}
//	{"$":"wait-cancel"}                                 (block until Cancel)
//	{"$":"once"}                                        (first line: play this variant only the first time per item and kind)
//
// Lines may use {{session}}, {{model}}, {{item}} and {{run}}. The script is
// <scriptDir>/<kind>-<keyword>.jsonl for the first keyword of fakeKeywords in
// Spec.Prompt, else <kind>.jsonl; quick-spec, fix, rework and escalate fall
// back to spec / build. scriptDir "" (or a missing file) uses the embedded set.
func NewFake(scriptDir string) Runner {
	return &fakeRunner{dir: scriptDir, seen: map[string]int{}}
}

type fakeRunner struct {
	dir  string
	mu   sync.Mutex
	seen map[string]int // ItemID|kind -> runs started
}

func kindAlias(k Kind) Kind {
	switch k {
	case KindQuickSpec:
		return KindSpec
	case KindFix, KindRework, KindEscalate:
		return KindBuild
	}
	return k
}

func (f *fakeRunner) read(name string) ([]string, bool) {
	var data []byte
	var err error
	if f.dir != "" {
		data, err = os.ReadFile(filepath.Join(f.dir, name+".jsonl"))
	}
	if f.dir == "" || err != nil {
		data, err = fakeScripts.ReadFile(path.Join("fakes", name+".jsonl"))
		if err != nil {
			return nil, false
		}
	}
	var lines []string
	sc := bufio.NewScanner(strings.NewReader(string(data)))
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	for sc.Scan() {
		if l := strings.TrimSpace(sc.Text()); l != "" {
			lines = append(lines, l)
		}
	}
	return lines, len(lines) > 0
}

func isOnce(lines []string) bool {
	return len(lines) > 0 && strings.HasPrefix(lines[0], `{"$":"once"`)
}

// pick chooses the script for a run.
func (f *fakeRunner) pick(s Spec) ([]string, string, error) {
	kw := ""
	low := strings.ToLower(s.Prompt)
	for _, k := range fakeKeywords {
		if strings.Contains(low, k) {
			kw = k
			break
		}
	}
	key := s.ItemID + "|" + string(s.Kind)
	f.mu.Lock()
	seen := f.seen[key]
	f.seen[key]++
	f.mu.Unlock()

	var names []string
	for _, k := range []Kind{s.Kind, kindAlias(s.Kind)} {
		if kw != "" {
			names = append(names, string(k)+"-"+kw)
		}
	}
	names = append(names, string(s.Kind), string(kindAlias(s.Kind)))
	for _, n := range names {
		lines, ok := f.read(n)
		if !ok || (isOnce(lines) && seen > 0) {
			continue
		}
		return lines, n, nil
	}
	return nil, "", fmt.Errorf("fake agent: no script for %q (tried %s)", s.Kind, strings.Join(names, ", "))
}

type fakeRun struct {
	*runCore
	ctx        context.Context
	cancelCh   chan struct{}
	cancelOnce sync.Once
}

func (f *fakeRunner) Start(ctx context.Context, s Spec) (Run, error) {
	if s.Dir == "" {
		return nil, errors.New("fake agent: no project folder")
	}
	lines, _, err := f.pick(s)
	if err != nil {
		return nil, err
	}
	core, err := newRunCore(s)
	if err != nil {
		return nil, err
	}
	r := &fakeRun{runCore: core, ctx: ctx, cancelCh: make(chan struct{})}
	go r.play(lines)
	return r, nil
}

func (r *fakeRun) Cancel() { r.cancelOnce.Do(func() { close(r.cancelCh) }) }

func (r *fakeRun) fill(line string) string {
	s := r.spec
	session := s.Session
	if s.Resume != "" && !s.Fork {
		session = s.Resume
	}
	if session == "" {
		session = "fake-" + s.RunID
	}
	model := s.Model
	if model == "" {
		model = "fake-model"
	}
	return strings.NewReplacer("{{session}}", session, "{{model}}", model, "{{item}}", s.ItemID, "{{run}}", s.RunID).Replace(line)
}

// stopped waits d (0 = forever) and reports whether the run was cancelled meanwhile.
func (r *fakeRun) stopped(d time.Duration) bool {
	var tc <-chan time.Time
	if d > 0 {
		t := time.NewTimer(d)
		defer t.Stop()
		tc = t.C
	}
	select {
	case <-tc:
		return false
	case <-r.cancelCh:
		return true
	case <-r.ctx.Done():
		return true
	}
}

type fakeDirective struct {
	Do      string `json:"$"`
	Ms      int    `json:"ms"`
	Path    string `json:"path"`
	Content string `json:"content"`
	Code    int    `json:"code"`
}

func (r *fakeRun) play(lines []string) {
	exitCode := 0
	interrupted := false
loop:
	for _, raw := range lines {
		line := r.fill(raw)
		if strings.HasPrefix(line, `{"$"`) {
			var d fakeDirective
			if err := json.Unmarshal([]byte(line), &d); err != nil {
				r.stderrLine("fake agent: bad directive: " + err.Error())
				continue
			}
			switch d.Do {
			case "sleep":
				if r.stopped(time.Duration(d.Ms) * time.Millisecond) {
					interrupted = true
					break loop
				}
			case "write":
				if err := r.writeFile(d.Path, d.Content); err != nil {
					r.stderrLine("fake agent: " + err.Error())
				}
			case "exit":
				exitCode = d.Code
				break loop
			case "wait-cancel":
				if r.stopped(0) {
					interrupted = true
					break loop
				}
			}
			continue
		}
		select {
		case <-r.cancelCh:
			interrupted = true
			break loop
		case <-r.ctx.Done():
			interrupted = true
			break loop
		default:
		}
		r.feed(line)
	}
	res, session := r.snapshot()
	if interrupted && res == nil {
		r.feed(r.fill(`{"type":"result","subtype":"error_during_execution","is_error":true,"terminal_reason":"aborted_streaming","session_id":"{{session}}","total_cost_usd":0,"num_turns":0,"duration_ms":0,"errors":["interrupted"],"usage":{}}`))
		res, session = r.snapshot()
		exitCode = 1
	}
	ctxErr := r.ctx.Err()
	if res == nil {
		err := fmt.Errorf("%w (exit %d)", ErrNoResult, exitCode)
		r.finish(Result{Session: session, ExitCode: exitCode}, err)
		return
	}
	res.ExitCode = exitCode
	var err error
	if ctxErr != nil {
		err = fmt.Errorf("fake run cancelled: %w", ctxErr)
	}
	r.finish(*res, err)
}

// writeFile writes a file inside Spec.Dir (never outside it).
func (r *fakeRun) writeFile(rel, content string) error {
	if rel == "" || filepath.IsAbs(rel) {
		return fmt.Errorf("write: %q is not a relative path", rel)
	}
	full := filepath.Join(r.spec.Dir, filepath.FromSlash(rel))
	back, err := filepath.Rel(r.spec.Dir, full)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) {
		return fmt.Errorf("write: %q leaves the project folder", rel)
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	return os.WriteFile(full, []byte(content), 0o644)
}

// InteractiveArgs is a small echo loop in the platform's shell, enough to
// exercise a PTY: it echoes each line and stops on "exit".
func (f *fakeRunner) InteractiveArgs(s Spec) ([]string, []string, error) {
	if runtime.GOOS == "windows" {
		root := os.Getenv("SystemRoot")
		if root == "" {
			root = `C:\Windows`
		}
		ps := filepath.Join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		return []string{ps, "-NoProfile", "-Command",
			`$host.UI.RawUI.WindowTitle='fake'; while($true){$l=Read-Host; if($l -eq 'exit'){break}; Write-Host ('echo: '+$l)}`}, s.Env, nil
	}
	return []string{"/bin/sh", "-c", `while read l; do [ "$l" = exit ] && break; echo "echo: $l"; done`}, s.Env, nil
}
