// Command gen writes a synthetic Picks shoot for UI QA:
//
//	go run ./modules/picks/fixture/gen <dir> [-n 1300] [-sets 32] [-seed 1]
//
// Write it under .dev/, never into the repo.
package main

import (
	"flag"
	"fmt"
	"os"

	"toolbox/modules/picks/fixture"
)

func main() {
	n := flag.Int("n", 1300, "photos")
	sets := flag.Int("sets", 32, "sets (each with its own colour theme)")
	seed := flag.Int64("seed", 1, "random seed")
	if err := flag.CommandLine.Parse(reorder(os.Args[1:])); err != nil {
		os.Exit(2)
	}
	if flag.NArg() != 1 {
		fmt.Fprintln(os.Stderr, "usage: gen <dir> [-n 1300] [-sets 32] [-seed 1]")
		os.Exit(2)
	}
	photos, err := fixture.Write(flag.Arg(0), fixture.Spec{N: *n, Sets: *sets, Seed: *seed})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("wrote %d photos in %s\n", len(photos), flag.Arg(0))
}

// reorder moves a leading positional argument after the flags, so
// "gen <dir> -n 100" works (the flag package stops at the first positional).
func reorder(args []string) []string {
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		return append(append([]string{}, args[1:]...), args[0])
	}
	return args
}
