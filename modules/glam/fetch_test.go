package glam

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"toolbox/core"
)

// withModels swaps the pinned files for small fakes served by an httptest
// server and returns the module and the request counter.
func withModels(t *testing.T, tamper bool) (*Module, *atomic.Int32) {
	t.Helper()
	bodies := map[string]string{"/face": strings.Repeat("F", 3000), "/parts": strings.Repeat("P", 5000)}
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		b, ok := bodies[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if tamper {
			b = strings.ToLower(b)
		}
		http.ServeContent(w, r, "", time.Time{}, strings.NewReader(b))
	}))
	t.Cleanup(srv.Close)
	orig, origURL := Models, modelURLOf
	t.Cleanup(func() { Models, modelURLOf = orig, origURL })
	Models = nil
	for _, f := range orig {
		path := "/" + f.Key
		sum := sha256.Sum256([]byte(bodies[path]))
		Models = append(Models, ModelFile{Key: f.Key, File: f.File, SHA256: hex.EncodeToString(sum[:]), Bytes: int64(len(bodies[path]))})
	}
	modelURLOf = func(f ModelFile) string { return srv.URL + "/" + f.Key }
	return newModule(t), &hits
}

func TestFetchModel(t *testing.T) {
	m, hits := withModels(t, false)
	if _, err := m.ModelURLs(); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeDependencyMissing {
		t.Fatalf("missing models = %v", err)
	}
	if m.ModelPresent(ModelPreset) {
		t.Fatal("present before download")
	}
	job, _ := newJob(t, nil, nil)
	if err := m.FetchModel(context.Background(), job, ModelPreset); err != nil {
		t.Fatal(err)
	}
	if !m.ModelPresent(ModelPreset) {
		t.Fatal("not present after download")
	}
	left, _ := filepath.Glob(filepath.Join(m.ModelDir(), "*.part"))
	if len(left) != 0 {
		t.Errorf("part files left: %v", left)
	}
	urls, err := m.ModelURLs()
	if err != nil || urls.Face != "/media/face_landmarker.task" || urls.Parts != "/media/selfie_multiclass_256x256.tflite" {
		t.Fatalf("urls = %+v, %v", urls, err)
	}
	// A second fetch downloads nothing.
	before := hits.Load()
	if err := m.FetchModel(context.Background(), job, ModelPreset); err != nil || hits.Load() != before {
		t.Errorf("refetch: %v, %d requests", err, hits.Load()-before)
	}
	// Remove.
	if err := m.RemoveModel(ModelPreset); err != nil || m.ModelPresent(ModelPreset) {
		t.Errorf("remove: %v", err)
	}
}

func TestFetchModelResumes(t *testing.T) {
	m, _ := withModels(t, false)
	if err := os.MkdirAll(m.ModelDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	part := m.ModelPath(Models[0]) + ".part"
	if err := os.WriteFile(part, []byte(strings.Repeat("F", 1000)), 0o644); err != nil {
		t.Fatal(err)
	}
	job, _ := newJob(t, nil, nil)
	if err := m.FetchModel(context.Background(), job, ModelPreset); err != nil {
		t.Fatal(err)
	}
	if !m.ModelPresent(ModelPreset) {
		t.Fatal("resume produced a bad file")
	}
}

func TestFetchModelShaMismatch(t *testing.T) {
	m, _ := withModels(t, true)
	job, _ := newJob(t, nil, nil)
	err := m.FetchModel(context.Background(), job, ModelPreset)
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "corrupted") {
		t.Fatalf("err = %v", err)
	}
	files, _ := filepath.Glob(filepath.Join(m.ModelDir(), "*"))
	if len(files) != 0 {
		t.Errorf("files left after a bad download: %v", files)
	}
}

func TestFetchModelCancelAndUnknown(t *testing.T) {
	m, _ := withModels(t, false)
	job, _ := newJob(t, nil, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := m.FetchModel(ctx, job, ModelPreset); err == nil {
		t.Error("cancelled fetch succeeded")
	}
	if err := m.FetchModel(context.Background(), job, "other"); core.AsAppError(err) == nil {
		t.Error("unknown preset accepted")
	}
	if err := New(Config{}).FetchModel(context.Background(), job, ModelPreset); core.AsAppError(err) == nil {
		t.Error("no models dir accepted")
	}
}
