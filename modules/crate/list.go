package crate

import (
	"context"
	"errors"
	"io"
	"path/filepath"

	"toolbox/core"
)

// password resolves a password reference ("" = none).
func (m *Module) password(ref string) (string, error) {
	if ref == "" {
		return "", nil
	}
	pw, ok := m.sec.get(ref)
	if !ok {
		return "", core.ValidationError("Enter the password again.", map[string]string{"password": "needed"})
	}
	return pw, nil
}

// passwordField returns the "password" field of a validation error.
func passwordField(err error) string {
	var ae *core.AppError
	if errors.As(err, &ae) && ae.Code == core.CodeValidation {
		return ae.Fields["password"]
	}
	return ""
}

func (m *Module) list(ctx context.Context, path string, passwordRef string) (Listing, error) {
	pw, err := m.password(passwordRef)
	if err != nil {
		return Listing{}, err
	}
	a, err := openArchive(path, pw)
	if err != nil {
		return Listing{}, err
	}
	l := Listing{
		Path: path, Name: filepath.Base(path), Format: a.format,
		Entries: []Entry{},
	}
	walkErr := a.walk(ctx, false, func(e *rawEntry, _ func() (io.Reader, error)) error {
		if e.Dir {
			l.Folders++
		} else {
			l.Files++
			if e.Size > 0 {
				l.Unpacked += e.Size
			}
		}
		if e.Encrypted {
			l.Encrypted = true
		}
		if len(l.Entries) >= MaxListEntries {
			l.Truncated = true
			return nil
		}
		l.Entries = append(l.Entries, e.Entry)
		return nil
	})
	if walkErr != nil {
		if passwordField(walkErr) == "needed" && pw == "" && (a.format == "rar" || a.format == "7z") {
			return Listing{
				Path: path, Name: filepath.Base(path), Format: a.format, Size: a.size,
				Encrypted: true, NeedsPassword: true, Volumes: a.volumes, Entries: []Entry{},
			}, nil
		}
		return Listing{}, walkErr
	}
	l.Size = a.size
	l.Encrypted = l.Encrypted || a.encrypted
	l.Solid = a.solid
	l.Volumes = a.volumes
	l.Comment = a.comment
	// sizes of every volume found while walking
	l.Size = 0
	for _, v := range a.volumes {
		l.Size += fileSize(v)
	}
	return l, nil
}
