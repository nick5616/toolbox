package deps

import (
	"archive/tar"
	"compress/bzip2"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"

	"toolbox/core"
)

// Rubber Band (Phase 29) does Overprint's time-stretching and pitch shifting.
// It is GPL, so like the upscaler it is never linked in: a pinned,
// checksum-verified program run as a separate process.

// RubberBand is the dependency's ID.
const RubberBand = "rubberband"

// RubberBandVersion is the pinned release of the official command-line build.
const RubberBandVersion = "4.0.0"

// RubberBandMinVersion is the oldest system copy that counts: the R3 engine
// (-3) arrived in 3.0.
const RubberBandMinVersion = "3.0"

// RubberBandInstallModuleID is the hidden module that installs it.
const RubberBandInstallModuleID = "system-rubberband-install"

const (
	rubberBandBase     = "https://breakfastquay.com/files/releases/"
	rubberBandWinAsset = "rubberband-" + RubberBandVersion + "-gpl-executable-windows.zip"
	rubberBandMacAsset = "rubberband-" + RubberBandVersion + "-gpl-executable-macos.tar.bz2"
)

// The pins. Windows is the sha256 Scoop's Main bucket publishes for this
// release (bucket/rubberband.json, read 2026-12-22).
//
// RubberBandMacSHA256 is NOT PINNED YET: no published checksum of the macOS
// archive could be found, so there is no managed download on the Mac until
// someone fills this in (`shasum -a 256` of the file above). Until then a
// rubberband on the PATH is used (`brew install rubberband`).
const (
	rubberBandWinSHA256 = "f2d47fc64dbb42f6cc62edf7933ac4fa89d8f0ef8b9cf97b6afc263a7fe05644"
	RubberBandMacSHA256 = ""
)

// RubberBandManaged reports whether the app can install it on goos.
func RubberBandManaged(goos string) bool {
	return goos == "windows" || (goos == "darwin" && RubberBandMacSHA256 != "")
}

func rubberBandAsset(goos, goarch, _ string) (string, error) {
	switch {
	case goos == "windows" && (goarch == "amd64" || goarch == "arm64"):
		return rubberBandWinAsset, nil
	case goos == "darwin" && RubberBandMacSHA256 != "":
		return rubberBandMacAsset, nil
	}
	return "", errUnsupportedPlatform
}

// RubberBandArchive is the archive spec.
func RubberBandArchive() ArchiveSpec {
	return ArchiveSpec{
		DepID:      RubberBand,
		InstallDir: "rubberband",
		Version:    RubberBandVersion,
		Parts: []ArchivePart{{
			Name:  "main",
			Asset: rubberBandAsset,
			URL:   func(asset string) string { return rubberBandBase + asset },
			SHA256: func(asset string) string {
				if asset == rubberBandMacAsset {
					return RubberBandMacSHA256
				}
				return rubberBandWinSHA256
			},
			Size: 1_800_000,
			// The Mac release is a .tar.bz2, which the shared unpacker doesn't
			// read: it is downloaded and verified whole, then opened here.
			Raw: runtime.GOOS == "darwin",
		}},
		Layout: func(roots map[string]string, dir string) error {
			return rubberBandLayout(runtime.GOOS, roots["main"], dir)
		},
		MaxBytes:   maxDownload,
		ModuleID:   RubberBandInstallModuleID,
		ModuleName: "Rubber Band installer",
		Tagline:    "Install or update Rubber Band",
	}
}

// rubberBandLayout keeps everything the release ships beside the program
// (DLLs and the licence).
func rubberBandLayout(goos, root, dir string) error {
	bad := func(msg string, err error) error {
		return core.Errorf(core.CodeToolFailed, "%s", msg).WithCause(err)
	}
	name := "rubberband"
	if goos == "windows" {
		name += ".exe"
	}
	if goos == "darwin" {
		if err := untarBz2(filepath.Join(root, rubberBandMacAsset), dir); err != nil {
			return bad("Couldn't unpack Rubber Band", err)
		}
	} else {
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return err
			}
			return moveFile(p, filepath.Join(dir, rel), 0o755)
		})
		if err != nil {
			return bad("Couldn't set up Rubber Band", err)
		}
	}
	if !isFile(filepath.Join(dir, name)) {
		return bad("The download didn't contain "+name, errors.New(name+" missing"))
	}
	return nil
}

// untarBz2 unpacks a .tar.bz2 flat (the release is one folder of files).
func untarBz2(archive, dir string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tr := tar.NewReader(bzip2.NewReader(f))
	total := int64(0)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if h.Typeflag != tar.TypeReg {
			continue
		}
		base := filepath.Base(filepath.FromSlash(h.Name))
		if base == "." || base == ".." || base == string(filepath.Separator) {
			continue
		}
		out, err := os.OpenFile(filepath.Join(dir, base), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(h.Mode).Perm()|0o600)
		if err != nil {
			return err
		}
		n, err := io.Copy(out, io.LimitReader(tr, maxDownload-total+1))
		total += n
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
		if total > maxDownload {
			return errors.New("archive too large")
		}
	}
}

// RegisterRubberBandInstaller registers the hidden install module.
func RegisterRubberBandInstaller(reg *core.Registry, s *Service) error {
	return reg.Register(&archiveUpdater{svc: s, spec: RubberBandArchive()})
}
