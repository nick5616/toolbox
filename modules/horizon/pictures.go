package horizon

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	_ "image/jpeg" // frames and thumbnails
	_ "image/png"  // the print and the cover
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	"toolbox/core"
	"toolbox/core/arrange/export"
	"toolbox/core/proc"
)

// The pictures (SPEC "The scroll itself"): the window paints them, this files
// them. Big ones arrive in pieces.

const (
	maxPictureBytes = 200 << 20
	maxChunk        = 8 << 20
	maxFrames       = 3600
	maxThumbBytes   = 2 << 20
	pictureName     = "picture.part"
)

var uploadID = regexp.MustCompile(`^[0-9A-Z]{26}$`)

func (m *Module) uploadDir(id string) (string, error) {
	if !uploadID.MatchString(id) {
		return "", core.ValidationError("That upload doesn't exist", nil)
	}
	return filepath.Join(m.cfg.StateDir, "horizon-uploads", id), nil
}

// UploadStart opens a place for a picture or a video's frames.
func (s *Service) UploadStart() (string, error) {
	id := core.NewID()
	dir, err := s.m.uploadDir(id)
	if err != nil {
		return "", err
	}
	sweepUploads(filepath.Dir(dir), time.Now().Add(-24*time.Hour))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't make room for the picture").WithCause(err)
	}
	return id, nil
}

// sweepUploads removes uploads a closed window left behind.
func sweepUploads(dir string, before time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if info, err := e.Info(); err == nil && uploadID.MatchString(e.Name()) && info.ModTime().Before(before) {
			_ = os.RemoveAll(filepath.Join(dir, e.Name()))
		}
	}
}

// UploadCancel throws an upload away.
func (s *Service) UploadCancel(id string) {
	if dir, err := s.m.uploadDir(id); err == nil {
		_ = os.RemoveAll(dir)
	}
}

func decodeChunk(b64 string) ([]byte, error) {
	if len(b64) > base64.StdEncoding.EncodedLen(maxChunk) {
		return nil, core.ValidationError("That piece of the picture is too large", nil)
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return nil, core.ValidationError("The picture isn't valid", nil)
	}
	return data, nil
}

// UploadPiece appends to a picture.
func (s *Service) UploadPiece(id, b64 string) error {
	dir, err := s.m.uploadDir(id)
	if err != nil {
		return err
	}
	data, err := decodeChunk(b64)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(dir, pictureName), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil || st.Size()+int64(len(data)) > maxPictureBytes {
		return core.ValidationError("The picture is too large to save", nil)
	}
	_, err = f.Write(data)
	return err
}

// UploadFrame stores one JPEG frame of a video.
func (s *Service) UploadFrame(id string, index int, b64 string) error {
	dir, err := s.m.uploadDir(id)
	if err != nil {
		return err
	}
	if index < 0 || index >= maxFrames {
		return core.ValidationError("The video is too long", nil)
	}
	data, err := decodeChunk(b64)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, fmt.Sprintf("f%05d.jpg", index)), data, 0o644)
}

func (m *Module) pictureFile(ctx context.Context, projectID, suffix, ext string) (core.StoredProject, string, error) {
	p, err := m.docs.Load(ctx, projectID)
	if err != nil {
		return p, "", err
	}
	dir, err := m.library()
	if err != nil {
		return p, "", err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return p, "", core.Errorf(core.CodeInternal, "Couldn't create the Horizon folder").WithCause(err)
	}
	return p, core.UniquePath(dir, export.SafeName(p.Name)+" "+suffix, ext), nil
}

// SavePicture files an uploaded PNG as the piece's long print ("scroll") or
// square cover ("cover").
func (s *Service) SavePicture(id, projectID, kind string) (core.Output, error) {
	ctx := context.Background()
	var none core.Output
	dir, err := s.m.uploadDir(id)
	if err != nil {
		return none, err
	}
	defer os.RemoveAll(dir)
	if kind != "scroll" && kind != "cover" {
		return none, core.ValidationError("That isn't a picture Horizon makes", nil)
	}
	data, err := os.ReadFile(filepath.Join(dir, pictureName))
	if err != nil {
		return none, core.ValidationError("The picture didn't arrive", nil)
	}
	if _, format, err := image.DecodeConfig(bytes.NewReader(data)); err != nil || format != "png" {
		return none, core.ValidationError("The picture isn't a valid PNG", nil)
	}
	_, dest, err := s.m.pictureFile(ctx, projectID, kind, ".png")
	if err != nil {
		return none, err
	}
	if err := os.WriteFile(dest, data, 0o644); err != nil {
		return none, core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	out, err := core.NewOutput(dest, "", ModuleID)
	if err != nil {
		return none, err
	}
	if s.m.cfg.Outputs != nil {
		if out, err = s.m.cfg.Outputs.UpsertOutput(ctx, out); err != nil {
			return none, err
		}
	}
	if s.m.cfg.Emitter != nil {
		s.m.cfg.Emitter.Emit(core.EventLibraryAdded, out)
	}
	return out, nil
}

// MakeVideo queues the uploaded frames into a looping MP4.
func (s *Service) MakeVideo(id, projectID string, fps int) ([]core.Job, error) {
	if _, err := s.m.uploadDir(id); err != nil {
		return nil, err
	}
	d, err := s.Get(projectID)
	if err != nil {
		return nil, err
	}
	return s.m.submit(partPaths(d), Options{Action: "video", Project: projectID, Upload: id, FPS: fps})
}

func (m *Module) runVideo(ctx context.Context, job *core.JobContext, o Options) error {
	dir, err := m.uploadDir(o.Upload)
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	if o.FPS < 1 || o.FPS > 60 {
		return core.ValidationError("That frame rate isn't supported", nil)
	}
	if _, err := os.Stat(filepath.Join(dir, "f00000.jpg")); err != nil {
		return core.ValidationError("The frames didn't arrive", nil)
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	p, dest, err := m.pictureFile(ctx, o.Project, "loop", ".mp4")
	if err != nil {
		return err
	}
	job.SetTitle("Looping " + p.Name)
	job.Progress(0.1, "Pressing frames")
	frames, _ := filepath.Glob(filepath.Join(dir, "f*.jpg"))
	tmp := filepath.Join(dir, "loop.mp4")
	var last string
	if _, err := proc.Run(ctx, proc.Spec{
		Path: ffmpeg, Dir: dir,
		Args: []string{
			"-hide_banner", "-nostdin", "-y", "-framerate", strconv.Itoa(o.FPS), "-i", "f%05d.jpg",
			"-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-crf", "18",
			"-preset", "medium", "-movflags", "+faststart", "-progress", "pipe:1", "loop.mp4",
		},
		OnStderr: func(line string) { last = line },
		OnStdout: func(line string) {
			var n int
			if _, err := fmt.Sscanf(line, "frame=%d", &n); err == nil && len(frames) > 0 {
				job.Progress(0.1+0.85*float64(n)/float64(len(frames)), "Pressing frames")
			}
		},
	}); err != nil {
		return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't make the video").WithHint(last).WithCause(err)
	}
	if err := moveFile(tmp, dest); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the video").WithCause(err)
	}
	d, err := m.document(ctx, o.Project)
	if err != nil {
		return err
	}
	_, err = job.OutputFrom(dest, partPaths(d)...)
	return err
}

func moveFile(src, dst string) error {
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, data, 0o644)
}

// SaveThumb stores a piece's little scroll (JPEG, base64) for the wall of pieces.
func (s *Service) SaveThumb(id, jpegBase64 string) error {
	ctx := context.Background()
	if _, err := s.m.docs.Load(ctx, id); err != nil {
		return err
	}
	data, err := decodeChunk(jpegBase64)
	if err != nil {
		return err
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format != "jpeg" || len(data) > maxThumbBytes || cfg.Width > 4000 || cfg.Height > 4000 {
		return core.ValidationError("That isn't a thumbnail", nil)
	}
	if err := os.MkdirAll(s.m.docs.Dir(id), 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't create the piece's folder").WithCause(err)
	}
	tmp := s.m.docs.ThumbPath(id) + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.m.docs.ThumbPath(id))
}
