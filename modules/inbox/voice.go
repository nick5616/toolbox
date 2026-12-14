package inbox

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

// MaxVoiceBytes caps one voice memo (five minutes of Opus is about 2.5 MB).
const MaxVoiceBytes = 64 << 20

// voiceExts are the formats the webview's recorder produces (and what
// Transcribe reads).
var voiceExts = []string{".m4a", ".webm", ".ogg", ".opus", ".wav", ".mp3", ".mp4"}

// SaveVoiceMemo saves a recorded memo into <library>/Inbox/, adds an item for
// it and starts a transcription; the transcript becomes the item's text when
// it finishes. Called only when the user pressed Save in the Inbox window.
func (m *Module) SaveVoiceMemo(ctx context.Context, dataBase64, ext string) (Item, error) {
	ext = strings.ToLower(strings.TrimSpace(ext))
	if ext != "" && !strings.HasPrefix(ext, ".") {
		ext = "." + ext
	}
	if ext == "" {
		ext = ".webm"
	}
	if !slices.Contains(voiceExts, ext) {
		return Item{}, core.ValidationError("That sound format isn't supported", nil)
	}
	if base64.StdEncoding.DecodedLen(len(dataBase64)) > MaxVoiceBytes+3 {
		return Item{}, core.ValidationError("That memo is too long", nil)
	}
	data, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return Item{}, core.ValidationError("The recording couldn't be read", nil).WithCause(err)
	}
	if len(data) == 0 {
		return Item{}, core.ValidationError("Nothing was recorded", nil)
	}
	if len(data) > MaxVoiceBytes {
		return Item{}, core.ValidationError("That memo is too long", nil)
	}
	dir, err := m.inboxDir()
	if err != nil {
		return Item{}, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Item{}, fmt.Errorf("create Inbox folder: %w", err)
	}
	now := m.now()
	stem := "Voice memo " + now.Format("2006-01-02 1504")
	var path string
	for try := 0; try < 8; try++ {
		p := core.UniquePath(dir, stem, ext)
		if err := writeNew(p, string(data)); err != nil {
			if os.IsExist(err) {
				continue
			}
			return Item{}, fmt.Errorf("save voice memo: %w", err)
		}
		path = p
		break
	}
	if path == "" {
		return Item{}, fmt.Errorf("save voice memo: name kept clashing")
	}
	m.listInLibrary(path)
	it, err := m.add(ctx, store.InboxItem{Kind: store.InboxVoice, Path: path, Source: "voice", CreatedAt: now.UnixMilli()})
	if err != nil {
		_ = os.Remove(path)
		return Item{}, err
	}
	m.emitChanged(ctx)
	// The memo is saved either way; a missing transcription engine only means
	// there is no text yet (Transcribe it again later).
	_ = m.Transcribe(ctx, it.ID)
	return it, nil
}

// Transcribe (re)starts the transcription of a voice item.
func (m *Module) Transcribe(ctx context.Context, id string) error {
	if m.d.Store == nil {
		return core.Errorf(core.CodeInternal, "The Inbox isn't ready yet")
	}
	it, err := m.d.Store.GetInboxItem(ctx, id)
	if err != nil {
		return err
	}
	if it.Kind != store.InboxVoice || it.Path == "" {
		return core.ValidationError("Only voice memos can be transcribed", nil)
	}
	if m.d.Transcribe == nil {
		return core.ValidationError("Transcription isn't available", nil)
	}
	jobID, err := m.d.Transcribe(it.Path)
	if err != nil {
		return err
	}
	m.mu.Lock()
	m.watch[jobID] = it.ID
	m.mu.Unlock()
	return nil
}

// maxTranscriptBytes bounds the transcript read back into an item.
const maxTranscriptBytes = 256 << 10

// onJob carries a finished transcription's text to its item.
func (m *Module) onJob(j core.Job) {
	if !j.Status.Finished() {
		return
	}
	m.mu.Lock()
	itemID, ok := m.watch[j.ID]
	if ok {
		delete(m.watch, j.ID)
	}
	m.mu.Unlock()
	if !ok || j.Status != core.JobDone {
		return
	}
	outs := j.Outputs
	// Observers must not block: reading the transcript and the DB write go to a goroutine.
	run := m.d.Async
	if run == nil {
		run = func(f func()) { go f() }
	}
	run(func() { m.carryTranscript(itemID, outs) })
}

// carryTranscript puts a finished transcription's text into its item.
func (m *Module) carryTranscript(itemID string, outs []core.Output) {
	text := ""
	for _, out := range outs {
		if strings.EqualFold(filepath.Ext(out.Path), ".txt") {
			if b, err := readCapped(out.Path, maxTranscriptBytes); err == nil {
				text = strings.TrimSpace(string(b))
				break
			}
		}
	}
	if text == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := m.d.Store.UpdateInboxText(ctx, itemID, text); err != nil {
		return
	}
	m.emitChanged(ctx)
}

func readCapped(path string, n int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	buf := make([]byte, n)
	read, err := f.Read(buf)
	if err != nil && read == 0 {
		return nil, err
	}
	return buf[:read], nil
}

// ── suggestions ─────────────────────────────────────────────────────────────

var suggestSchema = json.RawMessage(`{"type":"object","properties":{"destination":{"type":"string","enum":["note","project","later","board"]}},"required":["destination"],"additionalProperties":false}`)

const suggestSystem = `You sort items from a person's inbox for their hobby projects (electronics, music, making, art). Choose where one item should go:
- note: a thought, idea or fact worth writing down
- project: something about a specific build or project they are working on
- later: an article, video, tutorial or file to read, watch or try some other time
- board: an image, colour, style or inspiration to pin to a mood board
Answer with JSON only.`

// Suggest asks the local model where an item should go: "note", "project",
// "later" or "board". It returns "" (and no error) when there is no model,
// the model is busy or its answer isn't one of those.
func (m *Module) Suggest(ctx context.Context, id string) (string, error) {
	if m.d.Store == nil || m.d.Text == nil {
		return "", nil
	}
	it, err := m.d.Store.GetInboxItem(ctx, id)
	if err != nil {
		return "", err
	}
	if _, err := m.d.Text.Ready(); err != nil {
		return "", nil
	}
	var desc strings.Builder
	fmt.Fprintf(&desc, "Kind: %s\n", it.Kind)
	if it.URL != "" {
		fmt.Fprintf(&desc, "Link: %s\n", it.URL)
	}
	if it.Path != "" {
		fmt.Fprintf(&desc, "File: %s\n", filepath.Base(it.Path))
	}
	if it.Project != "" {
		fmt.Fprintf(&desc, "For project: %s\n", it.Project)
	}
	if t := strings.TrimSpace(it.Text); t != "" {
		r := []rune(t)
		if len(r) > 1500 {
			t = string(r[:1500])
		}
		fmt.Fprintf(&desc, "Text: %s\n", t)
	}
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := m.d.Text.Complete(cctx, core.CompletionRequest{
		System: suggestSystem, Prompt: desc.String(), JSONSchema: suggestSchema, MaxTokens: 40, Temperature: 0,
	})
	if err != nil {
		return "", nil
	}
	var ans struct {
		Destination string `json:"destination"`
	}
	if json.Unmarshal([]byte(strings.TrimSpace(out)), &ans) != nil {
		return "", nil
	}
	switch DestKind(ans.Destination) {
	case DestNote, DestProject, DestLater, DestBoard:
		return ans.Destination, nil
	}
	return "", nil
}
