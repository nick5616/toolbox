// Command gen writes a set of Foundry fixture repos into a folder:
//
//	go run ./core/foundry/fixture/gen .dev/foundry/repos
//
// Use a folder under .dev/ (never inside a repo you care about). Existing
// fixture folders are left alone.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"toolbox/core/foundry/fixture"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: gen <folder>")
		os.Exit(2)
	}
	root, err := filepath.Abs(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	failed := false
	for _, kind := range fixture.Kinds() {
		dir := filepath.Join(root, fixture.FolderName(kind))
		if _, err := os.Stat(dir); err == nil {
			fmt.Println("exists, skipped:", dir)
			continue
		}
		if _, err := fixture.Make(dir, kind); err != nil {
			fmt.Fprintf(os.Stderr, "%s: %v\n", kind, err)
			failed = true
			continue
		}
		fmt.Println("made:", dir)
	}
	if failed {
		os.Exit(1)
	}
}
