package overprint

import (
	"os"
	"strings"
	"testing"
)

// The step editor's list of twists is written in TypeScript: keep it the real one.
func TestStepEditorListsEveryTwist(t *testing.T) {
	b, err := os.ReadFile("../../frontend/src/pipelines/steps/musicChoices.ts")
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	for _, a := range TwistKinds {
		for _, want := range []string{`value: "` + a.ID + `"`, `label: "` + a.Name + `"`, `line: "` + a.Line + `"`} {
			if !strings.Contains(src, want) {
				t.Errorf("musicChoices.ts is missing %s", want)
			}
		}
	}
}
