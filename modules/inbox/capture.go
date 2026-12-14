package inbox

import (
	"context"
	"io"
	"net/url"
	"os"
	"strings"
	"unicode/utf8"

	"toolbox/core"
	"toolbox/core/store"
)

// MaxTextRunes caps one captured thought.
const MaxTextRunes = 100_000

// isURL reports whether s is exactly one http(s) link.
func isURL(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" || strings.ContainsAny(s, " \t\r\n") {
		return false
	}
	u, err := url.Parse(s)
	if err != nil {
		return false
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

func copyExcl(src, dst string) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			_ = os.Remove(dst)
		}
	}()
	_, err = io.Copy(out, in)
	return err
}

func (m *Module) add(ctx context.Context, it store.InboxItem) (Item, error) {
	if m.d.Store == nil {
		return Item{}, core.Errorf(core.CodeInternal, "The Inbox isn't ready yet")
	}
	it.Project = strings.TrimSpace(it.Project)
	if it.CreatedAt == 0 {
		it.CreatedAt = m.now().UnixMilli()
	}
	return m.d.Store.AddInboxItem(ctx, it)
}

// addText stores a thought; a text that is just one link becomes a link item.
func (m *Module) addText(ctx context.Context, text, kind, project, source string) (Item, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return Item{}, core.ValidationError("Type something first", map[string]string{"text": "Type something first"})
	}
	if utf8.RuneCountInString(text) > MaxTextRunes {
		return Item{}, core.ValidationError("That's too long for one Inbox item; save it as a file instead", map[string]string{"text": "Too long"})
	}
	k := store.InboxText
	if kind == string(store.InboxClip) {
		k = store.InboxClip
	}
	if isURL(text) {
		return m.addLink(ctx, text, "", project, source)
	}
	return m.add(ctx, store.InboxItem{Kind: k, Text: text, Project: project, Source: source})
}

func (m *Module) addLink(ctx context.Context, link, note, project, source string) (Item, error) {
	link = strings.TrimSpace(link)
	if !isURL(link) {
		return Item{}, core.ValidationError("That isn't a web link", map[string]string{"url": "That isn't a web link"})
	}
	return m.add(ctx, store.InboxItem{Kind: store.InboxLink, URL: link, Text: strings.TrimSpace(note), Project: project, Source: source})
}

// Capture saves what the capture box, the Inbox window or a chip sends.
func (m *Module) Capture(ctx context.Context, req CaptureRequest) (CaptureResult, error) {
	res := CaptureResult{Items: []Item{}}
	source := req.Source
	if source == "" {
		source = "window"
	}
	switch req.Kind {
	case CaptureText, "":
		it, err := m.addText(ctx, req.Text, "", req.Project, source)
		if err != nil {
			return res, err
		}
		res.Items = append(res.Items, it)
		if it.Kind == store.InboxLink {
			res.Warning = m.linkAction(req.Action, it.URL)
		}
	case CaptureClip:
		it, err := m.addText(ctx, req.Text, string(store.InboxClip), req.Project, source)
		if err != nil {
			return res, err
		}
		res.Items = append(res.Items, it)
	case CaptureLink:
		it, err := m.addLink(ctx, req.URL, req.Text, req.Project, source)
		if err != nil {
			return res, err
		}
		res.Items = append(res.Items, it)
		res.Warning = m.linkAction(req.Action, it.URL)
	case CaptureFiles:
		if len(req.Files) == 0 {
			return res, core.ValidationError("Choose at least one file", map[string]string{"files": "Choose at least one file"})
		}
		dir, err := m.inboxDir()
		if err != nil {
			return res, err
		}
		var problems []string
		for _, f := range req.Files {
			dst, err := copyInto(dir, f)
			if err != nil {
				if ae := core.AsAppError(err); ae != nil {
					problems = append(problems, ae.Message)
				} else {
					problems = append(problems, err.Error())
				}
				continue
			}
			m.listInLibrary(dst)
			it, err := m.add(ctx, store.InboxItem{Kind: store.InboxFile, Path: dst, Project: req.Project, Source: source})
			if err != nil {
				return res, err
			}
			res.Items = append(res.Items, it)
		}
		if len(res.Items) == 0 {
			return res, core.ValidationError(problems[0], map[string]string{"files": problems[0]})
		}
		if len(problems) > 0 {
			res.Warning = strings.Join(problems, "; ")
		}
	default:
		return res, core.ValidationError("Unknown kind of capture", nil)
	}
	m.emitChanged(ctx)
	return res, nil
}

// linkAction starts the extra job a link asked for. The item is already
// saved, so a failure only becomes a warning.
func (m *Module) linkAction(a LinkAction, link string) string {
	var fn func(string) error
	switch a {
	case LinkArchive:
		fn = m.d.Archive
		if fn == nil {
			return "Web Archiver isn't available"
		}
	case LinkDownload:
		fn = m.d.Download
		if fn == nil {
			return "Downloader isn't available"
		}
	default:
		return ""
	}
	if err := fn(link); err != nil {
		if ae := core.AsAppError(err); ae != nil {
			return "Saved the link, but " + lowerFirst(ae.Message)
		}
		return "Saved the link, but it couldn't be " + map[LinkAction]string{LinkArchive: "archived", LinkDownload: "downloaded"}[a]
	}
	return ""
}

func lowerFirst(s string) string {
	if s == "" {
		return s
	}
	r, n := utf8.DecodeRuneInString(s)
	return strings.ToLower(string(r)) + s[n:]
}

// List returns items newest first: open = only those not sorted yet.
func (m *Module) List(ctx context.Context, open bool) ([]Item, error) {
	if m.d.Store == nil {
		return []Item{}, nil
	}
	return m.d.Store.InboxItems(ctx, open, 0)
}
