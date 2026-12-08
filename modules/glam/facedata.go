package glam

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"regexp"

	"toolbox/core"
)

// Face data (SPEC §4.3): faces.json next to parts.png in the photo's cache
// folder. FROZEN since Wave 0; frontend/src/glam/track/format.ts mirrors it
// and both read core/testdata/glam-faces.json.

// FaceDataVersion is faces.json's version.
const FaceDataVersion = 1

// Face data limits.
const (
	FacePoints      = 478
	Blendshapes     = 52
	MaxFaceDataSize = 1 << 20
	PartsFile       = "parts.png"
	FacesFile       = "faces.json"
)

// Moods a user may override (frontend/src/glam/types.ts MOODS).
var Moods = []string{"smile", "mouth-open", "eyes-closed", "wink", "brows-up", "kiss", "cheek-puff", "head-tilt"}

// StoredFace is one face as stored.
type StoredFace struct {
	Box   [4]float64      `json:"box"`   // x, y, w, h in 0..1 (y down)
	Score float64         `json:"score"` // 0..1
	Pts   string          `json:"pts"`   // base64 f32[478 × 3]
	Shape string          `json:"shapes"`
	Pose  []float64       `json:"pose"`            // 16, column-major
	Moods map[string]bool `json:"moods,omitempty"` // the user's overrides only
}

// StoredFaceData is faces.json.
type StoredFaceData struct {
	V         int          `json:"v"`
	W         int          `json:"w"`
	H         int          `json:"h"`
	Models    FaceModels   `json:"models"`
	Faces     []StoredFace `json:"faces"`
	Parts     string       `json:"parts"`
	CreatedMs int64        `json:"createdMs"`
}

// FaceModels names the models that found the faces (sha256 prefixes).
type FaceModels struct {
	Face  string `json:"face"`
	Parts string `json:"parts"`
}

var shaPrefixRe = regexp.MustCompile(`^[0-9a-f]{12}$`)

// ParseFaceData reads and checks faces.json bytes.
func ParseFaceData(raw []byte) (StoredFaceData, error) {
	var d StoredFaceData
	if len(raw) > MaxFaceDataSize {
		return d, core.Errorf(core.CodeValidation, "The face data is too big")
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return d, core.Errorf(core.CodeValidation, "The face data can't be read")
	}
	return d, d.Check()
}

// Check validates face data (shapes, ranges, sizes).
func (d StoredFaceData) Check() error {
	bad := func(f string, a ...any) error { return core.Errorf(core.CodeValidation, "Bad face data: "+f, a...) }
	if d.V != FaceDataVersion {
		return bad("version %d", d.V)
	}
	if d.W < 1 || d.H < 1 || d.W > 65535 || d.H > 65535 {
		return bad("size %dx%d", d.W, d.H)
	}
	if !shaPrefixRe.MatchString(d.Models.Face) || !shaPrefixRe.MatchString(d.Models.Parts) {
		return bad("models")
	}
	if len(d.Faces) > MaxFaces {
		return bad("%d faces", len(d.Faces))
	}
	if d.Parts != PartsFile {
		return bad("parts %q", d.Parts)
	}
	for i, f := range d.Faces {
		if err := f.check(); err != nil {
			return bad("face %d: %v", i, err)
		}
	}
	return nil
}

func finite(v ...float64) bool {
	for _, x := range v {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return false
		}
	}
	return true
}

func (f StoredFace) check() error {
	b := f.Box
	if !finite(b[:]...) || b[0] < -0.5 || b[1] < -0.5 || b[2] <= 0 || b[3] <= 0 || b[0]+b[2] > 1.5 || b[1]+b[3] > 1.5 {
		return fmt.Errorf("box %v", b)
	}
	if !finite(f.Score) || f.Score < 0 || f.Score > 1 {
		return fmt.Errorf("score %v", f.Score)
	}
	if len(f.Pose) != 16 || !finite(f.Pose...) {
		return fmt.Errorf("pose")
	}
	if _, err := decodeF32(f.Pts, FacePoints*3); err != nil {
		return fmt.Errorf("points: %w", err)
	}
	if _, err := decodeF32(f.Shape, Blendshapes); err != nil {
		return fmt.Errorf("shapes: %w", err)
	}
	for k := range f.Moods {
		known := false
		for _, m := range Moods {
			known = known || k == m
		}
		if !known {
			return fmt.Errorf("mood %q", k)
		}
	}
	return nil
}

// decodeF32 decodes base64 little-endian float32s, exactly n of them, all finite.
func decodeF32(s string, n int) ([]float32, error) {
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, fmt.Errorf("not base64")
	}
	if len(raw) != n*4 {
		return nil, fmt.Errorf("%d bytes, want %d", len(raw), n*4)
	}
	out := make([]float32, n)
	for i := range out {
		v := math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4:]))
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return nil, fmt.Errorf("value %d isn't a number", i)
		}
		out[i] = v
	}
	return out, nil
}

// EncodeF32 is decodeF32's inverse (tests and vectors).
func EncodeF32(v []float32) string {
	raw := make([]byte, len(v)*4)
	for i, x := range v {
		binary.LittleEndian.PutUint32(raw[i*4:], math.Float32bits(x))
	}
	return base64.StdEncoding.EncodeToString(raw)
}
