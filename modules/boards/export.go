package boards

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
)

// Export limits.
const (
	MaxExportBytes = 60 << 20
	maxExportPx    = 100_000_000
	MaxThumbBytes  = 2 << 20
)

// decodeImage reads a base64 (or data URL) image of the wanted format
// ("png" | "jpeg") and checks its size.
func decodeImage(b64, format string, maxBytes int, maxPixels int64) ([]byte, error) {
	if i := strings.Index(b64, ";base64,"); i >= 0 && strings.HasPrefix(b64, "data:") {
		b64 = b64[i+len(";base64,"):]
	}
	if len(b64) > base64.StdEncoding.EncodedLen(maxBytes) {
		return nil, core.ValidationError("The picture is too large to save", nil)
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(data) > maxBytes {
		return nil, core.ValidationError("The picture isn't valid image data", nil)
	}
	cfg, got, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || got != format {
		return nil, core.ValidationError("The picture isn't a valid "+strings.ToUpper(format)+" image", nil)
	}
	if int64(cfg.Width)*int64(cfg.Height) > maxPixels {
		return nil, core.ValidationError("The picture is too large to save", nil)
	}
	return data, nil
}

// writeFileAtomic writes via a temp file in the same folder.
func writeFileAtomic(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return err
	}
	return nil
}

var fileNameReplacer = strings.NewReplacer(`<`, "_", `>`, "_", `:`, "_", `"`, "_", `/`, "_", `\`, "_", `|`, "_", `?`, "_", `*`, "_")

// safeFileName turns a board name into a file stem.
func safeFileName(name string) string {
	name = strings.Join(strings.Fields(name), " ")
	name = fileNameReplacer.Replace(name)
	name = strings.Map(func(r rune) rune {
		if r < 0x20 {
			return -1
		}
		return r
	}, name)
	name = strings.TrimRight(name, ". ")
	if name == "" {
		name = "Board"
	}
	return name
}

// SaveExport stores a board picture the webview rendered (a PNG, base64) in
// <library>/Boards, registers it in the Library and announces it.
func (m *Module) SaveExport(ctx context.Context, id, b64 string) (core.Output, error) {
	p, err := m.docs.Load(ctx, id)
	if err != nil {
		return core.Output{}, err
	}
	data, err := decodeImage(b64, "png", MaxExportBytes, maxExportPx)
	if err != nil {
		return core.Output{}, err
	}
	lib := m.library()
	if lib == "" {
		return core.Output{}, core.Errorf(core.CodeInternal, "No library folder is set")
	}
	dir := filepath.Join(lib, OutputSubdir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return core.Output{}, core.Errorf(core.CodeInternal, "Couldn't create the Boards folder").WithCause(err)
	}
	dest := core.UniquePath(dir, safeFileName(p.Name), ".png")
	if err := writeFileAtomic(dest, data); err != nil {
		return core.Output{}, core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	out, err := core.NewOutput(dest, "", ModuleID)
	if err != nil {
		return core.Output{}, err
	}
	if m.cfg.Outputs != nil {
		if out, err = m.cfg.Outputs.UpsertOutput(ctx, out); err != nil {
			return core.Output{}, err
		}
	}
	if m.cfg.Emitter != nil {
		m.cfg.Emitter.Emit(core.EventLibraryAdded, out)
	}
	return out, nil
}

// SaveThumb stores the board's thumbnail (a JPEG of at most 2 MiB).
func (m *Module) SaveThumb(ctx context.Context, id, b64 string) error {
	if _, err := m.docs.Load(ctx, id); err != nil {
		return err
	}
	data, err := decodeImage(b64, "jpeg", MaxThumbBytes, 4_000_000)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(m.docs.Dir(id), 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't create the board's folder").WithCause(err)
	}
	if err := writeFileAtomic(m.docs.ThumbPath(id), data); err != nil {
		return fmt.Errorf("write thumbnail: %w", err)
	}
	return nil
}
