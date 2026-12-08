package glam

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"toolbox/core"
)

// downloadClient fetches the model files (no overall timeout: cancellation
// goes through the context).
var downloadClient = &http.Client{Transport: &http.Transport{
	Proxy:                 http.ProxyFromEnvironment,
	ResponseHeaderTimeout: 30 * time.Second,
	TLSHandshakeTimeout:   15 * time.Second,
}}

// modelURLOf is a seam for tests (the pinned URL by default).
var modelURLOf = func(f ModelFile) string { return f.URL }

// FetchModel implements core.ModelProvider: downloads the two pinned files
// into <models>/glam/, each to <file>.part (resuming with a Range request),
// sha256-verified, then renamed. A no-op when everything is present.
func (m *Module) FetchModel(ctx context.Context, job *core.JobContext, preset string) error {
	if preset != ModelPreset {
		return core.ValidationError("Unknown Glam model", map[string]string{"preset": preset})
	}
	if m.ModelDir() == "" {
		return core.Errorf(core.CodeInternal, "The models folder isn't available")
	}
	if m.ModelPresent(preset) {
		job.Progress(1, "Already downloaded")
		return nil
	}
	if err := os.MkdirAll(m.ModelDir(), 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the models folder").WithCause(err)
	}
	var total int64
	for _, f := range Models {
		total += f.Bytes
	}
	var base int64
	for _, f := range Models {
		final := m.ModelPath(f)
		if fi, err := os.Stat(final); err == nil && fi.Size() == f.Bytes {
			base += f.Bytes
			continue
		}
		start := base
		err := fetchFile(ctx, f, final, func(done int64) {
			job.Progress(float64(start+done)/float64(total)*0.99, "Downloading "+f.File)
		})
		if err != nil {
			return err
		}
		base += f.Bytes
	}
	job.Progress(1, "Glam face models are ready")
	return nil
}

func fetchFile(ctx context.Context, f ModelFile, final string, progress func(done int64)) error {
	part := final + ".part"
	var have int64
	if fi, err := os.Stat(part); err == nil && fi.Size() < f.Bytes {
		have = fi.Size()
	} else if err == nil {
		_ = os.Remove(part)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, modelURLOf(f), nil)
	if err != nil {
		return fmt.Errorf("download %s: %w", f.File, err)
	}
	if have > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", have))
	}
	resp, err := downloadClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return core.Errorf(core.CodeToolFailed, "Couldn't download %s", f.File).WithHint("Check your internet connection and try again").WithCause(err)
	}
	defer resp.Body.Close()
	flags := os.O_WRONLY | os.O_CREATE
	switch resp.StatusCode {
	case http.StatusOK:
		flags |= os.O_TRUNC
		have = 0
	case http.StatusPartialContent:
		flags |= os.O_APPEND
	default:
		return core.Errorf(core.CodeToolFailed, "Couldn't download %s (server said %d)", f.File, resp.StatusCode).WithHint("Try again later")
	}
	out, err := os.OpenFile(part, flags, 0o644)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write %s", f.File).WithCause(err)
	}
	done := have
	buf := make([]byte, 256<<10)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := out.Write(buf[:n]); werr != nil {
				out.Close()
				return core.Errorf(core.CodeInternal, "Couldn't write %s", f.File).WithCause(werr)
			}
			done += int64(n)
			progress(done)
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			out.Close()
			if ctx.Err() != nil {
				return ctx.Err() // the .part stays for a resume
			}
			return core.Errorf(core.CodeToolFailed, "The download of %s was interrupted", f.File).WithHint("Try again").WithCause(rerr)
		}
	}
	if err := out.Close(); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write %s", f.File).WithCause(err)
	}
	sum, err := fileSHA256(part)
	if err != nil {
		return fmt.Errorf("hash %s: %w", f.File, err)
	}
	if sum != f.SHA256 {
		_ = os.Remove(part)
		return core.Errorf(core.CodeToolFailed, "The download of %s was corrupted", f.File).WithHint("Try again")
	}
	if err := os.Rename(part, final); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't finish %s", f.File).WithCause(err)
	}
	return nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// ModelURLs returns the MediaService URLs of the two models, or
// dependency_missing while the Glam pack's models aren't installed.
func (m *Module) ModelURLs() (ModelURLs, error) {
	if !m.ModelPresent(ModelPreset) {
		return ModelURLs{}, core.ErrDependencyMissing("glam-faces", "Install the Glam pack from Settings → Tool packs")
	}
	if m.cfg.MediaURL == nil {
		return ModelURLs{}, core.Errorf(core.CodeInternal, "The models can't be served")
	}
	var out ModelURLs
	for _, f := range Models {
		u, err := m.cfg.MediaURL(m.ModelPath(f))
		if err != nil {
			return ModelURLs{}, fmt.Errorf("model url %s: %w", f.Key, err)
		}
		switch f.Key {
		case "face":
			out.Face = u
		case "parts":
			out.Parts = u
		}
	}
	return out, nil
}
