package flipbook

import (
	"context"
	"fmt"
	"runtime"

	"toolbox/core"
	"toolbox/core/projectdocs"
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
	info, err := s.m.docs.Create(context.Background(), name, doc)
	if err != nil {
		return "", err
	}
	return info.ID, nil
}

// Load returns a flipbook's document. (Wave 1 adds Compact.)
func (s *FlipbookService) Load(id string) (FlipDoc, error) {
	d, err := projectdocs.Get[FlipDoc](context.Background(), s.m.docs, id)
	if err != nil {
		return FlipDoc{}, err
	}
	d.Normalize()
	return d, nil
}

// Inks returns .ink files as base64, keyed "<frame>/<layer>" (at most 256 keys per call).
func (s *FlipbookService) Inks(id string, keys []string) (map[string]string, error) {
	return nil, core.NotImplemented("Reading drawings")
}

// SaveInks writes .ink files ("" deletes), at most 8 MiB per call.
func (s *FlipbookService) SaveInks(id string, inks map[string]string) error {
	return core.NotImplemented("Saving drawings")
}

// SaveDoc validates and saves the document and name. It never deletes files.
func (s *FlipbookService) SaveDoc(id, name string, doc FlipDoc) error {
	doc.Normalize()
	if err := doc.Validate(); err != nil {
		return err
	}
	_, err := s.m.docs.Save(context.Background(), id, name, doc)
	return err
}

// Close compacts the project's files (deletes what the document no longer references).
func (s *FlipbookService) Close(id string) error { return core.NotImplemented("Closing a flipbook") }

// SaveThumbs writes thumb.jpg and reel.jpg from data URLs.
func (s *FlipbookService) SaveThumbs(id, thumbJPEG, reelJPEG string) error {
	return core.NotImplemented("Saving thumbnails")
}

// PhotoURL returns a media URL for a photo.
func (s *FlipbookService) PhotoURL(id, photoID string) (string, error) {
	return "", core.NotImplemented("Photos")
}

// SavePhoto stores a camera capture (already W x H, at most 8 MiB) and returns its photo ID.
func (s *FlipbookService) SavePhoto(id, jpegDataURL string) (string, error) {
	return "", core.NotImplemented("Saving photos")
}

// ImportPhotos starts the "From photos" job.
func (s *FlipbookService) ImportPhotos(id string, paths []string, o ImportPhotoOptions) (core.Job, error) {
	return core.Job{}, core.NotImplemented("Importing photos")
}

// ImportVideo starts the "From a video" job.
func (s *FlipbookService) ImportVideo(id string, path string, o ImportVideoOptions) (core.Job, error) {
	return core.Job{}, core.NotImplemented("Importing video")
}

// ImportResult reads a finished import job's result.
func (s *FlipbookService) ImportResult(jobID string) (ImportResult, error) {
	return ImportResult{}, core.NotImplemented("Import results")
}

// SaveSound stores a WAV (at most 16 MiB, 60 s) in the bin and returns its entry.
func (s *FlipbookService) SaveSound(id, name, kind, kitID, source, wavBase64 string) (FlipSound, error) {
	return FlipSound{}, core.NotImplemented("Saving sounds")
}

// SoundURL returns a media URL for a sound.
func (s *FlipbookService) SoundURL(id, soundID string) (string, error) {
	return "", core.NotImplemented("Sounds")
}

// SetMusic copies an audio file in as the music (at most 200 MB, 10 min).
func (s *FlipbookService) SetMusic(id, path string) (FlipMusic, error) {
	return FlipMusic{}, core.NotImplemented("Music")
}

// MusicURL returns a media URL for the music.
func (s *FlipbookService) MusicURL(id string) (string, error) {
	return "", core.NotImplemented("Music")
}

// Rename renames a flipbook.
func (s *FlipbookService) Rename(id, name string) error {
	return core.NotImplemented("Renaming a flipbook")
}

// Duplicate copies a flipbook (every file included) and returns the copy's ID.
func (s *FlipbookService) Duplicate(id string) (string, error) {
	return "", core.NotImplemented("Duplicating a flipbook")
}

// Delete deletes a flipbook and its folder.
func (s *FlipbookService) Delete(id string) error {
	return core.NotImplemented("Deleting a flipbook")
}

// Export starts an export job (SPEC §6).
func (s *FlipbookService) Export(id string, o ExportOptions) (core.Job, error) {
	return core.Job{}, core.NotImplemented("Export")
}

// ImportPackage starts a .flipbook import; the result's Project is the new project's ID.
func (s *FlipbookService) ImportPackage(path string) (core.Job, error) {
	return core.Job{}, core.NotImplemented("Importing a flipbook file")
}

// Stamps lists the user's stamps.
func (s *FlipbookService) Stamps() ([]UserStamp, error) {
	return nil, core.NotImplemented("Stamps")
}

// SaveStamp stores a user stamp (an empty ID makes a new one).
func (s *FlipbookService) SaveStamp(st UserStamp) (UserStamp, error) {
	return UserStamp{}, core.NotImplemented("Stamps")
}

// DeleteStamp removes a user stamp.
func (s *FlipbookService) DeleteStamp(id string) error {
	return core.NotImplemented("Stamps")
}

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
