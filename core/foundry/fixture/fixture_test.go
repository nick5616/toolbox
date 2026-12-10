package fixture

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"toolbox/core/foundry/git"
	"toolbox/core/proc"
)

func TestMakeEveryKind(t *testing.T) {
	g := git.NewClient("")
	for _, kind := range Kinds() {
		t.Run(kind, func(t *testing.T) {
			dir, err := Make(filepath.Join(t.TempDir(), FolderName(kind)), kind)
			if err != nil {
				t.Fatal(err)
			}
			_, hasGit := os.Stat(filepath.Join(dir, ".git"))
			if kind == KindNotGit {
				if hasGit == nil {
					t.Fatal("notgit has a .git")
				}
				return
			}
			if hasGit != nil {
				t.Fatalf("no .git: %v", hasGit)
			}
			ctx := context.Background()
			busy, err := g.Busy(ctx, dir)
			if err != nil {
				t.Fatal(err)
			}
			dirty, err := g.Status(ctx, dir)
			if err != nil {
				t.Fatal(err)
			}
			switch kind {
			case KindMerging:
				if busy != "merge" {
					t.Fatalf("busy = %q, want merge", busy)
				}
			case KindDirty:
				if busy != "" || len(dirty) != 2 {
					t.Fatalf("busy %q dirty %v", busy, dirty)
				}
			default:
				if busy != "" || len(dirty) != 0 {
					t.Fatalf("busy %q dirty %v", busy, dirty)
				}
			}
		})
	}
	if _, err := Make("x", "nope"); err == nil {
		t.Fatal("unknown kind accepted")
	}
}

func TestTestCommandsWork(t *testing.T) {
	for _, kind := range []string{KindGo, KindNode, KindPython, KindFailing} {
		argv := TestCmd(kind)
		bin, err := exec.LookPath(argv[0])
		if err != nil {
			t.Logf("%s: %s not installed, skipped", kind, argv[0])
			continue
		}
		t.Run(kind, func(t *testing.T) {
			dir, err := Make(filepath.Join(t.TempDir(), "r"), kind)
			if err != nil {
				t.Fatal(err)
			}
			res, err := proc.Run(context.Background(), proc.Spec{Path: bin, Args: argv[1:], Dir: dir})
			want := 0
			if kind == KindFailing {
				want = 1
			}
			if res.ExitCode != want {
				t.Fatalf("exit %d (%v), want %d", res.ExitCode, err, want)
			}
		})
	}
}

func TestDeployScriptWritesMarker(t *testing.T) {
	dir, err := Make(filepath.Join(t.TempDir(), "r"), KindGo)
	if err != nil {
		t.Fatal(err)
	}
	argv := DeployCmd()
	bin, err := exec.LookPath(argv[0])
	if err != nil {
		t.Skip(argv[0], "not found")
	}
	if _, err := proc.Run(context.Background(), proc.Spec{Path: bin, Args: argv[1:], Dir: dir}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, MarkerFile)); err != nil {
		t.Fatal(err)
	}
	// The marker is ignored, so the repo stays clean.
	st, err := git.NewClient("").Status(context.Background(), dir)
	if err != nil || len(st) != 0 {
		t.Fatalf("status %v %v", st, err)
	}
}

func TestMakeRefusesNonEmpty(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "x"), nil, 0o644)
	if _, err := Make(dir, KindGo); err == nil {
		t.Fatal("expected an error")
	}
}
