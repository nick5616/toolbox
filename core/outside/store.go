package outside

import "path/filepath"

// W2 implements this file (Wave 0 stub: the signatures are frozen).

// Store is the registry file <support>/outside-tools/tools.json (atomic
// writes, at most MaxTools entries).
type Store struct {
	// Root is <support>/outside-tools.
	Root string
}

// NewStore returns the store under root (<support>/outside-tools).
func NewStore(root string) *Store { return &Store{Root: root} }

// Load reads every registration (none when the file doesn't exist).
func (s *Store) Load() ([]Registration, error) { return []Registration{}, nil }

// Save writes every registration atomically.
func (s *Store) Save(regs []Registration) error { return errStub }

// ToolDir is <root>/<id>: adapter/, data/ and a manifest written in Settings live there.
func (s *Store) ToolDir(id string) string { return filepath.Join(s.Root, id) }
