package foundry

import (
	"io"

	"toolbox/core/foundry/claims/claimfs"
)

// HookArg is the argument that makes the Toolbox binary run the hook
// (main.go checks it before anything else, SPEC §0.4).
const HookArg = "foundry-hook"

// Hook environment (set on every agent run).
const (
	EnvItem       = "FOUNDRY_ITEM"
	EnvProject    = "FOUNDRY_PROJECT"     // project ID
	EnvProjectDir = "FOUNDRY_PROJECT_DIR" // absolute
	EnvClaims     = "FOUNDRY_CLAIMS"      // <support>/foundry/claims
)

// RunHook is the PreToolUse hook (SPEC §6.4): reads Claude Code's hook JSON
// on stdin, allows (exit 0), denies (exit 2 with the reason on stderr) or
// holds while the project is quiet. It never touches the DB or Wails. The
// logic lives in claimfs (shared with the claim ledger, and free of this
// package so there is no import cycle).
func RunHook(stdin io.Reader, stderr io.Writer, getenv func(string) string) int {
	return claimfs.RunHook(stdin, stderr, getenv)
}
