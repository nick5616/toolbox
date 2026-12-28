package crate

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
)

// packItem is one thing to put in the archive.
type packItem struct {
	src  string // file path ("" for a folder entry)
	name string // slash path inside the archive
	info fs.FileInfo
}

func hiddenName(name, full string) bool {
	return strings.HasPrefix(name, ".") || isSystemHidden(full)
}

// collectPack lists what goes in: files and folders recursively, never
// hidden or system files, never links.
func collectPack(ctx context.Context, inputs []string, skip map[string]bool) ([]packItem, int64, error) {
	var items []packItem
	var total int64
	top := map[string]bool{}
	for _, in := range inputs {
		fi, err := os.Lstat(in)
		if err != nil {
			return nil, 0, core.ValidationError(filepath.Base(in)+" isn't there", nil).WithCause(err)
		}
		if fi.Mode()&fs.ModeSymlink != 0 || (!fi.IsDir() && !fi.Mode().IsRegular()) {
			continue
		}
		name := filepath.Base(in)
		for n := 2; top[strings.ToLower(name)]; n++ {
			name = withNumber(filepath.Base(in), n)
		}
		top[strings.ToLower(name)] = true
		if !fi.IsDir() {
			items = append(items, packItem{src: in, name: name, info: fi})
			total += fi.Size()
			continue
		}
		root := in
		err = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if cerr := ctx.Err(); cerr != nil {
				return cerr
			}
			if err != nil {
				return err
			}
			if p == root {
				items = append(items, packItem{name: name + "/", info: fi})
				return nil
			}
			if hiddenName(d.Name(), p) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if skip[strings.ToLower(p)] {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return err
			}
			if info.Mode()&fs.ModeSymlink != 0 {
				return nil
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return err
			}
			an := name + "/" + filepath.ToSlash(rel)
			switch {
			case info.IsDir():
				items = append(items, packItem{name: an + "/", info: info})
			case info.Mode().IsRegular():
				items = append(items, packItem{src: p, name: an, info: info})
				total += info.Size()
			}
			return nil
		})
		if err != nil {
			if ctx.Err() != nil {
				return nil, 0, ctx.Err()
			}
			return nil, 0, fmt.Errorf("reading %s: %w", filepath.Base(in), err)
		}
	}
	return items, total, nil
}

// uniqueFile is dir/stem+ext, or "stem (2)ext" … when taken.
func uniqueFile(dir, stem, ext string) string {
	p := filepath.Join(dir, stem+ext)
	for n := 2; exists(p) && n < 100000; n++ {
		p = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", stem, n, ext))
	}
	return p
}

func (m *Module) pack(ctx context.Context, job *core.JobContext, o Options) error {
	format := o.PackFormat
	if format == "" {
		format = PackZip
	}
	ext := ".zip"
	if format == PackTarGz {
		ext = ".tar.gz"
	}
	if len(job.Inputs) == 0 {
		return core.ValidationError("Add at least one file", map[string]string{"inputs": "Add at least one file"})
	}
	stem := o.PackName
	if stem == "" {
		first := filepath.Base(job.Inputs[0])
		stem = strings.TrimSuffix(first, filepath.Ext(first))
		if stem == "" {
			stem = first
		}
	}
	stem = sanitizeSegment(stem, true)
	if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
		return writeErr(err)
	}
	final := uniqueFile(job.OutputDir, stem, ext)
	part := final + ".part"

	job.Progress(core.IndeterminateProgress, "Reading the files")
	items, total, err := collectPack(ctx, job.Inputs, map[string]bool{strings.ToLower(final): true, strings.ToLower(part): true})
	if err != nil {
		return err
	}
	if len(items) == 0 {
		return core.ValidationError("There is nothing to pack", map[string]string{"inputs": "Hidden files and links aren't packed"})
	}

	f, err := os.OpenFile(part, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return writeErr(err)
	}
	ok := false
	defer func() {
		if !ok {
			_ = f.Close()
			_ = os.Remove(part)
		}
	}()
	bw := bufio.NewWriterSize(f, 256<<10)

	var done int64
	var count int
	copyFile := func(dst io.Writer, p string) error {
		src, err := os.Open(p)
		if err != nil {
			return fmt.Errorf("reading %s: %w", filepath.Base(p), err)
		}
		defer src.Close()
		buf := make([]byte, copyBuf)
		sinceReport := int64(0)
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			n, rerr := src.Read(buf)
			if n > 0 {
				if _, werr := dst.Write(buf[:n]); werr != nil {
					return writeErr(werr)
				}
				done += int64(n)
				sinceReport += int64(n)
				if sinceReport >= progressEvery {
					sinceReport = 0
					if total > 0 {
						job.Progress(float64(done)/float64(total), fmt.Sprintf("Packing %s of %s files", commas(count), commas(len(items))))
					}
				}
			}
			if rerr != nil {
				if errors.Is(rerr, io.EOF) {
					return nil
				}
				return fmt.Errorf("reading %s: %w", filepath.Base(p), rerr)
			}
		}
	}

	switch format {
	case PackTarGz:
		gz := gzip.NewWriter(bw)
		tw := tar.NewWriter(gz)
		for _, it := range items {
			count++
			h, err := tar.FileInfoHeader(it.info, "")
			if err != nil {
				return fmt.Errorf("packing %s: %w", it.name, err)
			}
			h.Name = it.name
			h.Uid, h.Gid, h.Uname, h.Gname = 0, 0, "", ""
			if err := tw.WriteHeader(h); err != nil {
				return writeErr(err)
			}
			if it.src != "" {
				if err := copyFile(tw, it.src); err != nil {
					return err
				}
			}
		}
		if err := tw.Close(); err != nil {
			return writeErr(err)
		}
		if err := gz.Close(); err != nil {
			return writeErr(err)
		}
	default:
		zw := zip.NewWriter(bw)
		for _, it := range items {
			count++
			h, err := zip.FileInfoHeader(it.info)
			if err != nil {
				return fmt.Errorf("packing %s: %w", it.name, err)
			}
			h.Name = it.name
			if it.src != "" {
				h.Method = zip.Deflate
			}
			w, err := zw.CreateHeader(h)
			if err != nil {
				return writeErr(err)
			}
			if it.src != "" {
				if err := copyFile(w, it.src); err != nil {
					return err
				}
			}
		}
		if err := zw.Close(); err != nil {
			return writeErr(err)
		}
	}
	if err := bw.Flush(); err != nil {
		return writeErr(err)
	}
	if err := f.Close(); err != nil {
		return writeErr(err)
	}
	if exists(final) { // someone else took the name meanwhile
		final = uniqueFile(job.OutputDir, stem, ext)
	}
	if err := os.Rename(part, final); err != nil {
		return writeErr(err)
	}
	ok = true
	if _, err := job.OutputFrom(final, job.Inputs...); err != nil {
		return fmt.Errorf("registering %s: %w", filepath.Base(final), err)
	}
	job.Progress(1, "Packed "+filepath.Base(final))
	return nil
}
