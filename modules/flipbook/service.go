package flipbook

import (
	"context"
	"encoding/json"
	"fmt"
	"runtime"

	"toolbox/core"
	"toolbox/core/deps"
)

// FlipbookService is Flipbook's Wails service (SPEC §4.2). Every method that
// isn't marked real returns core.NotImplemented until Wave 1 (F3).
type FlipbookService struct {
	jobs *core.Jobs
	m    *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, m *Module) *FlipbookService {
	return &FlipbookService{jobs: jobs, m: m}
}

// Projects lists the flipbooks, most recently changed first.
func (s *FlipbookService) Projects() ([]core.ProjectInfo, error) {
	return s.m.docs.List(context.Background())
}

// Create makes a flipbook and returns its project ID. preset is one of
// Presets or "custom" (which uses w and h); fps 0 = 8; paper "" = Cream.
func (s *FlipbookService) Create(name string, preset string, w, h, fps int, paper string) (string, error) {
	var doc FlipDoc
	var err error
	if preset == "custom" {
		doc, err = NewDocSized(w, h, fps, paper)
	} else {
		doc, err = NewDoc(preset, fps, paper)
	}
	if err != nil {
		return "", err
	}
	return s.m.createProject(context.Background(), name, doc)
}

// Load returns a flipbook's document, after compacting its files (anything the
// saved document no longer references and that isn't brand new is deleted).
func (s *FlipbookService) Load(id string) (FlipDoc, error) {
	return s.m.open(context.Background(), id)
}

// Inks returns .ink files as base64, keyed "<frame>/<layer>" (at most 256 keys
// per call). A layer with no file is left out (it is empty).
func (s *FlipbookService) Inks(id string, keys []string) (map[string]string, error) {
	return s.m.readInks(context.Background(), id, keys)
}

// SaveInks writes .ink files ("" deletes), at most 8 MiB per call. Save these
// before the document that references them.
func (s *FlipbookService) SaveInks(id string, inks map[string]string) error {
	return s.m.writeInks(context.Background(), id, inks)
}

// BadInks lists drawings that couldn't be read and were set aside as
// .ink.bad ("<frame>/<layer>"), for the "Some drawings couldn't be read" banner.
func (s *FlipbookService) BadInks(id string) ([]string, error) {
	return s.m.badInks(context.Background(), id)
}

// ClearBadInks deletes the set-aside drawings (the banner's "Clear them").
func (s *FlipbookService) ClearBadInks(id string) error {
	return s.m.clearBadInks(context.Background(), id)
}

// ProjectBytes is the size of the flipbook's folder, for the large-project
// warning at 1.5 GB (LargeProjectBytes).
func (s *FlipbookService) ProjectBytes(id string) (int64, error) {
	return s.m.projectBytes(context.Background(), id)
}

// LargeProjectBytes is the size at which the UI warns that a flipbook is large.
func (s *FlipbookService) LargeProjectBytes() int64 { return largeProjectBytes }

// SaveDoc validates and saves the document and name. It never deletes files.
func (s *FlipbookService) SaveDoc(id, name string, doc FlipDoc) error {
	return s.m.saveDoc(context.Background(), id, name, doc)
}

// Close compacts the project's files (deletes what the document no longer references).
func (s *FlipbookService) Close(id string) error {
	ctx := context.Background()
	doc, err := s.m.loadDoc(ctx, id)
	if err != nil {
		return err
	}
	return s.m.compact(s.m.docs.Dir(id), doc, 0)
}

// SaveThumbs writes thumb.jpg and reel.jpg from data URLs ("" leaves a file alone).
func (s *FlipbookService) SaveThumbs(id, thumbJPEG, reelJPEG string) error {
	return s.m.saveThumbs(context.Background(), id, thumbJPEG, reelJPEG)
}

// PhotoURL returns a media URL for a photo.
func (s *FlipbookService) PhotoURL(id, photoID string) (string, error) {
	return s.m.photoURL(context.Background(), id, photoID)
}

// SavePhoto stores a camera capture (already W x H, at most 8 MiB) and returns its photo ID.
func (s *FlipbookService) SavePhoto(id, jpegDataURL string) (string, error) {
	return s.m.savePhoto(context.Background(), id, jpegDataURL)
}

func (s *FlipbookService) submit(inputs []string, jo JobOptions) (core.Job, error) {
	if s.jobs == nil {
		return core.Job{}, core.Errorf(core.CodeInternal, "Flipbook has no job manager")
	}
	raw, err := json.Marshal(jo)
	if err != nil {
		return core.Job{}, fmt.Errorf("encode job options: %w", err)
	}
	jobs, err := s.jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
	if err != nil {
		return core.Job{}, err
	}
	if len(jobs) == 0 {
		return core.Job{}, core.Errorf(core.CodeInternal, "The job wasn't queued")
	}
	return jobs[0], nil
}

// needTool fails early (before queueing) when a managed tool is known to be missing.
func (s *FlipbookService) needTool(id string) error {
	if s.m.d.Tool == nil {
		return nil
	}
	if _, err := s.m.d.Tool(id); err != nil {
		return err
	}
	return nil
}

// ImportPhotos starts the "From photos" job.
func (s *FlipbookService) ImportPhotos(id string, paths []string, o ImportPhotoOptions) (core.Job, error) {
	if err := o.Validate(); err != nil {
		return core.Job{}, err
	}
	if err := core.ValidateFileInputs(paths, core.ImageExtensions); err != nil {
		return core.Job{}, err
	}
	doc, err := s.m.loadDoc(context.Background(), id)
	if err != nil {
		return core.Job{}, err
	}
	if len(doc.Frames) >= MaxFrames {
		return core.Job{}, core.ValidationError(fmt.Sprintf("This flipbook is full (%d frames)", MaxFrames), nil)
	}
	return s.submit(paths, JobOptions{Action: ActionImportPhotos, Project: id, Photos: &o})
}

// ImportVideo starts the "From a video" job. A range that would make more
// frames than fit is refused here, naming the longest range that does.
func (s *FlipbookService) ImportVideo(id string, path string, o ImportVideoOptions) (core.Job, error) {
	if err := o.Validate(); err != nil {
		return core.Job{}, err
	}
	if err := core.ValidateFileInputs([]string{path}, core.VideoExtensions); err != nil {
		return core.Job{}, err
	}
	doc, err := s.m.loadDoc(context.Background(), id)
	if err != nil {
		return core.Job{}, err
	}
	if err := CheckVideoRange(doc, o); err != nil {
		return core.Job{}, err
	}
	if err := s.needTool(deps.FFmpeg); err != nil {
		return core.Job{}, err
	}
	return s.submit([]string{path}, JobOptions{Action: ActionImportVideo, Project: id, Video: &o})
}

// ImportResult reads a finished import job's result.
func (s *FlipbookService) ImportResult(jobID string) (ImportResult, error) {
	if r, ok := s.m.keptResult(jobID); ok {
		return r, nil
	}
	if s.jobs == nil {
		return ImportResult{}, core.Errorf(core.CodeNotFound, "That import isn't known")
	}
	j, err := s.jobs.Get(context.Background(), jobID)
	if err != nil {
		return ImportResult{}, err
	}
	if j.ModuleID != ModuleID {
		return ImportResult{}, core.Errorf(core.CodeNotFound, "That import isn't known")
	}
	if j.Status != core.JobDone {
		return ImportResult{}, core.ValidationError("That import hasn't finished", nil)
	}
	var r ImportResult
	if j.ResultJSON == "" || json.Unmarshal([]byte(j.ResultJSON), &r) != nil {
		return ImportResult{}, core.Errorf(core.CodeNotFound, "That import's result is no longer available")
	}
	if r.Frames == nil {
		r.Frames = []ImportedFrame{}
	}
	if r.Skipped == nil {
		r.Skipped = []SkippedFile{}
	}
	return r, nil
}

// SaveSound stores a WAV (at most 16 MiB, 60 s) in the bin and returns its entry.
func (s *FlipbookService) SaveSound(id, name, kind, kitID, source, wavBase64 string) (FlipSound, error) {
	return s.m.saveSound(context.Background(), id, name, kind, kitID, source, wavBase64)
}

// SoundURL returns a media URL for a sound.
func (s *FlipbookService) SoundURL(id, soundID string) (string, error) {
	return s.m.soundURL(context.Background(), id, soundID)
}

// SetMusic copies an audio file in as the music (at most 200 MB, 10 min).
func (s *FlipbookService) SetMusic(id, path string) (FlipMusic, error) {
	return s.m.setMusic(context.Background(), id, path)
}

// MusicURL returns a media URL for the music.
func (s *FlipbookService) MusicURL(id string) (string, error) {
	return s.m.musicURL(context.Background(), id)
}

// Rename renames a flipbook.
func (s *FlipbookService) Rename(id, name string) error {
	return s.m.rename(context.Background(), id, name)
}

// Duplicate copies a flipbook (every file included) and returns the copy's ID.
func (s *FlipbookService) Duplicate(id string) (string, error) {
	return s.m.duplicate(context.Background(), id)
}

// Delete deletes a flipbook and its folder.
func (s *FlipbookService) Delete(id string) error {
	return s.m.deleteProject(context.Background(), id)
}

// Export starts an export job (SPEC §6).
func (s *FlipbookService) Export(id string, o ExportOptions) (core.Job, error) {
	if err := o.Validate(); err != nil {
		return core.Job{}, err
	}
	doc, err := s.m.loadDoc(context.Background(), id)
	if err != nil {
		return core.Job{}, err
	}
	from, to, err := resolveRange(o, len(doc.Frames))
	if err != nil {
		return core.Job{}, err
	}
	photos := false
	for _, f := range doc.Frames[from : to+1] {
		photos = photos || f.Photo != ""
	}
	if o.Format == FormatMP4 || (o.Format == FormatGIF && photos) {
		if err := s.needTool(deps.FFmpeg); err != nil {
			return core.Job{}, err
		}
	}
	return s.submit(nil, JobOptions{Action: ActionExport, Project: id, Export: &o})
}

// ImportPackage starts a .flipbook import; the result's Project is the new project's ID.
func (s *FlipbookService) ImportPackage(path string) (core.Job, error) {
	if err := core.ValidateFileInputs([]string{path}, []string{PackageExt}); err != nil {
		return core.Job{}, err
	}
	return s.submit([]string{path}, JobOptions{Action: ActionImportPackage, Package: &ImportPackageOptions{}})
}

// Stamps lists the user's stamps.
func (s *FlipbookService) Stamps() ([]UserStamp, error) { return s.m.listStamps() }

// SaveStamp stores a user stamp (an empty ID makes a new one).
func (s *FlipbookService) SaveStamp(st UserStamp) (UserStamp, error) { return s.m.saveStamp(st) }

// DeleteStamp removes a user stamp.
func (s *FlipbookService) DeleteStamp(id string) error { return s.m.deleteStamp(id) }

// Privacy settings pages (the only values OpenPrivacySettings opens).
const (
	winCameraURI = "ms-settings:privacy-webcam"
	winMicURI    = "ms-settings:privacy-microphone"
	macCameraURI = "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
	macMicURI    = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
)

// PrivacyURI returns the fixed OS settings URI for kind ("camera" |
// "microphone") on goos, or a validation error.
func PrivacyURI(goos, kind string) (string, error) {
	if kind != "camera" && kind != "microphone" {
		return "", core.ValidationError(fmt.Sprintf("Unknown privacy page %q", kind), map[string]string{"kind": "Use camera or microphone"})
	}
	switch goos {
	case "windows":
		if kind == "camera" {
			return winCameraURI, nil
		}
		return winMicURI, nil
	case "darwin":
		if kind == "camera" {
			return macCameraURI, nil
		}
		return macMicURI, nil
	}
	return "", core.Errorf(core.CodeNotImplemented, "Privacy settings can't be opened on this system")
}

// OpenPrivacySettings opens the OS camera or microphone privacy page (real).
// kind is "camera" or "microphone"; nothing else is ever opened.
func (s *FlipbookService) OpenPrivacySettings(kind string) error {
	goos := s.m.d.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	uri, err := PrivacyURI(goos, kind)
	if err != nil {
		return err
	}
	if s.m.d.OpenURI == nil {
		return core.Errorf(core.CodeNotImplemented, "Privacy settings can't be opened here")
	}
	return s.m.d.OpenURI(uri)
}

// StepShape returns the pipeline step options (bindings only).
func (s *FlipbookService) StepShape() StepOptions { return DefaultStepOptions() }

// Defaults returns the export defaults (bindings and the Export sheet).
func (s *FlipbookService) DefaultExport() ExportOptions { return DefaultExportOptions() }
