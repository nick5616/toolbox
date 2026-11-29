package flipbook

// UserStamp is a stamp the user made from a selection (SPEC §2.3): kept in
// <support>/flipbook/stamps.json across flipbooks (at most 200, each at most
// 256 x 256). It keeps its ink indexes (0-16), so it takes the current
// flipbook's colours. Wave 1 (F3) implements the storage.
type UserStamp struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	W    int    `json:"w"`
	H    int    `json:"h"`
	// Data is the W x H indexes, run-length encoded, as base64.
	Data string `json:"data"`
}

// Stamp limits.
const (
	MaxUserStamps = 200
	MaxStampDim   = 256
)
