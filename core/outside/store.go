package outside

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

// StoreFile is the registry file's name inside the store's root.
const StoreFile = "tools.json"

// Store is the registry file <support>/outside-tools/tools.json (atomic
// writes, at most MaxTools entries).
type Store struct {
	// Root is <support>/outside-tools.
	Root string
}

type storeFile struct {
	V     int            `json:"v"`
	Tools []Registration `json:"tools"`
}

// NewStore returns the store under root (<support>/outside-tools).
func NewStore(root string) *Store { return &Store{Root: root} }

// Load reads every registration (none when the file doesn't exist).
func (s *Store) Load() ([]Registration, error) {
	data, err := os.ReadFile(filepath.Join(s.Root, StoreFile))
	if errors.Is(err, fs.ErrNotExist) {
		return []Registration{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read outside tools: %w", err)
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return []Registration{}, nil
	}
	var f storeFile
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, fmt.Errorf("read outside tools: %w", err)
	}
	if f.V != 1 {
		return nil, fmt.Errorf("read outside tools: unknown file version %d", f.V)
	}
	if f.Tools == nil {
		f.Tools = []Registration{}
	}
	if len(f.Tools) > MaxTools {
		f.Tools = f.Tools[:MaxTools]
	}
	return f.Tools, nil
}

// Save writes every registration atomically (a temp file in the same
// folder, then a rename).
func (s *Store) Save(regs []Registration) error {
	if len(regs) > MaxTools {
		return fmt.Errorf("save outside tools: more than %d tools", MaxTools)
	}
	if regs == nil {
		regs = []Registration{}
	}
	data, err := json.MarshalIndent(storeFile{V: 1, Tools: regs}, "", "  ")
	if err != nil {
		return fmt.Errorf("save outside tools: %w", err)
	}
	if err := os.MkdirAll(s.Root, 0o755); err != nil {
		return fmt.Errorf("save outside tools: %w", err)
	}
	tmp, err := os.CreateTemp(s.Root, StoreFile+".*.tmp")
	if err != nil {
		return fmt.Errorf("save outside tools: %w", err)
	}
	name := tmp.Name()
	_, werr := tmp.Write(data)
	cerr := tmp.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(name)
		return fmt.Errorf("save outside tools: %w", errors.Join(werr, cerr))
	}
	if err := os.Rename(name, filepath.Join(s.Root, StoreFile)); err != nil {
		_ = os.Remove(name)
		return fmt.Errorf("save outside tools: %w", err)
	}
	return nil
}

// ToolDir is <root>/<id>: adapter/, data/ and a manifest written in Settings live there.
func (s *Store) ToolDir(id string) string { return filepath.Join(s.Root, id) }
