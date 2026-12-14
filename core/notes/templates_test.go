package notes

import (
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

// The step editor's template list (frontend/src/tools/notes/templates.ts)
// mirrors Templates(); this keeps the two in step.
func TestTemplateIDsMatchTheFrontend(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "frontend", "src", "tools", "notes", "templates.ts"))
	if err != nil {
		t.Skip("frontend sources aren't here:", err)
	}
	m := regexp.MustCompile(`TEMPLATE_IDS = \[([^\]]*)\]`).FindSubmatch(b)
	if m == nil {
		t.Fatal("TEMPLATE_IDS not found in templates.ts")
	}
	var ts []string
	for _, id := range strings.Split(string(m[1]), ",") {
		if id = strings.Trim(strings.TrimSpace(id), `"`); id != "" {
			ts = append(ts, id)
		}
	}
	var go_ []string
	for _, tpl := range Templates() {
		go_ = append(go_, tpl.ID)
	}
	if !reflect.DeepEqual(ts, go_) {
		t.Errorf("templates.ts has %v, Go has %v", ts, go_)
	}
}

func TestRenderTemplate(t *testing.T) {
	now := time.Date(2026, 12, 13, 14, 5, 0, 0, time.Local)
	got := RenderTemplate("# {{title}}\n{{weekday}} {{date}} {{time}}", "Hi", now)
	if got != "# Hi\nSunday 2026-12-13 14:05" {
		t.Errorf("got %q", got)
	}
	if _, ok := TemplateByID("nope"); ok {
		t.Error("an unknown template was found")
	}
	if tpl, ok := TemplateByID(""); !ok || tpl.ID != "blank" {
		t.Error("the empty id is the blank template")
	}
}
