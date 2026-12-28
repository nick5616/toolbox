package crate

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"toolbox/core"
)

// optionFields checks the option values (not the inputs).
func optionFields(o Options) map[string]string {
	f := map[string]string{}
	switch o.Action {
	case ActionExtract, ActionTest, ActionPack, "":
	default:
		f["action"] = "Choose unpack, test or pack"
	}
	switch o.Dest {
	case DestLibrary, DestBeside, DestFolder, "":
	default:
		f["dest"] = "Choose where to unpack"
	}
	if o.Dest == DestFolder {
		switch {
		case !filepath.IsAbs(o.Folder):
			f["folder"] = "Choose a folder"
		default:
			if fi, err := os.Stat(o.Folder); err != nil || !fi.IsDir() {
				f["folder"] = "That folder isn't there"
			}
		}
	}
	switch o.PackFormat {
	case PackZip, PackTarGz, "":
	default:
		f["packFormat"] = "Choose zip or tar.gz"
	}
	if o.PackName != "" && sanitizeSegment(o.PackName, true) != o.PackName {
		f["packName"] = `The name can't contain \ / : * ? " < > |`
	}
	return f
}

func (o Options) action() Action {
	if o.Action == "" {
		return ActionExtract
	}
	return o.Action
}

func (m *Module) validate(inputs []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[Options](options)
	if err != nil {
		return err
	}
	fields := optionFields(o)
	if len(inputs) == 0 {
		fields["inputs"] = "Add at least one file"
	}
	if len(fields) == 0 {
		switch o.action() {
		case ActionExtract, ActionTest:
			for i, in := range inputs {
				if !m.isArchive(in) {
					fields[fmt.Sprintf("inputs.%d", i)] = filepath.Base(in) + " isn't an archive Crate can open"
				}
			}
		case ActionPack:
			for i, in := range inputs {
				if _, err := os.Lstat(in); err != nil {
					fields[fmt.Sprintf("inputs.%d", i)] = filepath.Base(in) + " isn't there"
				}
			}
		}
	}
	if o.PasswordRef != "" {
		if _, ok := m.sec.get(o.PasswordRef); !ok {
			fields["password"] = "Enter the password again."
		}
	}
	if len(fields) > 0 {
		msg := "Check the options"
		for _, k := range []string{"inputs", "action", "dest", "folder", "packFormat", "packName", "password"} {
			if v, ok := fields[k]; ok {
				msg = v
				break
			}
		}
		if msg == "Check the options" {
			for _, v := range fields {
				msg = v
				break
			}
		}
		return core.ValidationError(msg, fields)
	}
	return nil
}

func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	switch o.action() {
	case ActionExtract:
		return m.extract(ctx, job, o)
	case ActionTest:
		return m.test(ctx, job, o)
	case ActionPack:
		return m.pack(ctx, job, o)
	}
	return core.ValidationError("Choose unpack, test or pack", map[string]string{"action": "Choose unpack, test or pack"})
}
