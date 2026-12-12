package main

import (
	"encoding/base64"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// GlamLab (Phase 25, dev only): with TOOLBOX_GLAMLAB=1 the page at
// /?window=glamlab renders every Glam look on the QA photos
// (TOOLBOX_GLAMLAB_PHOTOS, a folder of .jpg/.png) through the real still
// path and sends sheets and reports back over raw messages
// ("gllab|<name>|<base64>"), which land in <support>/tmp/glamlab/. No socket.

const glamLabPrefix = "gllab|"

var glamLabName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}$`)

type glamLabSink struct {
	dir     string
	origins map[string]bool
}

// newGlamLabSink returns nil unless TOOLBOX_GLAMLAB=1.
func newGlamLabSink(dir string, origins []string) *glamLabSink {
	if os.Getenv("TOOLBOX_GLAMLAB") != "1" {
		return nil
	}
	m := map[string]bool{}
	for _, o := range origins {
		m[o] = true
	}
	return &glamLabSink{dir: dir, origins: m}
}

// handle consumes a GlamLab message and reports whether it was one.
func (g *glamLabSink) handle(msg, origin string) bool {
	if g == nil || !strings.HasPrefix(msg, glamLabPrefix) {
		return false
	}
	if !g.origins[labOrigin(origin)] {
		return true
	}
	name, b64, ok := strings.Cut(strings.TrimPrefix(msg, glamLabPrefix), "|")
	if !ok || !glamLabName.MatchString(name) || strings.Contains(name, "..") {
		return true
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(raw) > 64<<20 {
		return true
	}
	if err := os.MkdirAll(g.dir, 0o755); err != nil {
		return true
	}
	_ = os.WriteFile(filepath.Join(g.dir, name), raw, 0o644)
	return true
}

// glamLabURL is the start URL for TOOLBOX_GLAMLAB=1 TOOLBOX_VIEW=glamlab, or "".
// TOOLBOX_GLAMLAB_ONLY limits it to one look id or collection id, TOOLBOX_GLAMLAB_PHOTO to one
// photo name (without extension).
func glamLabURL() string {
	if os.Getenv("TOOLBOX_GLAMLAB") != "1" || os.Getenv("TOOLBOX_VIEW") != "glamlab" {
		return ""
	}
	q := url.Values{"window": {"glamlab"}}
	only := os.Getenv("TOOLBOX_GLAMLAB_PHOTO")
	if dir := os.Getenv("TOOLBOX_GLAMLAB_PHOTOS"); dir != "" {
		var photos []string
		entries, _ := os.ReadDir(dir)
		for _, e := range entries {
			ext := strings.ToLower(filepath.Ext(e.Name()))
			if e.IsDir() || (ext != ".jpg" && ext != ".jpeg" && ext != ".png") {
				continue
			}
			if only != "" && strings.TrimSuffix(e.Name(), filepath.Ext(e.Name())) != only {
				continue
			}
			photos = append(photos, filepath.ToSlash(filepath.Join(dir, e.Name())))
		}
		sort.Strings(photos)
		q.Set("photos", strings.Join(photos, "|"))
	}
	if l := os.Getenv("TOOLBOX_GLAMLAB_ONLY"); l != "" {
		q.Set("only", l)
	}
	return "/?" + q.Encode()
}
