package glam

import (
	"encoding/json"
	"flag"
	"math"
	"os"
	"path/filepath"
	"testing"
)

var update = flag.Bool("update", false, "rewrite core/testdata/glam-faces.json")

const facesVectors = "../../core/testdata/glam-faces.json"

// faceVector is one shared case (frontend/src/glam/track/format.test.ts reads the same file).
type faceVector struct {
	Name  string          `json:"name"`
	JSON  json.RawMessage `json:"json"`
	Valid bool            `json:"valid"`
	// For valid cases: what decoding must give.
	Faces  int        `json:"faces,omitempty"`
	Point7 [3]float32 `json:"point7,omitempty"` // face 0, point 7 (x, y, z)
	Shape9 float32    `json:"shape9,omitempty"` // face 0, blendshape 9
	Pose12 float64    `json:"pose12,omitempty"` // face 0, pose[12]
}

func synthFace(k int) StoredFace {
	pts := make([]float32, FacePoints*3)
	for i := range FacePoints {
		pts[i*3] = float32(0.3+0.4*float64(i%22)/21) + float32(k)*0.01
		pts[i*3+1] = float32(0.2 + 0.5*float64(i/22)/21)
		pts[i*3+2] = -float32(i%7+1) * 0.01
	}
	shapes := make([]float32, Blendshapes)
	for i := range shapes {
		shapes[i] = float32(i) / 64
	}
	pose := []float64{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, -1.25, -40, 1}
	return StoredFace{Box: [4]float64{0.3, 0.2, 0.4, 0.5}, Score: 0.97, Pts: EncodeF32(pts), Shape: EncodeF32(shapes), Pose: pose}
}

func synthData(n int) StoredFaceData {
	d := StoredFaceData{V: 1, W: 4032, H: 3024, Models: FaceModels{Face: "64184e229b26", Parts: "c6748b1253a9"}, Faces: []StoredFace{}, Parts: PartsFile, CreatedMs: 1765000000000}
	for k := range n {
		d.Faces = append(d.Faces, synthFace(k))
	}
	return d
}

func point7(d StoredFaceData) [3]float32 {
	p, _ := decodeF32(d.Faces[0].Pts, FacePoints*3)
	return [3]float32{p[21], p[22], p[23] + 0} // +0: no negative zero in the file
}

func buildVectors(t *testing.T) []faceVector {
	t.Helper()
	enc := func(v any) json.RawMessage {
		raw, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	valid := synthData(2)
	valid.Faces[1].Moods = map[string]bool{"smile": true, "wink": false}
	out := []faceVector{
		{Name: "two faces", JSON: enc(valid), Valid: true, Faces: 2, Point7: point7(valid), Shape9: 9.0 / 64, Pose12: 0.5},
		{Name: "no face", JSON: enc(synthData(0)), Valid: true},
	}
	mut := func(name string, f func(*StoredFaceData)) {
		d := synthData(1)
		f(&d)
		out = append(out, faceVector{Name: name, JSON: enc(d), Valid: false})
	}
	mut("version 2", func(d *StoredFaceData) { d.V = 2 })
	mut("zero size", func(d *StoredFaceData) { d.W = 0 })
	mut("seven faces", func(d *StoredFaceData) {
		for range 6 {
			d.Faces = append(d.Faces, synthFace(1))
		}
	})
	mut("short points", func(d *StoredFaceData) { d.Faces[0].Pts = EncodeF32(make([]float32, 477*3)) })
	mut("nan point", func(d *StoredFaceData) {
		p := make([]float32, FacePoints*3)
		p[5] = float32(math.NaN())
		d.Faces[0].Pts = EncodeF32(p)
	})
	mut("short shapes", func(d *StoredFaceData) { d.Faces[0].Shape = EncodeF32(make([]float32, 51)) })
	mut("pose of 15", func(d *StoredFaceData) { d.Faces[0].Pose = d.Faces[0].Pose[:15] })
	mut("score above 1", func(d *StoredFaceData) { d.Faces[0].Score = 1.2 })
	mut("empty box", func(d *StoredFaceData) { d.Faces[0].Box[2] = 0 })
	mut("unknown mood", func(d *StoredFaceData) { d.Faces[0].Moods = map[string]bool{"grin": true} })
	mut("other parts file", func(d *StoredFaceData) { d.Parts = "../x.png" })
	mut("bad model hash", func(d *StoredFaceData) { d.Models.Face = "xyz" })
	out = append(out, faceVector{Name: "not base64", JSON: json.RawMessage(`{"v":1,"w":10,"h":10,"models":{"face":"64184e229b26","parts":"c6748b1253a9"},"faces":[{"box":[0.1,0.1,0.5,0.5],"score":0.9,"pts":"%%%","shapes":"","pose":[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}],"parts":"parts.png","createdMs":0}`), Valid: false})
	return out
}

func TestWriteVectors(t *testing.T) {
	if !*update {
		t.Skip("run with -update to rewrite the vectors")
	}
	raw, err := json.MarshalIndent(buildVectors(t), "", " ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.FromSlash(facesVectors), append(raw, '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestFaceDataVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.FromSlash(facesVectors))
	if err != nil {
		t.Fatal(err)
	}
	var vs []faceVector
	if err := json.Unmarshal(raw, &vs); err != nil {
		t.Fatal(err)
	}
	if len(vs) < 10 {
		t.Fatalf("only %d vectors", len(vs))
	}
	for _, v := range vs {
		d, err := ParseFaceData(v.JSON)
		if (err == nil) != v.Valid {
			t.Errorf("%s: err %v, want valid=%v", v.Name, err, v.Valid)
			continue
		}
		if !v.Valid {
			continue
		}
		if len(d.Faces) != v.Faces {
			t.Errorf("%s: %d faces", v.Name, len(d.Faces))
		}
		if v.Faces > 0 {
			pts, _ := decodeF32(d.Faces[0].Pts, FacePoints*3)
			sh, _ := decodeF32(d.Faces[0].Shape, Blendshapes)
			if [3]float32{pts[21], pts[22], pts[23]} != v.Point7 || sh[9] != v.Shape9 || d.Faces[0].Pose[12] != v.Pose12 {
				t.Errorf("%s: decoded values differ", v.Name)
			}
		}
	}
}

func TestFaceDataTooBig(t *testing.T) {
	if _, err := ParseFaceData(make([]byte, MaxFaceDataSize+1)); err == nil {
		t.Error("over 1 MiB must be refused")
	}
}

func TestLookVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.FromSlash("../../core/testdata/glam-looks.json"))
	if err != nil {
		t.Fatal(err)
	}
	var vs []struct {
		Name    string          `json:"name"`
		GoValid bool            `json:"goValid"`
		Look    json.RawMessage `json:"look"`
	}
	if err := json.Unmarshal(raw, &vs); err != nil {
		t.Fatal(err)
	}
	for _, v := range vs {
		if err := CheckLook(string(v.Look)); (err == nil) != v.GoValid {
			t.Errorf("%s: err %v, want valid=%v", v.Name, err, v.GoValid)
		}
	}
}
