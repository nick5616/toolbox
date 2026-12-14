package notes

import (
	"strings"
	"time"
)

// Template is a note starter. Bodies use {{title}}, {{date}} (2026-12-13),
// {{time}} (14:05) and {{weekday}}; they are filled by RenderTemplate.
type Template struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Icon        string `json:"icon"`
	// Folder is where a new note of this kind goes by default ("" = Notes/).
	Folder string `json:"folder"`
	Body   string `json:"body"`
}

// Templates are the starters Notebook offers (SPEC §B2.2).
func Templates() []Template {
	return []Template{
		{ID: "blank", Name: "Blank note", Description: "A title and nothing else", Icon: "file-text",
			Body: "# {{title}}\n\n"},
		{ID: "build-log", Name: "Build log entry", Description: "What you did, what worked, what's next", Icon: "hammer",
			Body: "# {{title}}\n\n#build-log\n\n{{date}}\n\n## What I did\n\n\n## What worked\n\n\n## What didn't\n\n\n## Next\n\n- [ ] \n"},
		{ID: "session-recap", Name: "Session recap", Description: "A quick look back at a session", Icon: "history",
			Body: "# {{title}}\n\n#session\n\n{{weekday}} {{date}}, {{time}}\n\n## Goal\n\n\n## What happened\n\n\n## Keep\n\n\n## Try next time\n\n- [ ] \n"},
		{ID: "patch-sheet", Name: "Patch / settings sheet", Description: "The exact settings you used, to come back to", Icon: "sliders-horizontal",
			Body: "# {{title}}\n\n#patch\n\n{{date}}\n\n| Setting | Value |\n| --- | --- |\n|  |  |\n|  |  |\n|  |  |\n\n## Notes\n\n"},
		{ID: "recipe", Name: "Recipe", Description: "Ingredients, steps and how it turned out", Icon: "chef-hat",
			Body: "# {{title}}\n\n#recipe\n\nServes: \nTime: \n\n## Ingredients\n\n- \n\n## Steps\n\n1. \n\n## How it went\n\n"},
		{ID: "idea", Name: "Idea", Description: "Catch it before it goes", Icon: "lightbulb",
			Body: "# {{title}}\n\n#idea\n\n{{date}}\n\n## The idea\n\n\n## Why it's interesting\n\n\n## First step\n\n- [ ] \n"},
		{ID: "bug", Name: "Bug", Description: "What broke, how to see it, what fixed it", Icon: "bug",
			Body: "# {{title}}\n\n#bug\n\n{{date}}\n\n## What happens\n\n\n## What should happen\n\n\n## Steps to see it\n\n1. \n\n## Cause and fix\n\n"},
	}
}

// TemplateByID finds a starter; "" means blank.
func TemplateByID(id string) (Template, bool) {
	if id == "" {
		id = "blank"
	}
	for _, t := range Templates() {
		if t.ID == id {
			return t, true
		}
	}
	return Template{}, false
}

// RenderTemplate fills a template body.
func RenderTemplate(body, title string, now time.Time) string {
	return strings.NewReplacer(
		"{{title}}", title,
		"{{date}}", now.Format("2006-01-02"),
		"{{time}}", now.Format("15:04"),
		"{{weekday}}", now.Format("Monday"),
	).Replace(body)
}
