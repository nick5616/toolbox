package downloader

import (
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

// File mode (docs/specs/crate.md §5): download the file a link points at,
// over HTTPS only, from public servers only, without yt-dlp. This file holds
// the pure parts (client, checksum, names, kinds); filerun.go the transfer.

// FileResult is the job result of a file-mode download.
type FileResult struct {
	URL         string `json:"url"`
	File        string `json:"file"`
	Bytes       int64  `json:"bytes"`
	SHA256      string `json:"sha256"`
	Kind        string `json:"kind"`
	Program     bool   `json:"program"`
	ExtMismatch bool   `json:"extMismatch"`
}

const (
	maxRedirects = 10
	maxResumes   = 5
	maxNameBytes = 120
	userAgent    = "Toolbox"
	htmlProblem  = "That link opens a web page, not a file"
	htmlHint     = "Use the direct link to the file. Sharing sites usually show a page with their own download button first."
)

// retryDelay is the pause before resuming a dropped connection (times the
// attempt number); stallTimeout is how long a silent connection may stay
// silent. Variables so tests are fast.
var (
	retryDelay   = time.Second
	stallTimeout = 60 * time.Second
)

// Test hooks. Unexported on purpose: nothing the UI or an option can set.
var (
	allowLoopbackForTest bool
	testRootCAs          func(*tls.Config)
)

var errBlockedAddress = errors.New("address is not a public server")

var cgnat = netip.MustParsePrefix("100.64.0.0/10")

// blockedIP reports whether ip is somewhere a download must never go.
func blockedIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsInterfaceLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	if ip.Is4() {
		b := ip.As4()
		if cgnat.Contains(ip) || b[0] == 0 || b[0] >= 240 {
			return true
		}
	}
	return false
}

// dialControl runs on the address actually dialed, so DNS can't swap it.
func dialControl(network, address string, _ syscall.RawConn) error {
	if allowLoopbackForTest {
		return nil
	}
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return fmt.Errorf("dial %s: %w", address, errBlockedAddress)
	}
	ip, err := netip.ParseAddr(host)
	if err != nil || blockedIP(ip) {
		return fmt.Errorf("dial %s: %w", host, errBlockedAddress)
	}
	return nil
}

func newFileClient() *http.Client {
	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if testRootCAs != nil {
		testRootCAs(tlsCfg)
	}
	tr := &http.Transport{
		Proxy:                 nil, // the address check only means something on a direct connection
		DialContext:           (&net.Dialer{Timeout: 30 * time.Second, Control: dialControl}).DialContext,
		TLSClientConfig:       tlsCfg,
		TLSHandshakeTimeout:   20 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
		DisableCompression:    true, // ranges and checksums are about the bytes on the wire
		ForceAttemptHTTP2:     true,
		DisableKeepAlives:     true,
	}
	return &http.Client{
		Transport: tr,
		Jar:       nil, // no cookies kept
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxRedirects {
				return fmt.Errorf("stopped after %d redirects", maxRedirects)
			}
			if req.URL.Scheme != "https" {
				return errors.New("redirect to a link that isn't https")
			}
			return nil
		},
	}
}

// ParseChecksum normalises "<64 hex>" or "sha256:<64 hex>" (any case, spaces
// trimmed) to lowercase hex. ok is false for anything else; "" is ("", true).
func ParseChecksum(s string) (string, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", true
	}
	if len(s) > 7 && strings.EqualFold(s[:7], "sha256:") {
		s = strings.TrimSpace(s[7:])
	}
	if len(s) != 64 {
		return "", false
	}
	if _, err := hex.DecodeString(s); err != nil {
		return "", false
	}
	return strings.ToLower(s), true
}

func validateFileURL(in string) string {
	u, err := url.Parse(strings.TrimSpace(in))
	if err != nil || u.Hostname() == "" || u.Scheme != "https" {
		return "Only secure https links"
	}
	return ""
}

func isReserved(name string) bool {
	u := strings.ToUpper(name)
	if i := strings.IndexByte(u, '.'); i >= 0 {
		u = u[:i]
	}
	u = strings.TrimRight(u, " ")
	switch u {
	case "CON", "PRN", "AUX", "NUL":
		return true
	}
	return len(u) == 4 && (strings.HasPrefix(u, "COM") || strings.HasPrefix(u, "LPT")) && u[3] >= '1' && u[3] <= '9'
}

// SanitizeName makes a safe single file name from whatever a server said.
func SanitizeName(name string) string {
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	name = strings.ToValidUTF8(name, "_")
	var b strings.Builder
	for _, r := range name {
		if r < 0x20 || r == 0x7f || strings.ContainsRune(`<>:"/\|?*`, r) {
			b.WriteRune('_')
		} else {
			b.WriteRune(r)
		}
	}
	name = strings.Trim(strings.TrimRight(b.String(), ". "), " ")
	if name == "" || name == "." || name == ".." {
		return "download"
	}
	if len(name) > maxNameBytes {
		ext := filepath.Ext(name)
		if len(ext) > 16 {
			ext = ""
		}
		stem := name[:len(name)-len(ext)]
		cut := maxNameBytes - len(ext)
		for cut > 0 && !utf8.RuneStart(stem[cut]) {
			cut--
		}
		name = strings.TrimRight(stem[:cut], ". ") + ext
		if name == "" || name == ext {
			name = "download" + ext
		}
	}
	if isReserved(name) {
		name = "_" + name
	}
	return name
}

// fileNameFor picks the name: Content-Disposition (filename* first), else the
// final URL's last segment, else "download".
func fileNameFor(h http.Header, final *url.URL) string {
	if cd := h.Get("Content-Disposition"); cd != "" {
		// ParseMediaType decodes filename* (RFC 2231) over filename; it may
		// report an error yet still return the parameters it understood.
		_, params, _ := mime.ParseMediaType(cd)
		if n := strings.TrimSpace(params["filename"]); n != "" {
			return SanitizeName(n)
		}
	}
	if final != nil {
		p := strings.TrimRight(final.Path, "/") // Path is already unescaped
		if i := strings.LastIndexByte(p, '/'); i >= 0 {
			p = p[i+1:]
		}
		if strings.TrimSpace(p) != "" {
			return SanitizeName(p)
		}
	}
	return "download"
}

var extKinds = map[string]string{
	".zip": "archive", ".rar": "archive", ".7z": "archive", ".gz": "archive", ".tgz": "archive",
	".bz2": "archive", ".xz": "archive", ".zst": "archive", ".jar": "archive", ".apk": "archive", ".whl": "archive",
	".exe": "program", ".msi": "program", ".sh": "program",
	".pdf": "document", ".docx": "document", ".xlsx": "document", ".pptx": "document",
	".odt": "document", ".ods": "document", ".odp": "document", ".epub": "document",
	".png": "picture", ".jpg": "picture", ".jpeg": "picture", ".gif": "picture", ".webp": "picture",
	".mp3": "audio", ".flac": "audio", ".wav": "audio", ".ogg": "audio", ".m4a": "audio", ".opus": "audio",
	".mp4": "video", ".mov": "video", ".mkv": "video", ".avi": "video", ".webm": "video", ".m4v": "video",
}

func hasPrefix(b []byte, p string) bool { return len(b) >= len(p) && string(b[:len(p)]) == p }

// SniffKind names what the first bytes are: archive, program, document,
// picture, audio, video or other. The name only refines containers (a zip
// called .docx is a document; an .msi's compound file is a program).
func SniffKind(head []byte, name string) string {
	ext := strings.ToLower(filepath.Ext(name))
	switch {
	case hasPrefix(head, "PK\x03\x04"), hasPrefix(head, "PK\x05\x06"):
		if extKinds[ext] == "document" && ext != ".pdf" {
			return "document"
		}
		return "archive"
	case hasPrefix(head, "Rar!\x1a\x07"), hasPrefix(head, "7z\xbc\xaf\x27\x1c"), hasPrefix(head, "\x1f\x8b"),
		hasPrefix(head, "BZh"), hasPrefix(head, "\xfd7zXZ\x00"), hasPrefix(head, "\x28\xb5\x2f\xfd"):
		return "archive"
	case hasPrefix(head, "MZ"), hasPrefix(head, "\x7fELF"), hasPrefix(head, "#!"),
		hasPrefix(head, "\xfe\xed\xfa\xce"), hasPrefix(head, "\xfe\xed\xfa\xcf"),
		hasPrefix(head, "\xce\xfa\xed\xfe"), hasPrefix(head, "\xcf\xfa\xed\xfe"), hasPrefix(head, "\xca\xfe\xba\xbe"):
		return "program"
	case hasPrefix(head, "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
		if ext == ".msi" {
			return "program"
		}
	case hasPrefix(head, "%PDF-"):
		return "document"
	case hasPrefix(head, "\x89PNG\r\n\x1a\n"), hasPrefix(head, "\xff\xd8\xff"), hasPrefix(head, "GIF87a"), hasPrefix(head, "GIF89a"):
		return "picture"
	case hasPrefix(head, "RIFF") && len(head) >= 12:
		switch string(head[8:12]) {
		case "WEBP":
			return "picture"
		case "WAVE":
			return "audio"
		case "AVI ":
			return "video"
		}
	case hasPrefix(head, "ID3"), hasPrefix(head, "fLaC"), hasPrefix(head, "OggS"),
		len(head) >= 2 && head[0] == 0xff && (head[1]&0xe0) == 0xe0:
		return "audio"
	case hasPrefix(head, "\x1a\x45\xdf\xa3"), hasPrefix(head, "FLV\x01"):
		return "video"
	case len(head) >= 12 && string(head[4:8]) == "ftyp":
		switch string(head[8:12]) {
		case "M4A ", "M4B ", "M4P ":
			return "audio"
		}
		return "video"
	}
	return "other"
}

// extMismatch reports a name whose extension claims a different kind than its
// bytes show. Audio and video count as one family, and an unrecognised body
// only contradicts the extensions the sniffer knows well.
func extMismatch(name, actual string) bool {
	claimed := extKinds[strings.ToLower(filepath.Ext(name))]
	if claimed == "" || claimed == actual {
		return false
	}
	av := func(k string) bool { return k == "audio" || k == "video" }
	if av(claimed) && av(actual) {
		return false
	}
	if actual == "other" {
		return !av(claimed)
	}
	return true
}

func looksLikeHTML(head []byte) bool {
	if len(head) > 512 {
		head = head[:512]
	}
	return strings.HasPrefix(http.DetectContentType(head), "text/html")
}

func humanBytes(n int64) string {
	if n < 1000 {
		return fmt.Sprintf("%d B", n)
	}
	f, suffix := float64(n), []string{"kB", "MB", "GB", "TB"}
	i := -1
	for f >= 1000 && i < len(suffix)-1 {
		f /= 1000
		i++
	}
	return fmt.Sprintf("%.1f %s", f, suffix[i])
}
