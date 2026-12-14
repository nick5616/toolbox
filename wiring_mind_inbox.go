package main

// Inbox (Phase 28 Part B §B2.1). The module never imports the Web Archiver,
// the Downloader or Transcribe: the hooks that start their jobs are built here.

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/notes"
	"toolbox/modules/archiver"
	"toolbox/modules/downloader"
	"toolbox/modules/inbox"
	"toolbox/modules/transcribe"
)

func init() {
	application.RegisterEvent[inbox.Changed](inbox.EventChanged)
	registerMindWiring("inbox", wireInbox)
}

// submitOne queues one job and returns its ID.
func submitOne(jobs *core.Jobs, module string, inputs []string, opts any) (string, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return "", fmt.Errorf("marshal %s options: %w", module, err)
	}
	made, err := jobs.Submit(context.Background(), module, inputs, string(raw))
	if err != nil {
		return "", err
	}
	if len(made) == 0 {
		return "", core.Errorf(core.CodeInternal, "No job was queued")
	}
	return made[0].ID, nil
}

func wireInbox(d *mindDeps) ([]application.Service, error) {
	jobs := d.Jobs
	mod := inbox.New(inbox.Deps{
		Store: d.DB, Library: d.Library, Emitter: d.Emitter, Text: d.Text,
		Observe: jobs.Observe,
		// Files the Inbox copies or records appear in the Library like any result.
		Register: func(path string) {
			o, err := core.NewOutput(path, "", inbox.ModuleID)
			if err != nil {
				return
			}
			if o, err = d.DB.UpsertOutput(context.Background(), o); err != nil {
				return
			}
			d.Emitter.Emit(core.EventLibraryAdded, o)
		},
		AppendDaily: func(md string) (string, error) {
			if mindNotebook == nil {
				return "", core.Errorf(core.CodeInternal, "Notebook isn't ready")
			}
			doc, err := mindNotebook.Append(notes.TodayPath, md)
			return doc.Path, err
		},
		Later: func(ctx context.Context, items []inbox.Item) error { return inboxToLater(ctx, items) },
		Board: func(ctx context.Context, board string, items []inbox.Item) (string, error) {
			return inboxToBoard(ctx, board, items, d.Library())
		},
		Archive: func(url string) error {
			o := archiver.DefaultOptions()
			o.URLs = []string{}
			_, err := submitOne(jobs, archiver.ModuleID, []string{url}, o)
			return err
		},
		Download: func(url string) error {
			_, err := submitOne(jobs, downloader.ModuleID, []string{url}, downloader.DefaultOptions())
			return err
		},
		Transcribe: func(path string) (string, error) {
			o := transcribe.DefaultOptions()
			o.Formats = []string{transcribe.FormatTXT}
			return submitOne(jobs, transcribe.ModuleID, []string{path}, o)
		},
	})
	if err := inbox.Register(d.Reg, mod); err != nil {
		return nil, err
	}
	return []application.Service{application.NewServiceWithOptions(inbox.NewService(jobs, mod), d.Opts)}, nil
}
