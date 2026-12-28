package downloader

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/motw"
)

type writeError struct{ err error }

func (w writeError) Error() string { return w.err.Error() }
func (w writeError) Unwrap() error { return w.err }

type fileDownload struct {
	client   *http.Client
	rawURL   string
	job      *core.JobContext
	f        *os.File
	h        hash.Hash
	body     io.ReadCloser
	r        io.Reader
	have     int64
	total    int64 // -1 unknown
	validate string
	ranges   bool
	head     []byte
	final    *url.URL
	header   http.Header
	lastTick time.Time
}

func (m *Module) runFile(ctx context.Context, job *core.JobContext, opts Options) error {
	want, ok := ParseChecksum(opts.Checksum)
	if !ok {
		return core.ValidationError("Check the highlighted fields", map[string]string{"checksum": "Use the 64 hex digits of a SHA-256"})
	}
	link := strings.TrimSpace(job.Inputs[0])
	if msg := validateFileURL(link); msg != "" {
		return core.ValidationError(msg, map[string]string{"inputs.0": msg})
	}
	if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
		return fmt.Errorf("create downloads folder: %w", err)
	}

	d := &fileDownload{client: newFileClient(), rawURL: link, job: job, h: sha256.New(), total: -1}
	job.Progress(core.IndeterminateProgress, "Connecting…")

	part := ""
	cleanup := func() {
		if d.body != nil {
			_ = d.body.Close()
			d.body = nil
		}
		if d.f != nil {
			_ = d.f.Close()
			d.f = nil
		}
		if part != "" {
			_ = os.Remove(part)
			part = ""
		}
	}
	defer cleanup()

	if err := d.start(ctx); err != nil {
		return d.fail(ctx, err)
	}
	name := fileNameFor(d.header, d.final)
	job.SetTitle(name)
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	final := core.UniquePath(job.OutputDir, stem, ext)
	part = final + ".part"
	f, err := os.OpenFile(part, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		part = ""
		return fmt.Errorf("create the download file: %w", err)
	}
	d.f = f

	if err := d.copyAll(ctx); err != nil {
		return d.fail(ctx, err)
	}
	err = d.f.Close()
	d.f = nil
	if err != nil {
		return fmt.Errorf("write %s: %w", filepath.Base(part), err)
	}

	sum := hex.EncodeToString(d.h.Sum(nil))
	if want != "" && want != sum {
		return core.Errorf(core.CodeToolFailed, "The file doesn't match the checksum").
			WithHint("The site says " + want + " but the download is " + sum + ". Try again, and don't use this file if it keeps happening.")
	}

	final = core.UniquePath(job.OutputDir, stem, ext)
	if err := os.Rename(part, final); err != nil {
		return fmt.Errorf("finish %s: %w", filepath.Base(final), err)
	}
	part = ""

	finalURL := d.final.String()
	if err := motw.Write(final, motw.ForURL(finalURL, "")); err != nil {
		job.Logf("Couldn't mark the file as downloaded from the internet: %v", err)
	}
	if _, err := job.Output(final); err != nil {
		return fmt.Errorf("register %s: %w", filepath.Base(final), err)
	}
	kind := SniffKind(d.head, filepath.Base(final))
	res := FileResult{
		URL: finalURL, File: final, Bytes: d.have, SHA256: sum, Kind: kind,
		Program: kind == "program", ExtMismatch: extMismatch(filepath.Base(final), kind),
	}
	if err := job.SetResult(res); err != nil {
		job.Logf("Couldn't record the result: %v", err)
	}
	job.Logf("Saved %s (%s, sha256 %s)", final, humanBytes(d.have), sum)
	job.Progress(1, "Done")
	return nil
}

// fail maps a transport error to the job's error.
func (d *fileDownload) fail(ctx context.Context, err error) error {
	if ctxErr := ctx.Err(); ctxErr != nil {
		return fmt.Errorf("download cancelled: %w", ctxErr)
	}
	var ae *core.AppError
	if errors.As(err, &ae) {
		return ae
	}
	if errors.Is(err, errBlockedAddress) || strings.Contains(err.Error(), errBlockedAddress.Error()) {
		return core.Errorf(core.CodeValidation, "That link points to a private or local address").
			WithHint("Toolbox only downloads from public servers.").WithCause(err)
	}
	msg := err.Error()
	var ue *url.Error
	if errors.As(err, &ue) {
		msg = ue.Err.Error()
	}
	return core.Errorf(core.CodeToolFailed, "The download failed: %s", msg).
		WithHint("Check the link and your connection, then try again.").WithCause(err)
}

func (d *fileDownload) get(ctx context.Context, resume bool) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.rawURL, nil)
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept-Encoding", "identity")
	if resume {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", d.have))
		req.Header.Set("If-Range", d.validate)
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request: %w", err)
	}
	return resp, nil
}

func statusError(resp *http.Response) error {
	e := core.Errorf(core.CodeToolFailed, "The server answered %d %s", resp.StatusCode, http.StatusText(resp.StatusCode))
	switch resp.StatusCode {
	case 404, 410:
		return e.WithHint("Check that the link is correct and the file is still there.")
	case 401, 403:
		return e.WithHint("This file needs a sign-in or isn't open to Toolbox.")
	}
	return e
}

// start makes the first request and checks it is a file, not a page.
func (d *fileDownload) start(ctx context.Context) error {
	resp, err := d.get(ctx, false)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		defer resp.Body.Close()
		return statusError(resp)
	}
	if ct := strings.ToLower(resp.Header.Get("Content-Type")); strings.HasPrefix(strings.TrimSpace(ct), "text/html") {
		_ = resp.Body.Close()
		return core.Errorf(core.CodeValidation, "%s", htmlProblem).WithHint(htmlHint)
	}
	d.header, d.final = resp.Header, resp.Request.URL
	d.total = resp.ContentLength
	d.ranges = strings.Contains(strings.ToLower(resp.Header.Get("Accept-Ranges")), "bytes")
	if et := resp.Header.Get("ETag"); et != "" && !strings.HasPrefix(et, "W/") {
		d.validate = et
	} else if lm := resp.Header.Get("Last-Modified"); lm != "" {
		d.validate = lm
	}
	d.body = resp.Body
	br := bufio.NewReaderSize(resp.Body, 64*1024)
	peek, _ := br.Peek(512)
	d.head = append([]byte(nil), peek...)
	if looksLikeHTML(d.head) {
		return core.Errorf(core.CodeValidation, "%s", htmlProblem).WithHint(htmlHint)
	}
	d.r = br
	return nil
}

// reopen continues after a drop: a range request when the server allows it,
// otherwise (or when it answers 200) from the start.
func (d *fileDownload) reopen(ctx context.Context) error {
	if d.body != nil {
		_ = d.body.Close()
		d.body = nil
	}
	resume := d.ranges && d.validate != "" && d.have > 0
	resp, err := d.get(ctx, resume)
	if err != nil {
		return err
	}
	switch {
	case resp.StatusCode == http.StatusPartialContent && resume:
		var start int64 = -1
		if cr, ok := strings.CutPrefix(resp.Header.Get("Content-Range"), "bytes "); ok {
			s, _, _ := strings.Cut(cr, "-")
			if n, err := strconv.ParseInt(strings.TrimSpace(s), 10, 64); err == nil {
				start = n
			}
		}
		if start != d.have {
			_ = resp.Body.Close()
			return fmt.Errorf("the server resumed at the wrong place")
		}
	case resp.StatusCode == http.StatusOK:
		if d.have > 0 {
			d.job.Logf("The server restarted the file; starting over")
		}
		if err := d.f.Truncate(0); err != nil {
			_ = resp.Body.Close()
			return writeError{err}
		}
		if _, err := d.f.Seek(0, io.SeekStart); err != nil {
			_ = resp.Body.Close()
			return writeError{err}
		}
		d.h.Reset()
		d.have = 0
		d.total = resp.ContentLength
	default:
		defer resp.Body.Close()
		return statusError(resp)
	}
	d.body, d.r = resp.Body, resp.Body
	return nil
}

func (d *fileDownload) copyAll(ctx context.Context) error {
	attempts := 0
	for {
		err := d.pump(ctx)
		if err == nil && (d.total < 0 || d.have == d.total) {
			return nil
		}
		if err == nil {
			err = io.ErrUnexpectedEOF
		}
		var we writeError
		if errors.As(err, &we) {
			return fmt.Errorf("write the download: %w", we.err)
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		for {
			attempts++
			if attempts > maxResumes {
				return err
			}
			d.job.Logf("Connection dropped (%v); retrying %d of %d", err, attempts, maxResumes)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(retryDelay * time.Duration(attempts)):
			}
			rerr := d.reopen(ctx)
			if rerr == nil {
				break
			}
			var rae *core.AppError
			if errors.As(rerr, &rae) || errors.Is(rerr, errBlockedAddress) || ctx.Err() != nil {
				return rerr
			}
			var we2 writeError
			if errors.As(rerr, &we2) {
				return fmt.Errorf("write the download: %w", we2.err)
			}
			err = rerr
		}
	}
}

// pump copies the current body to the file until it ends or breaks.
func (d *fileDownload) pump(ctx context.Context) error {
	body := d.body
	stall := time.AfterFunc(stallTimeout, func() { _ = body.Close() })
	defer func() {
		stall.Stop()
		_ = body.Close()
		d.body = nil
	}()
	buf := make([]byte, 64*1024)
	for {
		n, rerr := d.r.Read(buf)
		if n > 0 {
			stall.Reset(stallTimeout)
			if _, err := d.f.Write(buf[:n]); err != nil {
				return writeError{err}
			}
			d.h.Write(buf[:n])
			d.have += int64(n)
			d.tick()
		}
		if rerr == io.EOF {
			return nil
		}
		if rerr != nil {
			return rerr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
	}
}

func (d *fileDownload) tick() {
	if time.Since(d.lastTick) < 100*time.Millisecond {
		return
	}
	d.lastTick = time.Now()
	if d.total > 0 {
		d.job.Progress(float64(d.have)/float64(d.total), humanBytes(d.have)+" of "+humanBytes(d.total))
		return
	}
	d.job.Progress(core.IndeterminateProgress, humanBytes(d.have))
}
