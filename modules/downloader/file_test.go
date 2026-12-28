package downloader

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/motw"
)

// fileEnv starts a TLS server and lets the downloader trust it on loopback.
func fileEnv(t *testing.T, h http.Handler) *httptest.Server {
	t.Helper()
	srv := httptest.NewTLSServer(h)
	t.Cleanup(srv.Close)
	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	allowLoopbackForTest = true
	testRootCAs = func(c *tls.Config) { c.RootCAs = pool }
	oldDelay := retryDelay
	retryDelay = time.Millisecond
	t.Cleanup(func() { allowLoopbackForTest, testRootCAs, retryDelay = false, nil, oldDelay })
	return srv
}

type fileRun struct {
	rec    *recorder
	job    *core.JobContext
	result []byte
}

func runFileJob(t *testing.T, ctx context.Context, link string, opts Options) (*fileRun, error) {
	t.Helper()
	opts.Mode = ModeFile
	rec := &recorder{}
	raw, _ := json.Marshal(opts)
	fr := &fileRun{rec: rec}
	job := core.NewJobContext(core.JobContext{
		ID: "f1", ModuleID: ModuleID, Inputs: []string{link}, Options: raw,
		OutputDir: filepath.Join(t.TempDir(), "Downloads"), TempDir: t.TempDir(),
	}, core.JobHooks{
		Progress: func(p float64, m string) {
			rec.mu.Lock()
			rec.progress, rec.msgs = append(rec.progress, p), append(rec.msgs, m)
			rec.mu.Unlock()
		},
		Log:    func(s core.LogStream, l string) { rec.mu.Lock(); rec.logs = append(rec.logs, l); rec.mu.Unlock() },
		Title:  func(s string) { rec.mu.Lock(); rec.titles = append(rec.titles, s); rec.mu.Unlock() },
		Result: func(r json.RawMessage) { fr.result = r },
		Output: func(p string) (core.Output, error) {
			if _, err := os.Stat(p); err != nil {
				return core.Output{}, err
			}
			rec.mu.Lock()
			rec.outputs = append(rec.outputs, p)
			rec.mu.Unlock()
			return core.Output{Path: p}, nil
		},
		Tool: func(id string) (string, error) { return "", core.ErrDependencyMissing(id, "") },
	})
	fr.job = job
	m := &Module{}
	return fr, m.Run(ctx, job)
}

func (fr *fileRun) res(t *testing.T) FileResult {
	t.Helper()
	var r FileResult
	if err := json.Unmarshal(fr.result, &r); err != nil {
		t.Fatalf("result: %v (%s)", err, fr.result)
	}
	return r
}

func sha(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }

func payload(n int) []byte {
	b := make([]byte, n)
	copy(b, "PK\x03\x04")
	for i := 4; i < n; i++ {
		b[i] = byte(i * 7)
	}
	return b
}

func TestFileHappyPath(t *testing.T) {
	data := payload(300_000)
	var ua atomic.Value
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ua.Store(r.Header.Get("User-Agent"))
		if len(r.Cookies()) > 0 {
			t.Error("cookies sent")
		}
		w.Header().Set("Content-Type", "application/zip")
		_, _ = w.Write(data)
	}))
	fr, err := runFileJob(t, context.Background(), srv.URL+"/files/my%20pack.zip", Options{})
	if err != nil {
		t.Fatal(err)
	}
	if ua.Load() != "Toolbox" {
		t.Errorf("user agent %v", ua.Load())
	}
	r := fr.res(t)
	if filepath.Base(r.File) != "my pack.zip" || r.Bytes != int64(len(data)) || r.SHA256 != sha(data) || r.Kind != "archive" || r.Program || r.ExtMismatch {
		t.Fatalf("result %+v", r)
	}
	got, _ := os.ReadFile(r.File)
	if !bytes.Equal(got, data) {
		t.Fatal("content differs")
	}
	if _, err := os.Stat(r.File + ".part"); !os.IsNotExist(err) {
		t.Error(".part left behind")
	}
	if len(fr.rec.outputs) != 1 {
		t.Errorf("outputs %v", fr.rec.outputs)
	}
	if runtime.GOOS == "windows" {
		if _, ok := motw.Read(r.File); !ok {
			t.Error("no mark of the web")
		}
	}
	// second run in the same folder gets a unique name
	if filepath.Base(r.File) != "my pack.zip" {
		t.Error("name")
	}
}

func TestFileNames(t *testing.T) {
	cases := []struct{ cd, path, want string }{
		{`attachment; filename="a b.zip"`, "/x/y.bin", "a b.zip"},
		{`attachment; filename="plain.zip"; filename*=UTF-8''caf%C3%A9%20menu.zip`, "/x", "café menu.zip"},
		{`attachment; filename*=UTF-8''%E2%82%AC.txt`, "/x", "€.txt"},
		{``, "/dir/Report%20Final.pdf", "Report Final.pdf"},
		{``, "/", "download"},
		{`attachment; filename="..\..\evil.exe"`, "/x", "evil.exe"},
		{`attachment; filename="CON.txt"`, "/x", "_CON.txt"},
		{`attachment; filename="a<b>c?.zip"`, "/x", "a_b_c_.zip"},
		{`attachment; filename="name. . "`, "/x", "name"},
	}
	for _, c := range cases {
		h := http.Header{}
		if c.cd != "" {
			h.Set("Content-Disposition", c.cd)
		}
		u := mustURL(t, "https://example.com"+c.path)
		if got := fileNameFor(h, u); got != c.want {
			t.Errorf("cd=%q path=%q: got %q want %q", c.cd, c.path, got, c.want)
		}
	}
	long := SanitizeName(strings.Repeat("é", 200) + ".zip")
	if len(long) > maxNameBytes || !strings.HasSuffix(long, ".zip") {
		t.Errorf("long name %d %q", len(long), long)
	}
	if SanitizeName("..") != "download" || SanitizeName("lpt1") != "_lpt1" {
		t.Error("special names")
	}
}

func TestFileContentDispositionOnServer(t *testing.T) {
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Disposition", `attachment; filename*=UTF-8''na%C3%AFve.bin`)
		_, _ = w.Write([]byte("hello world"))
	}))
	fr, err := runFileJob(t, context.Background(), srv.URL+"/get?id=1", Options{})
	if err != nil {
		t.Fatal(err)
	}
	if got := filepath.Base(fr.res(t).File); got != "naïve.bin" {
		t.Errorf("name %q", got)
	}
}

func TestFileHTMLRefused(t *testing.T) {
	for name, h := range map[string]http.HandlerFunc{
		"header": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte("<html></html>"))
		},
		"sniffed": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write([]byte("  \n<!DOCTYPE html><html><body>Click to download</body></html>"))
		},
	} {
		t.Run(name, func(t *testing.T) {
			srv := fileEnv(t, h)
			fr, err := runFileJob(t, context.Background(), srv.URL+"/f.zip", Options{})
			ae := core.AsAppError(err)
			if ae == nil || ae.Message != "That link opens a web page, not a file" || !strings.Contains(ae.Hint, "direct link") {
				t.Fatalf("err %v", err)
			}
			if len(fr.rec.outputs) != 0 {
				t.Error("registered an output")
			}
			entries, _ := os.ReadDir(fr.job.OutputDir)
			if len(entries) != 0 {
				t.Errorf("left %v", entries)
			}
		})
	}
}

func TestFileValidateHTTPSOnly(t *testing.T) {
	m := &Module{}
	raw := json.RawMessage(`{"mode":"file","audioFormat":"mp3","audioQuality":"320","maxResolution":"1080"}`)
	for _, in := range []string{"http://example.com/a.zip", "ftp://example.com/a.zip", "file:///c:/a.zip", "example.com/a.zip"} {
		err := m.Validate([]string{in}, raw)
		ae := core.AsAppError(err)
		if ae == nil || ae.Fields["inputs.0"] != "Only secure https links" {
			t.Errorf("%s: %v", in, err)
		}
	}
	if err := m.Validate([]string{"https://example.com/a.zip"}, raw); err != nil {
		t.Errorf("https refused: %v", err)
	}
	bad := json.RawMessage(`{"mode":"file","checksum":"abc"}`)
	if ae := core.AsAppError(m.Validate([]string{"https://example.com/a.zip"}, bad)); ae == nil || ae.Fields["checksum"] == "" {
		t.Errorf("bad checksum accepted: %v", ae)
	}
}

func TestFileRunRefusesHTTP(t *testing.T) {
	_, err := runFileJob(t, context.Background(), "http://example.com/a.zip", Options{})
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeValidation {
		t.Fatalf("err %v", err)
	}
}

func TestFilePrivateAddressRefused(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("server was reached")
	}))
	defer srv.Close()
	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	testRootCAs = func(c *tls.Config) { c.RootCAs = pool }
	defer func() { testRootCAs = nil }()
	_, err := runFileJob(t, context.Background(), srv.URL+"/a.zip", Options{}) // 127.0.0.1, hook off
	ae := core.AsAppError(err)
	if ae == nil || !strings.Contains(ae.Message, "private or local") {
		t.Fatalf("err %v", err)
	}
}

func TestBlockedIP(t *testing.T) {
	for ip, want := range map[string]bool{
		"127.0.0.1": true, "10.1.2.3": true, "172.16.0.1": true, "192.168.1.1": true, "169.254.1.1": true,
		"100.64.0.1": true, "100.127.255.255": true, "224.0.0.1": true, "0.0.0.0": true, "::1": true, "fe80::1": true,
		"fc00::1": true, "::ffff:10.0.0.1": true, "ff02::1": true, "::": true,
		"8.8.8.8": false, "100.63.255.255": false, "100.128.0.1": false, "2606:4700::1111": false,
	} {
		if got := blockedIP(netip.MustParseAddr(ip)); got != want {
			t.Errorf("%s: blocked=%v want %v", ip, got, want)
		}
	}
}

func TestFileRedirects(t *testing.T) {
	var n atomic.Int32
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/final/real.bin":
			_, _ = w.Write([]byte("data"))
		case "/toHTTP":
			http.Redirect(w, r, "http://example.com/x", http.StatusFound)
		case "/loop":
			n.Add(1)
			http.Redirect(w, r, "/loop", http.StatusFound)
		default:
			http.Redirect(w, r, "/final/real.bin", http.StatusFound)
		}
	}))
	fr, err := runFileJob(t, context.Background(), srv.URL+"/start", Options{})
	if err != nil {
		t.Fatal(err)
	}
	r := fr.res(t)
	if filepath.Base(r.File) != "real.bin" || !strings.HasSuffix(r.URL, "/final/real.bin") {
		t.Errorf("result %+v", r)
	}
	if _, err := runFileJob(t, context.Background(), srv.URL+"/toHTTP", Options{}); err == nil {
		t.Error("redirect to http followed")
	}
	if _, err := runFileJob(t, context.Background(), srv.URL+"/loop", Options{}); err == nil || n.Load() > 12 {
		t.Errorf("loop: %v after %d", err, n.Load())
	}
}

// cutServer serves data with ranges and drops the connection after cut bytes
// the first `drops` times.
func cutServer(t *testing.T, data []byte, drops int, honourRange bool) (*httptest.Server, *atomic.Int32) {
	var served atomic.Int32
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(served.Add(1))
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("ETag", `"v1"`)
		start := 0
		if rg := r.Header.Get("Range"); rg != "" && honourRange {
			if r.Header.Get("If-Range") != `"v1"` {
				t.Errorf("If-Range %q", r.Header.Get("If-Range"))
			}
			n, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(rg, "bytes="), "-"))
			start = n
			w.Header().Set("Content-Range", "bytes "+strconv.Itoa(n)+"-"+strconv.Itoa(len(data)-1)+"/"+strconv.Itoa(len(data)))
			w.Header().Set("Content-Length", strconv.Itoa(len(data)-n))
			w.WriteHeader(http.StatusPartialContent)
		} else {
			w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		}
		body := data[start:]
		if i <= drops {
			body = body[:len(body)/3]
			_, _ = w.Write(body)
			w.(http.Flusher).Flush()
			panic(http.ErrAbortHandler)
		}
		_, _ = w.Write(body)
	}))
	return srv, &served
}

func TestFileResumeAfterCut(t *testing.T) {
	data := payload(900_000)
	srv, served := cutServer(t, data, 2, true)
	fr, err := runFileJob(t, context.Background(), srv.URL+"/big.zip", Options{})
	if err != nil {
		t.Fatal(err)
	}
	r := fr.res(t)
	if r.SHA256 != sha(data) || r.Bytes != int64(len(data)) {
		t.Fatalf("result %+v", r)
	}
	if served.Load() != 3 {
		t.Errorf("requests %d", served.Load())
	}
}

func TestFileServerAnswers200ToRange(t *testing.T) {
	data := payload(600_000)
	srv, served := cutServer(t, data, 1, false)
	fr, err := runFileJob(t, context.Background(), srv.URL+"/big.zip", Options{})
	if err != nil {
		t.Fatal(err)
	}
	if r := fr.res(t); r.SHA256 != sha(data) || r.Bytes != int64(len(data)) {
		t.Fatalf("result %+v", r)
	}
	if served.Load() != 2 {
		t.Errorf("requests %d", served.Load())
	}
}

func TestFileGivesUpAfterFiveResumes(t *testing.T) {
	data := payload(600_000)
	srv, served := cutServer(t, data, 100, true)
	fr, err := runFileJob(t, context.Background(), srv.URL+"/big.zip", Options{})
	if err == nil {
		t.Fatal("expected failure")
	}
	if served.Load() != 1+maxResumes {
		t.Errorf("requests %d", served.Load())
	}
	entries, _ := os.ReadDir(fr.job.OutputDir)
	if len(entries) != 0 {
		t.Errorf("left %v", entries)
	}
}

func TestFileChecksum(t *testing.T) {
	data := payload(5000)
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(data) }))
	good := sha(data)
	for _, c := range []string{good, "sha256:" + strings.ToUpper(good), "  SHA256:" + good + " "} {
		if _, err := runFileJob(t, context.Background(), srv.URL+"/a.zip", Options{Checksum: c}); err != nil {
			t.Errorf("%q: %v", c, err)
		}
	}
	fr, err := runFileJob(t, context.Background(), srv.URL+"/a.zip", Options{Checksum: strings.Repeat("0", 64)})
	ae := core.AsAppError(err)
	if ae == nil || ae.Message != "The file doesn't match the checksum" {
		t.Fatalf("err %v", err)
	}
	if entries, _ := os.ReadDir(fr.job.OutputDir); len(entries) != 0 {
		t.Errorf("left %v", entries)
	}
	if len(fr.rec.outputs) != 0 {
		t.Error("registered")
	}
}

func TestParseChecksum(t *testing.T) {
	h := strings.Repeat("aB", 32)
	cases := []struct {
		in, want string
		ok       bool
	}{
		{"", "", true}, {"  ", "", true}, {h, strings.ToLower(h), true}, {"sha256:" + h, strings.ToLower(h), true},
		{"SHA256: " + h, strings.ToLower(h), true}, {"abc", "", false}, {strings.Repeat("g", 64), "", false},
		{"md5:" + h, "", false}, {h + "0", "", false},
	}
	for _, c := range cases {
		got, ok := ParseChecksum(c.in)
		if got != c.want || ok != c.ok {
			t.Errorf("%q: %q %v", c.in, got, ok)
		}
	}
}

func TestFileCancelRemovesPart(t *testing.T) {
	started := make(chan struct{})
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "10000000")
		_, _ = w.Write(payload(100_000))
		w.(http.Flusher).Flush()
		close(started)
		<-r.Context().Done()
	}))
	ctx, cancel := context.WithCancel(context.Background())
	go func() { <-started; time.Sleep(50 * time.Millisecond); cancel() }()
	fr, err := runFileJob(t, ctx, srv.URL+"/huge.zip", Options{})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err %v", err)
	}
	if entries, _ := os.ReadDir(fr.job.OutputDir); len(entries) != 0 {
		t.Errorf("left %v", entries)
	}
}

func TestFileNon200(t *testing.T) {
	srv := fileEnv(t, http.NotFoundHandler())
	_, err := runFileJob(t, context.Background(), srv.URL+"/gone.zip", Options{})
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "404") {
		t.Fatalf("err %v", err)
	}
}

func TestSniffKind(t *testing.T) {
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVE"), 0)
	webp := append([]byte("RIFF\x00\x00\x00\x00WEBP"), 0)
	mp4 := []byte("\x00\x00\x00\x18ftypmp42\x00\x00")
	m4a := []byte("\x00\x00\x00\x18ftypM4A \x00\x00")
	cases := []struct {
		name string
		head []byte
		want string
		mism bool
	}{
		{"a.zip", []byte("PK\x03\x04rest"), "archive", false},
		{"a.docx", []byte("PK\x03\x04rest"), "document", false},
		{"a.rar", []byte("Rar!\x1a\x07\x01\x00"), "archive", false},
		{"a.7z", []byte("7z\xbc\xaf\x27\x1c\x00"), "archive", false},
		{"a.gz", []byte("\x1f\x8b\x08"), "archive", false},
		{"a.bz2", []byte("BZh91"), "archive", false},
		{"a.xz", []byte("\xfd7zXZ\x00"), "archive", false},
		{"a.zst", []byte("\x28\xb5\x2f\xfd"), "archive", false},
		{"setup.exe", []byte("MZ\x90\x00"), "program", false},
		{"report.pdf", []byte("MZ\x90\x00"), "program", true},
		{"tool", []byte("\x7fELF\x02"), "program", false},
		{"tool", []byte("\xcf\xfa\xed\xfe"), "program", false},
		{"run.sh", []byte("#!/bin/sh\n"), "program", false},
		{"inst.msi", []byte("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"), "program", false},
		{"old.doc", []byte("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"), "other", false},
		{"a.pdf", []byte("%PDF-1.7"), "document", false},
		{"a.png", []byte("\x89PNG\r\n\x1a\n"), "picture", false},
		{"a.jpg", []byte("\xff\xd8\xff\xe0"), "picture", false},
		{"a.gif", []byte("GIF89a"), "picture", false},
		{"a.webp", webp, "picture", false},
		{"a.mp3", []byte("ID3\x04"), "audio", false},
		{"a.flac", []byte("fLaC"), "audio", false},
		{"a.wav", wav, "audio", false},
		{"a.mp3", []byte("\xff\xfb\x90\x00"), "audio", false},
		{"a.mp4", mp4, "video", false},
		{"a.m4a", m4a, "audio", false},
		{"a.m4a", mp4, "video", false},
		{"a.mkv", []byte("\x1a\x45\xdf\xa3"), "video", false},
		{"a.pdf", []byte("PK\x03\x04"), "archive", true},
		{"a.png", []byte("just text"), "other", true},
		{"a.mp3", []byte("odd bytes"), "other", false},
		{"data.bin", []byte("whatever"), "other", false},
		{"photo.jpg", []byte("MZ"), "program", true},
	}
	for _, c := range cases {
		k := SniffKind(c.head, c.name)
		if k != c.want || extMismatch(c.name, k) != c.mism {
			t.Errorf("%s %q: kind %s mismatch %v; want %s %v", c.name, c.head, k, extMismatch(c.name, k), c.want, c.mism)
		}
	}
}

func TestFileProgramAndMismatchResult(t *testing.T) {
	srv := fileEnv(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(append([]byte("MZ\x90\x00"), make([]byte, 100)...))
	}))
	fr, err := runFileJob(t, context.Background(), srv.URL+"/invoice.pdf", Options{})
	if err != nil {
		t.Fatal(err)
	}
	r := fr.res(t)
	if r.Kind != "program" || !r.Program || !r.ExtMismatch {
		t.Fatalf("result %+v", r)
	}
}

func TestFileProgressMessage(t *testing.T) {
	if got := humanBytes(12_300_000); got != "12.3 MB" {
		t.Error(got)
	}
	if got := humanBytes(1_300_000_000); got != "1.3 GB" {
		t.Error(got)
	}
	if got := humanBytes(999); got != "999 B" {
		t.Error(got)
	}
}

func mustURL(t *testing.T, s string) *url.URL {
	t.Helper()
	u, err := url.Parse(s)
	if err != nil {
		t.Fatal(err)
	}
	return u
}
