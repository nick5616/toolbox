//go:build darwin

package pty

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"
	"time"
)

func TestDarwinEchoAndExit(t *testing.T) {
	p, err := Open(context.Background(), Spec{Argv: []string{"/bin/sh", "-c", "echo hello; exit 3"}})
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	var buf bytes.Buffer
	io.Copy(&buf, p) // returns on EIO/EOF at exit
	code, _ := p.Wait()
	if code != 3 || !strings.Contains(buf.String(), "hello") {
		t.Fatalf("code %d output %q", code, buf.String())
	}
}

func TestDarwinInteractiveClose(t *testing.T) {
	p, err := Open(context.Background(), Spec{Argv: []string{"/bin/sh"}, Env: []string{"FOUNDRY_T=ok"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := p.Resize(100, 30); err != nil {
		t.Fatal(err)
	}
	p.Write([]byte("echo pong $FOUNDRY_T\n"))
	got := make(chan bool, 1)
	go func() {
		var all []byte
		b := make([]byte, 1024)
		for {
			n, err := p.Read(b)
			all = append(all, b[:n]...)
			if strings.Contains(string(all), "pong ok") {
				got <- true
				return
			}
			if err != nil {
				got <- false
				return
			}
		}
	}()
	select {
	case ok := <-got:
		if !ok {
			t.Fatal("no pong")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("timeout")
	}
	p.Close()
	p.Close()
	done := make(chan struct{})
	go func() { p.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Wait hung")
	}
}
