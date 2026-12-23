package overprint

import (
	"os"
	"strings"
	"testing"

	"toolbox/modules/overprint/angles"
)

// The step editor's list of angles is written in TypeScript: keep it the real one.
func TestStepEditorListsEveryAngle(t *testing.T) {
	b, err := os.ReadFile("../../frontend/src/pipelines/steps/musicChoices.ts")
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	for _, a := range angles.All {
		for _, want := range []string{`value: "` + a.ID + `"`, `label: "` + a.Name + `"`, `line: "` + a.Promise + `"`} {
			if !strings.Contains(src, want) {
				t.Errorf("musicChoices.ts is missing %s", want)
			}
		}
	}
}
