//go:build windows

package pty

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

type winPTY struct {
	hpc     windows.Handle
	inW     windows.Handle // keys go in here
	outR    windows.Handle // output comes out here
	process windows.Handle
	job     windows.Handle
	pid     int

	mu       sync.Mutex
	closed   bool
	hpcGone  bool
	waitOnce sync.Once
	code     int
	waitErr  error
}

func coord(cols, rows int) windows.Coord { return windows.Coord{X: int16(cols), Y: int16(rows)} }

func open(ctx context.Context, s Spec) (PTY, error) {
	if len(s.Argv) == 0 {
		return nil, errors.New("no program to run")
	}
	cols, rows := dims(s)

	var inR, inW, outR, outW windows.Handle
	if err := windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, fmt.Errorf("creating input pipe: %w", err)
	}
	if err := windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		windows.CloseHandle(inR)
		windows.CloseHandle(inW)
		return nil, fmt.Errorf("creating output pipe: %w", err)
	}
	var hpc windows.Handle
	if err := windows.CreatePseudoConsole(coord(cols, rows), inR, outW, 0, &hpc); err != nil {
		for _, h := range []windows.Handle{inR, inW, outR, outW} {
			windows.CloseHandle(h)
		}
		return nil, fmt.Errorf("creating pseudo console: %w", err)
	}
	// The console holds its own references to these ends.
	windows.CloseHandle(inR)
	windows.CloseHandle(outW)

	fail := func(err error, extra ...windows.Handle) (PTY, error) {
		windows.ClosePseudoConsole(hpc)
		windows.CloseHandle(inW)
		windows.CloseHandle(outR)
		for _, h := range extra {
			windows.CloseHandle(h)
		}
		return nil, err
	}

	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return fail(fmt.Errorf("attribute list: %w", err))
	}
	defer attrs.Delete()
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&hpc)), unsafe.Sizeof(hpc)); err != nil {
		return fail(fmt.Errorf("attaching pseudo console: %w", err))
	}

	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return fail(fmt.Errorf("creating job: %w", err))
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		return fail(fmt.Errorf("configuring job: %w", err), job)
	}

	cmdline, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(s.Argv))
	if err != nil {
		return fail(err, job)
	}
	var dirp *uint16
	if s.Dir != "" {
		if dirp, err = windows.UTF16PtrFromString(s.Dir); err != nil {
			return fail(err, job)
		}
	}
	envBlock, err := envBlockUTF16(append(os.Environ(), s.Env...))
	if err != nil {
		return fail(err, job)
	}

	si := windows.StartupInfoEx{}
	si.StartupInfo.Cb = uint32(unsafe.Sizeof(si))
	si.StartupInfo.Flags = windows.STARTF_USESTDHANDLES // null handles: use the pseudo console, not ours
	si.ProcThreadAttributeList = attrs.List()
	var pi windows.ProcessInformation
	// Created suspended so it is in the job before it can spawn anything.
	err = windows.CreateProcess(nil, cmdline, nil, nil, false,
		windows.EXTENDED_STARTUPINFO_PRESENT|windows.CREATE_UNICODE_ENVIRONMENT|windows.CREATE_SUSPENDED,
		&envBlock[0], dirp, &si.StartupInfo, &pi)
	if err != nil {
		return fail(fmt.Errorf("starting terminal program: %w", err), job)
	}
	if err := windows.AssignProcessToJobObject(job, pi.Process); err != nil {
		_ = windows.TerminateProcess(pi.Process, 1)
		windows.CloseHandle(pi.Process)
		windows.CloseHandle(pi.Thread)
		return fail(fmt.Errorf("assigning job: %w", err), job)
	}
	if _, err := windows.ResumeThread(pi.Thread); err != nil {
		_ = windows.TerminateJobObject(job, 1)
		windows.CloseHandle(pi.Process)
		windows.CloseHandle(pi.Thread)
		return fail(fmt.Errorf("resuming program: %w", err), job)
	}
	windows.CloseHandle(pi.Thread)

	p := &winPTY{hpc: hpc, inW: inW, outR: outR, process: pi.Process, job: job, pid: int(pi.ProcessId)}
	// When the program exits, close the pseudo console: it flushes the last
	// output and then ends the output pipe, so Read sees EOF.
	go func() {
		_, _ = p.Wait()
		p.closeConsole()
	}()
	go func() {
		<-ctx.Done()
		_ = p.Close()
	}()
	return p, nil
}

// envBlockUTF16 builds a Windows environment block; later entries win.
func envBlockUTF16(env []string) ([]uint16, error) {
	seen := map[string]int{}
	var out []string
	for _, kv := range env {
		if kv == "" || strings.ContainsRune(kv, 0) {
			continue
		}
		i := strings.IndexByte(kv[1:], '=') + 1 // allow "=C:=..." drive variables
		if i <= 0 {
			continue
		}
		key := strings.ToUpper(kv[:i])
		if at, ok := seen[key]; ok {
			out[at] = kv
			continue
		}
		seen[key] = len(out)
		out = append(out, kv)
	}
	var b []uint16
	for _, kv := range out {
		u, err := windows.UTF16FromString(kv)
		if err != nil {
			return nil, err
		}
		b = append(b, u...) // includes the NUL
	}
	return append(b, 0), nil
}

func (p *winPTY) Pid() int { return p.pid }

func (p *winPTY) closeConsole() {
	p.mu.Lock()
	if p.hpcGone {
		p.mu.Unlock()
		return
	}
	p.hpcGone = true
	p.mu.Unlock()
	windows.ClosePseudoConsole(p.hpc)
}

func (p *winPTY) Read(b []byte) (int, error) {
	if len(b) == 0 {
		return 0, nil
	}
	var n uint32
	err := windows.ReadFile(p.outR, b, &n, nil)
	if n > 0 {
		return int(n), nil
	}
	if err != nil {
		return 0, eof
	}
	return 0, nil
}

func (p *winPTY) Write(b []byte) (int, error) {
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return 0, errClosed
	}
	total := 0
	for total < len(b) {
		var n uint32
		if err := windows.WriteFile(p.inW, b[total:], &n, nil); err != nil {
			return total, err
		}
		total += int(n)
	}
	return total, nil
}

func (p *winPTY) Resize(cols, rows int) error {
	if cols <= 0 || rows <= 0 || cols > 1000 || rows > 1000 {
		return errors.New("bad terminal size")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed || p.hpcGone {
		return errClosed
	}
	return windows.ResizePseudoConsole(p.hpc, coord(cols, rows))
}

func (p *winPTY) Wait() (int, error) {
	p.waitOnce.Do(func() {
		ev, err := windows.WaitForSingleObject(p.process, windows.INFINITE)
		if err != nil || ev != windows.WAIT_OBJECT_0 {
			p.waitErr = fmt.Errorf("waiting for the program: %v", err)
			return
		}
		var c uint32
		if err := windows.GetExitCodeProcess(p.process, &c); err != nil {
			p.waitErr = err
			return
		}
		p.code = int(c)
	})
	return p.code, p.waitErr
}

// Close kills the whole tree (job object) and frees the terminal. Safe to call
// more than once and while another goroutine is blocked in Read.
func (p *winPTY) Close() error {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil
	}
	p.closed = true
	p.mu.Unlock()

	_ = windows.TerminateJobObject(p.job, 1)
	_ = windows.CloseHandle(p.job)
	_, _ = p.Wait()
	p.closeConsole()
	_ = windows.CloseHandle(p.inW)
	_ = windows.CloseHandle(p.process)
	// A Read blocked on the output pipe returns once the console is closed;
	// cancel it anyway and release the handle off this goroutine.
	go func() {
		_ = windows.CancelIoEx(p.outR, nil)
		_ = windows.CloseHandle(p.outR)
	}()
	return nil
}
