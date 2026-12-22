// Command gen writes the music tools' generated test sounds:
//
//	go run ./core/arrange/fixture/gen <dir>
//
// Give it a folder under .dev/, never the repo itself.
package main

import (
	"fmt"
	"os"

	"toolbox/core/arrange/fixture"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: gen <dir>")
		os.Exit(2)
	}
	if err := fixture.WriteAll(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
