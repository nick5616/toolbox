package picks

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/csv"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
	"toolbox/core/imaging"
	"toolbox/core/par"
	"toolbox/core/projectdocs"
)

// sheetThumbDim is the longest side of a picture on the picks sheet.
const sheetThumbDim = 600

// oneLine collapses whitespace (notes are single lines in the list).
func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// listText is picks.txt: the session note on top (when there is one), then
// one line per pick ("DSC09967.ARW — note"), best first when ranked.
func listText(d Doc) string {
	var b strings.Builder
	if n := strings.TrimSpace(d.Note); n != "" {
		b.WriteString(n)
		b.WriteString("\n\n")
	}
	for _, i := range d.PickedInOrder() {
		it := d.Items[i]
		b.WriteString(it.Camera)
		if note := oneLine(it.Note); note != "" {
			b.WriteString(" — ")
			b.WriteString(note)
		}
		b.WriteString("\n")
	}
	return b.String()
}

// listCSV is picks.csv: n,camera,file,setup,stars,note,labels (RFC 4180
// quoting; labels joined with "; ").
func listCSV(d Doc) string {
	var b bytes.Buffer
	w := csv.NewWriter(&b)
	_ = w.Write([]string{"n", "camera", "file", "setup", "stars", "note", "labels"})
	for n, i := range d.PickedInOrder() {
		it := d.Items[i]
		setup := ""
		if it.Setup >= 0 && it.Setup < len(d.Setups) {
			setup = d.Setups[it.Setup].Name
		}
		_ = w.Write([]string{strconv.Itoa(n + 1), it.Camera, filepath.Base(it.Path), setup, strconv.Itoa(it.Stars), it.Note, strings.Join(d.LabelNames(i), "; ")})
	}
	w.Flush()
	return b.String()
}

// safeFolderName makes a session name usable as a folder name.
func safeFolderName(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, oneLine(s))
	s = strings.Trim(s, ". ")
	if s == "" {
		return "Picks"
	}
	return string([]rune(s)[:min(len([]rune(s)), 80)])
}

// sheetJPEG returns a <= 600 px JPEG of the picture and its size.
func sheetJPEG(path string) ([]byte, int, int, error) {
	url, err := imaging.ThumbUncached(path, sheetThumbDim)
	if err != nil {
		return nil, 0, 0, err
	}
	i := strings.IndexByte(url, ',')
	if i < 0 {
		return nil, 0, 0, fmt.Errorf("unexpected preview for %s", path)
	}
	raw, err := base64.StdEncoding.DecodeString(url[i+1:])
	if err != nil {
		return nil, 0, 0, fmt.Errorf("decode preview: %w", err)
	}
	if strings.HasPrefix(url, "data:image/jpeg") {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
		if err != nil {
			return nil, 0, 0, fmt.Errorf("read preview: %w", err)
		}
		return raw, cfg.Width, cfg.Height, nil
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, 0, 0, fmt.Errorf("read preview: %w", err)
	}
	b := img.Bounds()
	flat := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(flat, flat.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(flat, flat.Bounds(), img, b.Min, draw.Over)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, flat, &jpeg.Options{Quality: 85}); err != nil {
		return nil, 0, 0, fmt.Errorf("encode preview: %w", err)
	}
	return buf.Bytes(), b.Dx(), b.Dy(), nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(dst)
		return err
	}
	return out.Close()
}

// export runs the export job.
func (m *Module) export(ctx context.Context, job *core.JobContext, o ExportOptions) error {
	doc, err := projectdocs.Get[Doc](ctx, m.docs, o.ProjectID)
	if err != nil {
		return err
	}
	doc.Normalize()
	picked := doc.PickedInOrder()
	// The report and the collections come from Rounds, not from the picked state.
	roundsOnly := (o.Report || o.Collections) && !o.List && !o.Sheet && !o.Copies
	if o.Collections && doc.Funnel == nil {
		return core.ValidationError("The folders come from Rounds. Go through Rounds first.", nil)
	}
	if len(picked) == 0 && !roundsOnly {
		return core.ValidationError("Nothing is picked yet. Pick some pictures, then export.", nil)
	}
	originals := make([]string, len(picked))
	for k, i := range picked {
		originals[k] = doc.Items[i].Path
	}
	name := o.Folder
	if strings.TrimSpace(name) == "" {
		name = doc.Name
	}
	dir := core.UniquePath(job.OutputDir, safeFolderName(name), "")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create the export folder: %w", err)
	}
	res := ExportResult{Folder: dir, Copies: []string{}, Collections: []CollectionResult{}, Picked: originals, Count: len(picked), Text: listText(doc)}
	steps := 0
	for _, on := range []bool{o.List, o.Sheet, o.Copies, o.Report, o.Collections} {
		if on {
			steps++
		}
	}
	stepDone := 0
	progress := func(msg string) {
		job.Progress(float64(stepDone)/float64(max(1, steps)), msg)
	}

	if o.List {
		progress("Writing the list")
		res.List = filepath.Join(dir, "picks.txt")
		res.CSV = filepath.Join(dir, "picks.csv")
		if err := os.WriteFile(res.List, []byte(res.Text), 0o644); err != nil {
			return fmt.Errorf("write picks.txt: %w", err)
		}
		if err := os.WriteFile(res.CSV, []byte(listCSV(doc)), 0o644); err != nil {
			return fmt.Errorf("write picks.csv: %w", err)
		}
		for _, p := range []string{res.List, res.CSV} {
			if _, err := job.OutputFrom(p, originals...); err != nil {
				return err
			}
		}
		stepDone++
	}
	if o.Sheet {
		progress("Making the picks sheet")
		sp := make([]sheetPick, len(picked))
		_ = par.ForEach(ctx, len(picked), par.CPUHalf(), func(ctx context.Context, k int) error {
			it := doc.Items[picked[k]]
			sp[k] = sheetPick{label: fmt.Sprintf("%d. %s", k+1, it.Camera), note: it.Note}
			if b, w, h, err := sheetJPEG(it.Path); err == nil {
				sp[k].jpeg, sp[k].w, sp[k].h = b, w, h
			} else {
				job.Logf("No picture on the sheet for %s: %v", it.Camera, err)
			}
			return ctx.Err()
		})
		if err := ctx.Err(); err != nil {
			return err
		}
		res.Sheet = filepath.Join(dir, "picks-sheet.pdf")
		pdf := buildSheet(doc.Name, time.Now().Format("2 January 2006"), sp)
		if err := os.WriteFile(res.Sheet, pdf, 0o644); err != nil {
			return fmt.Errorf("write the picks sheet: %w", err)
		}
		if _, err := job.OutputFrom(res.Sheet, originals...); err != nil {
			return err
		}
		stepDone++
	}
	if o.Copies {
		progress("Copying the pictures")
		cdir := filepath.Join(dir, "Pictures")
		if err := os.MkdirAll(cdir, 0o755); err != nil {
			return fmt.Errorf("create the pictures folder: %w", err)
		}
		for k, i := range picked {
			if err := ctx.Err(); err != nil {
				return err
			}
			it := doc.Items[i]
			dst := core.UniquePath(cdir, safeFolderName(cs.StemOf(it.Camera)), filepath.Ext(it.Path))
			if err := copyFile(it.Path, dst); err != nil {
				return core.Errorf(core.CodeInternal, "Couldn't copy %s", it.Camera).WithCause(err)
			}
			if _, err := job.OutputFrom(dst, it.Path); err != nil {
				return err
			}
			res.Copies = append(res.Copies, dst)
			job.Progress((float64(stepDone)+float64(k+1)/float64(len(picked)))/float64(steps), "Copying the pictures")
		}
		stepDone++
	}
	if o.Collections {
		progress("Sorting the photos into folders")
		if err := m.writeCollections(ctx, job, &doc, dir, stepDone, steps, &res); err != nil {
			return err
		}
		stepDone++
	}
	if o.Report {
		progress("Writing the report")
		rep := BuildReport(&doc)
		day := time.Now().Format("2006-01-02")
		md := core.UniquePath(dir, "Report "+day, ".md")
		if err := os.WriteFile(md, []byte(rep.Markdown(doc.Name)), 0o644); err != nil {
			return fmt.Errorf("write the report: %w", err)
		}
		csvPath := core.UniquePath(dir, "Report "+day, ".csv")
		if err := os.WriteFile(csvPath, rep.CSV(), 0o644); err != nil {
			return fmt.Errorf("write the report table: %w", err)
		}
		res.Report, res.ReportCSV = md, csvPath
		for _, p := range []string{md, csvPath} {
			if _, err := job.OutputFrom(p); err != nil { // made from the session, not from pictures
				return err
			}
		}
	}
	job.Progress(1, "Done")
	return setResult(job, res)
}

// setResult stores the result; the job result is capped, so a huge session
// drops its text first (the list file has it), then the picked paths.
func setResult(job *core.JobContext, r ExportResult) error {
	if err := job.SetResult(r); err == nil {
		return nil
	}
	r.Text = ""
	if err := job.SetResult(r); err == nil {
		return nil
	}
	r.Picked = []string{}
	return job.SetResult(r)
}
