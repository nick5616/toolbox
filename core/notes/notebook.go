package notes

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"toolbox/core"
	"toolbox/core/par"
	"toolbox/core/trash"
)

// Config wires a Notebook.
type Config struct {
	// Root is <library>/Notes right now (the library can move).
	Root func() string
	// Library is the library folder; embeds resolve inside it.
	Library func() string
	// HistoryDir is <support>/notes-history ("" = no history).
	HistoryDir string
	Store      Store
	Trash      trash.Trasher
	Emit       core.Emitter
	Now        func() time.Time
	// FindByName finds a library file by its name ("" = not found); optional.
	FindByName func(name string) string
}

// Notebook owns the notes folder: the only code that writes Markdown notes.
// It never touches a path outside Root.
type Notebook struct {
	cfg Config

	mu      sync.Mutex // serialises writes and index updates
	fmu     sync.Mutex
	folders map[string]bool

	holdUntil atomic.Int64
	polling   atomic.Bool
	pruned    sync.Once
	wg        sync.WaitGroup // background flushes
}

// Close waits for background flushes to finish.
func (n *Notebook) Close() { n.wg.Wait() }

// New builds a Notebook.
func New(cfg Config) *Notebook {
	if cfg.Emit == nil {
		cfg.Emit = core.NopEmitter{}
	}
	return &Notebook{cfg: cfg, folders: map[string]bool{}}
}

// Doc is an open note.
type Doc struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Content string `json:"content"`
	MTime   int64  `json:"mtime"` // Unix ms; pass it back to Save to detect outside edits
	Size    int64  `json:"size"`
	Created bool   `json:"created"` // the note didn't exist before this call
}

// SaveResult is Save's answer.
type SaveResult struct {
	MTime    int64  `json:"mtime"`
	Title    string `json:"title"`
	Conflict bool   `json:"conflict"` // the file changed on disk since the base mtime; nothing was written
	DiskTime int64  `json:"diskTime"` // with Conflict: the file's mtime now
}

// Listing is everything the tree shows.
type Listing struct {
	Notes   []Row    `json:"notes"`
	Folders []string `json:"folders"` // relative folder paths, sorted
}

func (n *Notebook) root() string { return n.cfg.Root() }

// abs resolves a clean relative path to disk, refusing links that leave Root.
func (n *Notebook) abs(rel string) (string, error) {
	root := n.root()
	if root == "" {
		return "", core.Errorf(core.CodeInternal, "Notes folder isn't set")
	}
	full := filepath.Join(root, filepath.FromSlash(rel))
	// Walk up to the nearest existing ancestor and make sure links don't leave Root.
	rootReal, err := filepath.EvalSymlinks(root)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return full, nil // nothing exists yet, nothing can be a link
		}
		return "", err
	}
	p := full
	for {
		real, err := filepath.EvalSymlinks(p)
		if err == nil {
			if !within(rootReal, real) {
				return "", core.ValidationError("That note is outside the Notes folder", nil)
			}
			break
		}
		parent := filepath.Dir(p)
		if parent == p || !within(root, p) {
			break
		}
		p = parent
	}
	return full, nil
}

// within reports whether p is root or inside it.
func within(root, p string) bool {
	r, err := filepath.Rel(root, p)
	if err != nil {
		return false
	}
	return r == "." || (r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator)) && !filepath.IsAbs(r))
}

func mtimeMs(info fs.FileInfo) int64 { return info.ModTime().UnixMilli() }

// writeAtomic writes data to a hidden temp file beside dst, then renames it
// over dst, so a reader never sees half a note.
func (n *Notebook) writeAtomic(dst string, data []byte) error {
	dir := filepath.Dir(dst)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	var rnd [4]byte
	_, _ = rand.Read(rnd[:])
	tmp := filepath.Join(dir, "."+filepath.Base(dst)+".tmp-"+hex.EncodeToString(rnd[:]))
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, werr := f.Write(data)
	cerr := f.Close()
	if err := errors.Join(werr, cerr); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	// Flush to disk after the rename, off the caller's path (an fsync costs
	// 100+ ms on some Windows set-ups); the replaced version is in history.
	n.wg.Add(1)
	go func() {
		defer n.wg.Done()
		syncFile(dst)
	}()
	return nil
}

func syncFile(p string) {
	if f, err := os.Open(p); err == nil {
		_ = f.Sync()
		_ = f.Close()
	}
}

// absFast joins a path the index gave us (from a scan that skips links).
func (n *Notebook) absFast(rel string) string {
	return filepath.Join(n.root(), filepath.FromSlash(rel))
}

func (n *Notebook) emit(paths, removed []string) {
	if paths == nil {
		paths = []string{}
	}
	if removed == nil {
		removed = []string{}
	}
	n.cfg.Emit.Emit(EventChanged, Changed{Paths: paths, Removed: removed})
}

// entryFor parses content into an index entry.
func entryFor(rel, content string, mtime, size int64) Entry {
	p := Parse(path.Base(rel), content)
	return Entry{
		Row:   Row{Path: rel, Title: p.Title, MTime: mtime, Size: size, Daily: DailyDate(rel), Tags: p.Tags},
		Links: p.Links,
	}
}

func readNote(abs string) (string, fs.FileInfo, error) {
	info, err := os.Lstat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", nil, core.Errorf(core.CodeNotFound, "That note doesn't exist")
		}
		return "", nil, err
	}
	if info.Mode()&fs.ModeSymlink != 0 || info.IsDir() {
		return "", nil, core.ValidationError("That isn't a note", nil)
	}
	if info.Size() > MaxNoteBytes {
		return "", nil, core.ValidationError("That note is too big to open", nil).WithHint("Notes up to 4 MB open here")
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return "", nil, err
	}
	return strings.ToValidUTF8(string(b), "�"), info, nil
}

// Open reads a note. A note the index hasn't seen yet is indexed.
func (n *Notebook) Open(rel string) (Doc, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return Doc{}, err
	}
	full, err := n.abs(p)
	if err != nil {
		return Doc{}, err
	}
	content, info, err := readNote(full)
	if err != nil {
		return Doc{}, err
	}
	d := Doc{Path: p, Content: content, MTime: mtimeMs(info), Size: info.Size()}
	if row, ok, err := n.cfg.Store.Note(context.Background(), p); err == nil && ok && row.MTime == d.MTime && row.Size == d.Size {
		d.Title = row.Title
		return d, nil
	}
	e := entryFor(p, content, d.MTime, d.Size)
	d.Title = e.Title
	n.mu.Lock()
	defer n.mu.Unlock()
	if err := n.cfg.Store.ApplyNotes(context.Background(), []Entry{e}, nil); err != nil {
		return d, nil // reading still works without the index
	}
	return d, nil
}

// Save writes a note atomically, keeps the version it replaces, and updates
// the index. baseMTime is the mtime the editor loaded (0 = a new note); when
// the file changed on disk since then and force is false, nothing is written
// and Conflict is set.
func (n *Notebook) Save(rel, content string, baseMTime int64, force bool) (SaveResult, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return SaveResult{}, err
	}
	if len(content) > MaxNoteBytes {
		return SaveResult{}, core.ValidationError("That note is too big to save", nil).WithHint("Notes up to 4 MB")
	}
	full, err := n.abs(p)
	if err != nil {
		return SaveResult{}, err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	res, err := n.saveLocked(p, full, content, baseMTime, force)
	if err != nil {
		return res, err
	}
	if !res.Conflict {
		n.emit([]string{p}, nil)
	}
	return res, nil
}

func (n *Notebook) saveLocked(p, full, content string, baseMTime int64, force bool) (SaveResult, error) {
	var current []byte
	if info, err := os.Lstat(full); err == nil {
		if info.Mode()&fs.ModeSymlink != 0 || info.IsDir() {
			return SaveResult{}, core.ValidationError("That isn't a note", nil)
		}
		if !force && baseMTime != 0 && mtimeMs(info) != baseMTime {
			return SaveResult{Conflict: true, DiskTime: mtimeMs(info)}, nil
		}
		current, _ = os.ReadFile(full)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return SaveResult{}, err
	}
	if current != nil && string(current) == content {
		info, err := os.Stat(full)
		if err == nil {
			e := entryFor(p, content, mtimeMs(info), info.Size())
			_ = n.cfg.Store.ApplyNotes(context.Background(), []Entry{e}, nil)
			return SaveResult{MTime: mtimeMs(info), Title: e.Title}, nil
		}
	}
	if current != nil {
		n.snapshot(p, current, force)
	}
	if err := n.writeAtomic(full, []byte(content)); err != nil {
		return SaveResult{}, core.Errorf(core.CodeInternal, "Couldn't save the note").WithHint("Check that the Notes folder is writable").WithCause(err)
	}
	info, err := os.Stat(full)
	if err != nil {
		return SaveResult{}, err
	}
	e := entryFor(p, content, mtimeMs(info), info.Size())
	if err := n.cfg.Store.ApplyNotes(context.Background(), []Entry{e}, nil); err != nil {
		return SaveResult{}, err
	}
	n.noteFolder(path.Dir(p))
	return SaveResult{MTime: mtimeMs(info), Title: e.Title}, nil
}

func (n *Notebook) noteFolder(dir string) {
	if dir == "." || dir == "" {
		return
	}
	n.fmu.Lock()
	defer n.fmu.Unlock()
	for d := dir; d != "." && d != "" && d != "/"; d = path.Dir(d) {
		n.folders[d] = true
	}
}

// uniqueRel finds a free note path "<dir>/<name>.md", "<name> 2.md", ….
func (n *Notebook) uniqueRel(dir, name string) (string, error) {
	for i := 1; i < 1000; i++ {
		cand := name
		if i > 1 {
			cand = name + " " + itoa(i)
		}
		rel := cand + ".md"
		if dir != "" && dir != "." {
			rel = dir + "/" + rel
		}
		full, err := n.abs(rel)
		if err != nil {
			return "", err
		}
		if _, err := os.Lstat(full); errors.Is(err, fs.ErrNotExist) {
			return rel, nil
		}
	}
	return "", core.Errorf(core.CodeConflict, "Too many notes with that name")
}

func itoa(i int) string {
	var b [8]byte
	pos := len(b)
	for ; i > 0; i /= 10 {
		pos--
		b[pos] = byte('0' + i%10)
	}
	return string(b[pos:])
}

// Create makes a new note from a template in folder (a relative folder, ""
// = Notes/), named from title.
func (n *Notebook) Create(folder, title, templateID string) (Doc, error) {
	tpl, ok := TemplateByID(templateID)
	if !ok {
		return Doc{}, core.ValidationError("Unknown template", nil)
	}
	return n.CreateWith(folder, title, RenderTemplate(tpl.Body, strings.TrimSpace(title), n.now()))
}

// CreateWith makes a new note with the given text (never overwrites).
func (n *Notebook) CreateWith(folder, title, content string) (Doc, error) {
	title = strings.TrimSpace(title)
	dir := ""
	if f := strings.Trim(strings.ReplaceAll(folder, "\\", "/"), "/"); f != "" {
		cp, err := CleanPath(f + "/x")
		if err != nil {
			return Doc{}, err
		}
		dir = path.Dir(cp)
	}
	n.mu.Lock()
	rel, err := n.uniqueRel(dir, SafeName(title))
	if err != nil {
		n.mu.Unlock()
		return Doc{}, err
	}
	if strings.TrimSpace(content) == "" {
		content = "# " + firstNonEmpty(title, Stem(rel)) + "\n\n"
	}
	full, _ := n.abs(rel)
	res, err := n.saveLocked(rel, full, content, 0, true)
	n.mu.Unlock()
	if err != nil {
		return Doc{}, err
	}
	n.emit([]string{rel}, nil)
	return Doc{Path: rel, Title: res.Title, Content: content, MTime: res.MTime, Size: int64(len(content)), Created: true}, nil
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if s != "" {
			return s
		}
	}
	return ""
}

// CreateFolder makes an (empty) folder under Notes/.
func (n *Notebook) CreateFolder(rel string) error {
	cp, err := CleanPath(strings.Trim(strings.ReplaceAll(rel, "\\", "/"), "/") + "/x")
	if err != nil {
		return err
	}
	dir := path.Dir(cp)
	full, err := n.abs(dir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(full, 0o755); err != nil {
		return err
	}
	n.noteFolder(dir)
	n.emit(nil, nil)
	return nil
}

// Daily opens the daily note for date (YYYY-MM-DD, "" = today), creating it.
func (n *Notebook) Daily(date string) (Doc, error) {
	if date == "" {
		date = n.now().Format("2006-01-02")
	}
	t, err := time.ParseInLocation("2006-01-02", date, time.Local)
	if err != nil {
		return Doc{}, core.ValidationError("A date looks like 2026-12-13", nil)
	}
	rel := "Daily/" + date + ".md"
	if d, err := n.Open(rel); err == nil {
		return d, nil
	} else if ae := (*core.AppError)(nil); !errors.As(err, &ae) || ae.Code != core.CodeNotFound {
		return Doc{}, err
	}
	full, err := n.abs(rel)
	if err != nil {
		return Doc{}, err
	}
	content := "# " + date + "\n\n" + t.Format("Monday, 2 January 2006") + "\n\n"
	n.mu.Lock()
	res, err := n.saveLocked(rel, full, content, 0, true)
	n.mu.Unlock()
	if err != nil {
		return Doc{}, err
	}
	n.emit([]string{rel}, nil)
	return Doc{Path: rel, Title: res.Title, Content: content, MTime: res.MTime, Size: int64(len(content)), Created: true}, nil
}

// TodayPath is the alias Append accepts for today's daily note.
const TodayPath = "today"

// Append adds markdown to the end of a note (creating it): rel "today" or ""
// is today's daily note. Existing text is never changed.
func (n *Notebook) Append(rel, markdown string) (Doc, error) {
	if strings.TrimSpace(markdown) == "" {
		return Doc{}, core.ValidationError("There is nothing to add", nil)
	}
	if rel == "" || strings.EqualFold(strings.TrimSpace(rel), TodayPath) {
		if _, err := n.Daily(""); err != nil {
			return Doc{}, err
		}
		rel = "Daily/" + n.now().Format("2006-01-02") + ".md"
	}
	p, err := CleanPath(rel)
	if err != nil {
		return Doc{}, err
	}
	full, err := n.abs(p)
	if err != nil {
		return Doc{}, err
	}
	n.mu.Lock()
	current, info, rerr := readNote(full)
	created := false
	var content string
	switch {
	case rerr == nil:
		content = strings.TrimRight(current, " \t\r\n") + "\n\n" + strings.Trim(markdown, "\r\n") + "\n"
	default:
		var ae *core.AppError
		if !errors.As(rerr, &ae) || ae.Code != core.CodeNotFound {
			n.mu.Unlock()
			return Doc{}, rerr
		}
		created = true
		content = "# " + Stem(p) + "\n\n" + strings.Trim(markdown, "\r\n") + "\n"
	}
	var base int64
	if info != nil {
		base = mtimeMs(info)
	}
	res, err := n.saveLocked(p, full, content, base, false)
	n.mu.Unlock()
	if err != nil {
		return Doc{}, err
	}
	if res.Conflict {
		return Doc{}, core.Errorf(core.CodeConflict, "The note changed while it was being added to").WithHint("Try again")
	}
	n.emit([]string{p}, nil)
	return Doc{Path: p, Title: res.Title, Content: content, MTime: res.MTime, Size: int64(len(content)), Created: created}, nil
}

// RenameResult is what Rename did.
type RenameResult struct {
	Path    string `json:"path"`
	Updated int    `json:"updated"` // notes whose [[links]] were rewritten
}

// Rename moves a note (to may be in another folder) and rewrites the
// [[links]] that pointed at it.
func (n *Notebook) Rename(from, to string) (RenameResult, error) {
	src, err := CleanPath(from)
	if err != nil {
		return RenameResult{}, err
	}
	dst, err := CleanPath(to)
	if err != nil {
		return RenameResult{}, err
	}
	if src == dst {
		return RenameResult{Path: dst}, nil
	}
	fsrc, err := n.abs(src)
	if err != nil {
		return RenameResult{}, err
	}
	fdst, err := n.abs(dst)
	if err != nil {
		return RenameResult{}, err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if _, err := os.Lstat(fsrc); err != nil {
		return RenameResult{}, core.Errorf(core.CodeNotFound, "That note doesn't exist")
	}
	if _, err := os.Lstat(fdst); err == nil && !strings.EqualFold(src, dst) {
		return RenameResult{}, core.Errorf(core.CodeConflict, "A note with that name already exists")
	}
	ctx := context.Background()
	// Who links to it, before it moves.
	sources, err := n.cfg.Store.BacklinkSources(ctx, LinkTargets(src))
	if err != nil {
		return RenameResult{}, err
	}
	if err := os.MkdirAll(filepath.Dir(fdst), 0o755); err != nil {
		return RenameResult{}, err
	}
	if err := os.Rename(fsrc, fdst); err != nil {
		return RenameResult{}, core.Errorf(core.CodeInternal, "Couldn't rename the note").WithCause(err)
	}
	n.moveHistory(src, dst)
	info, err := os.Stat(fdst)
	if err != nil {
		return RenameResult{}, err
	}
	content, _, _ := readNote(fdst)
	e := entryFor(dst, content, mtimeMs(info), info.Size())
	if err := n.cfg.Store.ApplyNotes(ctx, []Entry{e}, []string{src}); err != nil {
		return RenameResult{}, err
	}
	n.noteFolder(path.Dir(dst))
	changed := []string{dst}
	// Rewrite links: bare-name links get the new name, path links the new path.
	oldName, oldPath := NormTarget(Stem(src)), NormTarget(src)
	newName, newPath := Stem(dst), strings.TrimSuffix(dst, ".md")
	updated := 0
	for _, s := range sources {
		sp := s
		if sp == src {
			sp = dst
		}
		sfull, err := n.abs(sp)
		if err != nil {
			continue
		}
		text, sinfo, err := readNote(sfull)
		if err != nil {
			continue
		}
		out, cnt := RewriteLinks(text, func(target string) (string, bool) {
			nt := NormTarget(target)
			switch {
			case nt == oldPath && strings.Contains(nt, "/"):
				return newPath, true
			case nt == oldName && Stem(src) != Stem(dst):
				return newName, true
			}
			return "", false
		})
		if cnt == 0 {
			continue
		}
		n.snapshot(sp, []byte(text), false)
		if err := n.writeAtomic(sfull, []byte(out)); err != nil {
			continue
		}
		if sinfo, err = os.Stat(sfull); err == nil {
			_ = n.cfg.Store.ApplyNotes(ctx, []Entry{entryFor(sp, out, mtimeMs(sinfo), sinfo.Size())}, nil)
		}
		updated++
		changed = append(changed, sp)
	}
	n.emit(changed, []string{src})
	return RenameResult{Path: dst, Updated: updated}, nil
}

// moveHistory carries a note's kept versions to its new name.
func (n *Notebook) moveHistory(src, dst string) {
	if n.cfg.HistoryDir == "" {
		return
	}
	from := n.historyDirOf(src)
	if _, err := os.Stat(from); err != nil {
		return
	}
	to := n.historyDirOf(dst)
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return
	}
	_ = os.Rename(from, to)
}

// Trash moves a note to the OS trash and drops it from the index.
func (n *Notebook) Trash(rel string) error {
	p, err := CleanPath(rel)
	if err != nil {
		return err
	}
	full, err := n.abs(p)
	if err != nil {
		return err
	}
	if info, err := os.Lstat(full); err != nil || info.Mode()&fs.ModeSymlink != 0 || info.IsDir() {
		return core.Errorf(core.CodeNotFound, "That note doesn't exist")
	}
	if n.cfg.Trash == nil || !n.cfg.Trash.Available() {
		return core.Errorf(core.CodeInternal, "Moving notes to the Trash isn't available here").WithCause(trash.ErrUnavailable)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if errs := n.cfg.Trash.Trash([]string{full}); len(errs) > 0 && errs[0] != nil {
		return core.Errorf(core.CodeInternal, "Couldn't move the note to the Trash").WithCause(errs[0])
	}
	if err := n.cfg.Store.ApplyNotes(context.Background(), nil, []string{p}); err != nil {
		return err
	}
	n.emit(nil, []string{p})
	return nil
}

// List is the tree's data: every note from the index, and the folders.
func (n *Notebook) List() (Listing, error) {
	rows, err := n.cfg.Store.Notes(context.Background())
	if err != nil {
		return Listing{}, err
	}
	set := map[string]bool{}
	n.fmu.Lock()
	for f := range n.folders {
		set[f] = true
	}
	n.fmu.Unlock()
	for _, r := range rows {
		for d := path.Dir(r.Path); d != "." && d != ""; d = path.Dir(d) {
			set[d] = true
		}
	}
	folders := make([]string, 0, len(set))
	for f := range set {
		folders = append(folders, f)
	}
	sort.Strings(folders)
	return Listing{Notes: rows, Folders: folders}, nil
}

// Rescan brings the index in line with the folder: new and edited files are
// read and parsed, vanished ones removed. It returns what changed.
func (n *Notebook) Rescan(ctx context.Context) (Changed, error) {
	ch := Changed{Paths: []string{}, Removed: []string{}}
	root := n.root()
	known, err := n.cfg.Store.Notes(ctx)
	if err != nil {
		return ch, err
	}
	byPath := make(map[string]Row, len(known))
	for _, r := range known {
		byPath[r.Path] = r
	}
	type seenFile struct {
		rel         string
		mtime, size int64
	}
	var todo []seenFile
	seen := make(map[string]bool, len(known))
	folders := map[string]bool{}
	if _, err := os.Stat(root); err == nil {
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || ctx.Err() != nil {
				return fs.SkipDir
			}
			if p == root {
				return nil
			}
			if d.Type()&fs.ModeSymlink != 0 || strings.HasPrefix(d.Name(), ".") {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return nil
			}
			rel = toSlash(rel)
			if d.IsDir() {
				folders[rel] = true
				return nil
			}
			if !strings.EqualFold(path.Ext(rel), ".md") {
				return nil
			}
			info, err := d.Info()
			if err != nil || info.Size() > MaxNoteBytes {
				return nil
			}
			seen[rel] = true
			if r, ok := byPath[rel]; !ok || r.MTime != mtimeMs(info) || r.Size != info.Size() {
				todo = append(todo, seenFile{rel, mtimeMs(info), info.Size()})
			}
			return nil
		})
	}
	if ctx.Err() != nil {
		return ch, ctx.Err()
	}
	var remove []string
	for p := range byPath {
		if !seen[p] {
			remove = append(remove, p)
		}
	}
	sort.Strings(remove)
	entries := make([]Entry, len(todo))
	ok := make([]bool, len(todo))
	_ = par.ForEach(ctx, len(todo), 16, func(_ context.Context, i int) error {
		b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(todo[i].rel)))
		if err != nil {
			return nil
		}
		entries[i] = entryFor(todo[i].rel, strings.ToValidUTF8(string(b), "�"), todo[i].mtime, todo[i].size)
		ok[i] = true
		return nil
	})
	n.mu.Lock()
	defer n.mu.Unlock()
	var upsert []Entry
	for i, e := range entries {
		if !ok[i] {
			continue
		}
		// A save that landed after the walk wins: skip files that moved on.
		if info, err := os.Stat(filepath.Join(root, filepath.FromSlash(e.Path))); err != nil || mtimeMs(info) != e.MTime {
			continue
		}
		upsert = append(upsert, e)
		ch.Paths = append(ch.Paths, e.Path)
	}
	// Don't remove what a concurrent Save added after our snapshot of the index.
	var gone []string
	for _, p := range remove {
		if _, err := os.Lstat(filepath.Join(root, filepath.FromSlash(p))); errors.Is(err, fs.ErrNotExist) {
			gone = append(gone, p)
		}
	}
	if err := n.cfg.Store.ApplyNotes(ctx, upsert, gone); err != nil {
		return ch, err
	}
	ch.Removed = append(ch.Removed, gone...)
	n.fmu.Lock()
	n.folders = folders
	n.fmu.Unlock()
	if len(ch.Paths) > 0 || len(ch.Removed) > 0 {
		n.cfg.Emit.Emit(EventChanged, ch)
	}
	return ch, nil
}

// Hold keeps the folder watcher running for 30 seconds more; Notebook and
// Atlas call it every 10 s while a window is open. The first call rescans.
func (n *Notebook) Hold() {
	n.holdUntil.Store(n.now().Add(30 * time.Second).UnixMilli())
	n.pruned.Do(func() { go n.PruneHistory() })
	if !n.polling.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer n.polling.Store(false)
		t := time.NewTicker(2 * time.Second)
		defer t.Stop()
		for {
			_, _ = n.Rescan(context.Background()) // an error just means the next tick tries again
			<-t.C
			if n.now().UnixMilli() > n.holdUntil.Load() {
				return
			}
		}
	}()
}

// SearchTitles finds notes by title or path, for [[ autocomplete.
func (n *Notebook) SearchTitles(q string, limit int) ([]Row, error) {
	return n.cfg.Store.SearchNotes(context.Background(), q, limit)
}

// Headings lists a note's headings (for [[note# autocomplete).
func (n *Notebook) Headings(rel string) ([]string, error) {
	d, err := n.Open(rel)
	if err != nil {
		return nil, err
	}
	return Parse(d.Path, d.Content).Headings, nil
}

// Tags lists every tag with its count.
func (n *Notebook) Tags() ([]TagCount, error) { return n.cfg.Store.Tags(context.Background()) }

// NotesWithTag lists the notes carrying a tag.
func (n *Notebook) NotesWithTag(tag string) ([]Row, error) {
	return n.cfg.Store.NotesWithTag(context.Background(), strings.TrimPrefix(tag, "#"))
}

// ResolveLink finds the note a [[target]] means (a path or a bare name).
func (n *Notebook) ResolveLink(target string) (Row, bool, error) {
	nt := NormTarget(target)
	if nt == "" {
		return Row{}, false, nil
	}
	rows, err := n.cfg.Store.SearchNotes(context.Background(), path.Base(nt), 200)
	if err != nil {
		return Row{}, false, err
	}
	var best Row
	found := false
	for _, r := range rows {
		if NormTarget(r.Path) == nt || (!strings.Contains(nt, "/") && NormTarget(Stem(r.Path)) == nt) {
			if !found || len(r.Path) < len(best.Path) {
				best, found = r, true
			}
		}
	}
	return best, found, nil
}
