package flipbook

import (
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func isCode(err error, code core.ErrorCode) bool {
	var ae *core.AppError
	return errors.As(err, &ae) && ae.Code == code
}

func exists(p string) bool { _, err := os.Stat(p); return err == nil }

func TestInksRoundTripAndDelete(t *testing.T) {
	m, id, _, dir := testProject(t)
	raw := inkBytes(t, 64, 64, map[[2]int]byte{{3, 4}: 2, {10, 10}: 16})
	if err := m.writeInks(bg(), id, map[string]string{"aaaaaaa1/a": b64(raw), "aaaaaaa2/c": b64(raw)}); err != nil {
		t.Fatal(err)
	}
	got, err := m.readInks(bg(), id, []string{"aaaaaaa1/a", "aaaaaaa2/c", "aaaaaaa3/b"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got["aaaaaaa1/a"] != b64(raw) {
		t.Fatalf("got %d inks", len(got))
	}
	// "" deletes; deleting something absent is fine.
	if err := m.writeInks(bg(), id, map[string]string{"aaaaaaa1/a": "", "aaaaaaa3/b": ""}); err != nil {
		t.Fatal(err)
	}
	if exists(filepath.Join(dir, "frames", "aaaaaaa1", "a.ink")) {
		t.Error("ink not deleted")
	}
	// No temp files are left behind by atomic writes.
	entries, _ := os.ReadDir(filepath.Join(dir, "frames", "aaaaaaa2"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".tmp-") {
			t.Errorf("leftover %s", e.Name())
		}
	}
}

func TestSaveInksRefusals(t *testing.T) {
	m, id, _, _ := testProject(t)
	good := b64(inkBytes(t, 64, 64, nil))
	wrongSize := b64(inkBytes(t, 32, 32, nil))
	cases := map[string]map[string]string{
		"bad key":      {"nope": good},
		"bad frame id": {"../../x/a": good},
		"bad layer":    {"aaaaaaa1/z": good},
		"not base64":   {"aaaaaaa1/a": "%%%"},
		"not an ink":   {"aaaaaaa1/a": b64([]byte("hello world, not ink"))},
		"wrong size":   {"aaaaaaa1/a": wrongSize},
	}
	for name, in := range cases {
		if err := m.writeInks(bg(), id, in); !isCode(err, core.CodeValidation) {
			t.Errorf("%s: %v", name, err)
		}
	}
	tooMany := map[string]string{}
	for i := 0; i < 257; i++ {
		tooMany["aaaaaaa1/a"+string(rune('a'+i%26))+string(rune('a'+i/26))] = good
	}
	if err := m.writeInks(bg(), id, tooMany); !isCode(err, core.CodeValidation) {
		t.Errorf("257 keys: %v", err)
	}
	if err := m.writeInks(bg(), "nope", map[string]string{"aaaaaaa1/a": good}); !isCode(err, core.CodeNotFound) {
		t.Errorf("unknown project: %v", err)
	}
	if err := m.writeInks(bg(), "../x", map[string]string{"aaaaaaa1/a": good}); !isCode(err, core.CodeNotFound) {
		t.Errorf("path id: %v", err)
	}
	if _, err := m.readInks(bg(), id, make([]string, 257)); !isCode(err, core.CodeValidation) {
		t.Errorf("257 reads: %v", err)
	}
}

func TestSaveInksByteCap(t *testing.T) {
	m, id, _, _ := testProject(t)
	big := b64(make([]byte, 9<<20))
	if err := m.writeInks(bg(), id, map[string]string{"aaaaaaa1/a": big}); !isCode(err, core.CodeValidation) {
		t.Errorf("over 8 MiB: %v", err)
	}
}

func TestCorruptInkIsSetAside(t *testing.T) {
	m, id, _, dir := testProject(t)
	p := filepath.Join(dir, "frames", "aaaaaaa1", "a.ink")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("INK1garbage"), 0o644); err != nil {
		t.Fatal(err)
	}
	// A readable one next to it.
	saveInk(t, m, id, "aaaaaaa1", "b", inkBytes(t, 64, 64, nil))
	got, err := m.readInks(bg(), id, []string{"aaaaaaa1/a", "aaaaaaa1/b"})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got["aaaaaaa1/a"]; ok || len(got) != 1 {
		t.Fatalf("got %v", got)
	}
	if exists(p) || !exists(p+".bad") {
		t.Error("the damaged drawing should be renamed to .ink.bad")
	}
	bad, _ := m.badInks(bg(), id)
	if len(bad) != 1 || bad[0] != "aaaaaaa1/a" {
		t.Errorf("badInks %v", bad)
	}
	if err := m.clearBadInks(bg(), id); err != nil {
		t.Fatal(err)
	}
	if exists(p + ".bad") {
		t.Error("Clear them should delete it")
	}
}

func TestSaveDocKeepsFilesAndSize(t *testing.T) {
	m, id, doc, dir := testProject(t)
	saveInk(t, m, id, "aaaaaaa1", "a", inkBytes(t, 64, 64, nil))
	// A document that no longer lists the frame still keeps its file (undo).
	doc.Frames = doc.Frames[1:]
	if err := m.saveDoc(bg(), id, "Test book", doc); err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(dir, "frames", "aaaaaaa1", "a.ink")) {
		t.Fatal("SaveDoc deleted a file")
	}
	// The size can't change.
	doc.Width = 128
	if err := m.saveDoc(bg(), id, "x", doc); !isCode(err, core.CodeValidation) {
		t.Errorf("resize: %v", err)
	}
	doc.Width = 64
	doc.FPS = 7
	if err := m.saveDoc(bg(), id, "x", doc); !isCode(err, core.CodeValidation) {
		t.Errorf("bad fps: %v", err)
	}
}

// Compact keeps what the document references and deletes the rest, only
// inside the project, and never follows links or touches odd names.
func TestCompact(t *testing.T) {
	m, _, doc, dir := testProject(t)
	touch := func(rel string) string {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	_ = os.MkdirAll(dir, 0o755)
	outside := filepath.Join(filepath.Dir(dir), "keepme.txt")
	if err := os.WriteFile(outside, []byte("precious"), 0o644); err != nil {
		t.Fatal(err)
	}
	doc.Frames[0].Photo = "pppppp01"
	doc.Frames[1].Guide = "pppppp02"
	doc.Sounds = []FlipSound{{ID: "ssssss01", Name: "s", Kind: SoundKit, KitID: "k", DurationMs: 100}}
	doc.Music = &FlipMusic{File: "music/song.mp3", Name: "song", DurationMs: 1000}
	keep := []string{
		"frames/aaaaaaa1/a.ink", "frames/aaaaaaa2/b.ink", "photos/pppppp01.jpg", "photos/pppppp02.jpg",
		"sounds/ssssss01.wav", "music/song.mp3", "thumb.jpg", "reel.jpg",
		"frames/not-an-id/a.ink",           // odd names are left alone
		"frames/aaaaaaa1/a.ink.bad",        // set-aside drawings stay
		"photos/readme.txt", "extra/x.bin", // not ours: left alone
	}
	drop := []string{"frames/zzzzzzz9/a.ink", "frames/zzzzzzz9/c.ink", "photos/pppppp99.jpg", "sounds/ssssss99.wav", "music/old.mp3"}
	for _, f := range append(append([]string{}, keep...), drop...) {
		touch(f)
	}
	// A link to a folder outside must not be followed or deleted through.
	if err := os.Symlink(filepath.Dir(dir), filepath.Join(dir, "frames", "bbbbbbb1")); err == nil {
		defer os.Remove(filepath.Join(dir, "frames", "bbbbbbb1"))
	}
	if err := m.compact(dir, doc, 0); err != nil {
		t.Fatal(err)
	}
	for _, f := range keep {
		if !exists(filepath.Join(dir, filepath.FromSlash(f))) {
			t.Errorf("deleted %s", f)
		}
	}
	for _, f := range drop {
		if exists(filepath.Join(dir, filepath.FromSlash(f))) {
			t.Errorf("kept %s", f)
		}
	}
	if !exists(outside) {
		t.Error("deleted a file outside the project")
	}
	if exists(filepath.Join(dir, "frames", "zzzzzzz9")) {
		t.Error("unreferenced frame folder kept")
	}
}

func TestCompactGraceKeepsFreshFiles(t *testing.T) {
	m, _, doc, dir := testProject(t)
	fresh := filepath.Join(dir, "photos", "pppppp01.jpg")
	old := filepath.Join(dir, "photos", "pppppp02.jpg")
	_ = os.MkdirAll(filepath.Dir(fresh), 0o755)
	for _, p := range []string{fresh, old} {
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().Add(-time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	if err := m.compact(dir, doc, loadGrace); err != nil {
		t.Fatal(err)
	}
	if !exists(fresh) || exists(old) {
		t.Errorf("fresh kept=%v old kept=%v", exists(fresh), exists(old))
	}
}

func TestOpenCompacts(t *testing.T) {
	m, id, _, dir := testProject(t)
	stale := filepath.Join(dir, "frames", "zzzzzzz9", "a.ink")
	_ = os.MkdirAll(filepath.Dir(stale), 0o755)
	_ = os.WriteFile(stale, []byte("x"), 0o644)
	past := time.Now().Add(-time.Hour)
	_ = os.Chtimes(filepath.Dir(stale), past, past)
	doc, err := m.open(bg(), id)
	if err != nil || len(doc.Frames) != 3 {
		t.Fatalf("%v %+v", err, doc)
	}
	if exists(filepath.Dir(stale)) {
		t.Error("Load didn't compact")
	}
}

func TestThumbsAndPhotos(t *testing.T) {
	m, id, _, dir := testProject(t)
	jpg := func(w, h int) string {
		p := filepath.Join(t.TempDir(), "x.jpg")
		writeJPEG(t, p, w, h, color.RGBA{200, 10, 10, 255}, 1)
		raw, _ := os.ReadFile(p)
		return "data:image/jpeg;base64," + b64(raw)
	}
	if err := m.saveThumbs(bg(), id, jpg(64, 64), jpg(160, 40)); err != nil {
		t.Fatal(err)
	}
	if !exists(filepath.Join(dir, "thumb.jpg")) || !exists(filepath.Join(dir, "reel.jpg")) {
		t.Error("thumbs not written")
	}
	if err := m.saveThumbs(bg(), id, jpg(600, 600), ""); !isCode(err, core.CodeValidation) {
		t.Errorf("oversize thumb: %v", err)
	}
	if err := m.saveThumbs(bg(), id, "data:image/png;base64,AAAA", ""); !isCode(err, core.CodeValidation) {
		t.Errorf("png thumb: %v", err)
	}
	pid, err := m.savePhoto(bg(), id, jpg(64, 64))
	if err != nil || !ValidID(pid) || !exists(filepath.Join(dir, "photos", pid+".jpg")) {
		t.Fatalf("photo %q %v", pid, err)
	}
	if _, err := m.savePhoto(bg(), id, jpg(64, 32)); !isCode(err, core.CodeValidation) {
		t.Errorf("wrong size photo: %v", err)
	}
	if _, err := m.savePhoto(bg(), id, "data:image/jpeg;base64,"+b64([]byte("not a jpeg"))); !isCode(err, core.CodeValidation) {
		t.Errorf("bad jpeg: %v", err)
	}
	u, err := m.photoURL(bg(), id, pid)
	if err != nil || !strings.HasSuffix(u, pid+".jpg") {
		t.Errorf("photoURL %q %v", u, err)
	}
	if _, err := m.photoURL(bg(), id, "pppppp77"); !isCode(err, core.CodeNotFound) {
		t.Errorf("missing photo: %v", err)
	}
	if _, err := m.photoURL(bg(), id, "../../etc"); !isCode(err, core.CodeNotFound) {
		t.Errorf("path photo: %v", err)
	}
}

func TestSoundsAndWAV(t *testing.T) {
	m, id, _, dir := testProject(t)
	s, err := m.saveSound(bg(), id, "  Boing\t! ", SoundKit, "boing", "ignored", b64(wavBytes(1, 500)))
	if err != nil {
		t.Fatal(err)
	}
	if s.Name != "Boing!" || s.DurationMs != 500 || s.Source != "" || !exists(filepath.Join(dir, "sounds", s.ID+".wav")) {
		t.Fatalf("%+v", s)
	}
	imp, err := m.saveSound(bg(), id, "x", SoundImported, "", "C:/a/b.wav", b64(wavBytes(2, 100)))
	if err != nil || imp.Source != "C:/a/b.wav" {
		t.Fatalf("%+v %v", imp, err)
	}
	if u, err := m.soundURL(bg(), id, s.ID); err != nil || !strings.HasSuffix(u, s.ID+".wav") {
		t.Errorf("soundURL %q %v", u, err)
	}
	bad := map[string][]byte{
		"not riff":   []byte("hello hello hello hello"),
		"44.1k":      withRate(wavBytes(1, 100), 44100),
		"too long":   wavBytes(1, 61000),
		"8 bit":      with8Bit(wavBytes(1, 100)),
		"truncated":  wavBytes(1, 100)[:30],
		"no data":    wavBytes(1, 100)[:36],
		"fmt/ 6 chn": withChannels(wavBytes(1, 100), 6),
	}
	for name, b := range bad {
		if _, err := m.saveSound(bg(), id, "x", SoundRecorded, "", "", b64(b)); !isCode(err, core.CodeValidation) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, err := m.saveSound(bg(), id, "x", "weird", "", "", b64(wavBytes(1, 10))); !isCode(err, core.CodeValidation) {
		t.Errorf("kind: %v", err)
	}
	if _, err := m.saveSound(bg(), id, "x", SoundKit, "", "", b64(wavBytes(1, 10))); !isCode(err, core.CodeValidation) {
		t.Errorf("kit without id: %v", err)
	}
	if _, err := m.saveSound(bg(), id, "x", SoundRecorded, "", "", b64(make([]byte, 17<<20))); !isCode(err, core.CodeValidation) {
		t.Errorf("over 16 MiB: %v", err)
	}
}

func withRate(b []byte, r uint32) []byte {
	b = append([]byte(nil), b...)
	b[24], b[25], b[26], b[27] = byte(r), byte(r>>8), byte(r>>16), byte(r>>24)
	return b
}
func with8Bit(b []byte) []byte { b = append([]byte(nil), b...); b[34] = 8; return b }
func withChannels(b []byte, n int) []byte {
	b = append([]byte(nil), b...)
	b[22] = byte(n)
	return b
}

func TestSetMusic(t *testing.T) {
	m, id, _, dir := testProject(t)
	src := filepath.Join(t.TempDir(), "My Song (v2).wav")
	if err := os.WriteFile(src, wavBytes(2, 3000), 0o644); err != nil {
		t.Fatal(err)
	}
	before := fileHash(t, src)
	mu, err := m.setMusic(bg(), id, src)
	if err != nil {
		t.Fatal(err)
	}
	if mu.DurationMs != 3000 || !validMusicFile(mu.File) || mu.Source != src || mu.Name != "My Song (v2)" {
		t.Fatalf("%+v", mu)
	}
	if !exists(filepath.Join(dir, filepath.FromSlash(mu.File))) {
		t.Error("not copied")
	}
	if fileHash(t, src) != before {
		t.Error("the input was modified")
	}
	// A second song replaces the first copy.
	src2 := filepath.Join(t.TempDir(), "two.wav")
	_ = os.WriteFile(src2, wavBytes(1, 500), 0o644)
	mu2, err := m.setMusic(bg(), id, src2)
	if err != nil || exists(filepath.Join(dir, filepath.FromSlash(mu.File))) || !exists(filepath.Join(dir, filepath.FromSlash(mu2.File))) {
		t.Fatalf("replace: %+v %v", mu2, err)
	}
	// Refusals: wrong type, over 10 minutes, missing, no way to read a length.
	txt := filepath.Join(t.TempDir(), "a.txt")
	_ = os.WriteFile(txt, []byte("x"), 0o644)
	if _, err := m.setMusic(bg(), id, txt); !isCode(err, core.CodeValidation) {
		t.Errorf("txt: %v", err)
	}
	long := filepath.Join(t.TempDir(), "long.wav")
	lw := wavBytes(1, 100)
	binary.LittleEndian.PutUint32(lw[40:], 601000*96) // the header claims 10 min 1 s...
	_ = os.WriteFile(long, lw, 0o644)
	_ = os.Truncate(long, 44+601000*96) // ...and the file is that long (sparse)
	if _, err := m.setMusic(bg(), id, long); !isCode(err, core.CodeValidation) {
		t.Errorf("11 min: %v", err)
	}
	if _, err := m.setMusic(bg(), id, filepath.Join(t.TempDir(), "gone.wav")); !isCode(err, core.CodeNotFound) {
		t.Errorf("missing: %v", err)
	}
	m4a := filepath.Join(t.TempDir(), "x.m4a")
	_ = os.WriteFile(m4a, []byte("not really"), 0o644)
	if _, err := m.setMusic(bg(), id, m4a); !isCode(err, core.CodeDependencyMissing) {
		t.Errorf("m4a without ffprobe: %v", err)
	}
	if u, err := m.musicURL(bg(), id); !isCode(err, core.CodeNotFound) {
		t.Errorf("music URL before the doc lists it: %q %v", u, err)
	}
}

func TestHeaderDurations(t *testing.T) {
	dir := t.TempDir()
	flac := make([]byte, 64)
	copy(flac, "fLaC")
	// 44100 Hz, 441000 samples = 10 s: rate in 20 bits at byte 18, samples in 36 bits.
	rate, total := 44100, int64(441000)
	flac[18], flac[19], flac[20] = byte(rate>>12), byte(rate>>4), byte(rate<<4)
	flac[21] |= byte(total >> 32 & 0x0f)
	flac[22], flac[23], flac[24], flac[25] = byte(total>>24), byte(total>>16), byte(total>>8), byte(total)
	fp := filepath.Join(dir, "a.flac")
	_ = os.WriteFile(fp, flac, 0o644)
	if ms, err := headerDurationMs(fp, ".flac"); err != nil || ms != 10000 {
		t.Errorf("flac %d %v", ms, err)
	}
	// MP3: a 128 kbit/s MPEG1 layer III frame header, no Xing: size-based.
	mp3 := make([]byte, 160000)
	copy(mp3, []byte{0xff, 0xfb, 0x90, 0x00})
	mp := filepath.Join(dir, "a.mp3")
	_ = os.WriteFile(mp, mp3, 0o644)
	if ms, err := headerDurationMs(mp, ".mp3"); err != nil || ms != 10000 {
		t.Errorf("mp3 %d %v", ms, err)
	}
	if _, err := headerDurationMs(fp, ".ogg"); err == nil {
		t.Error("ogg has no header reader")
	}
}

func TestRenameDuplicateDelete(t *testing.T) {
	m, id, doc, dir := testProject(t)
	saveInk(t, m, id, "aaaaaaa1", "a", inkBytes(t, 64, 64, map[[2]int]byte{{1, 1}: 3}))
	_ = os.WriteFile(filepath.Join(dir, "thumb.jpg"), []byte("thumb"), 0o644)
	_ = os.MkdirAll(filepath.Join(dir, "photos"), 0o755)
	_ = os.WriteFile(filepath.Join(dir, "photos", "pppppp01.jpg"), []byte("photo"), 0o644)
	_ = os.MkdirAll(filepath.Join(dir, "music"), 0o755)
	_ = os.WriteFile(filepath.Join(dir, "music", "song.mp3"), []byte("song"), 0o644)

	if err := m.rename(bg(), id, "  A   new name "); err != nil {
		t.Fatal(err)
	}
	p, _ := m.docs.Load(bg(), id)
	if p.Name != "A new name" {
		t.Errorf("name %q", p.Name)
	}
	back, _ := m.loadDoc(bg(), id)
	if len(back.Frames) != len(doc.Frames) {
		t.Error("rename changed the document")
	}

	cp, err := m.duplicate(bg(), id)
	if err != nil || cp == id {
		t.Fatalf("%q %v", cp, err)
	}
	cdir := m.docs.Dir(cp)
	for _, f := range []string{"thumb.jpg", "frames/aaaaaaa1/a.ink", "photos/pppppp01.jpg", "music/song.mp3"} {
		if !exists(filepath.Join(cdir, filepath.FromSlash(f))) {
			t.Errorf("copy lacks %s", f)
		}
	}
	got, err := m.readInks(bg(), cp, []string{"aaaaaaa1/a"})
	if err != nil || len(got) != 1 {
		t.Errorf("copy inks %v %v", got, err)
	}
	if err := m.deleteProject(bg(), id); err != nil {
		t.Fatal(err)
	}
	if exists(dir) {
		t.Error("folder remains")
	}
	if !exists(filepath.Join(cdir, "frames", "aaaaaaa1", "a.ink")) {
		t.Error("deleting the original touched the copy")
	}
	if err := m.rename(bg(), "../x", "n"); !isCode(err, core.CodeNotFound) {
		t.Errorf("bad id: %v", err)
	}
}

func TestStamps(t *testing.T) {
	m, _ := testModule(t)
	list, err := m.listStamps()
	if err != nil || len(list) != 0 {
		t.Fatalf("%v %v", list, err)
	}
	s, err := m.saveStamp(UserStamp{Name: " Star ", W: 4, H: 4, Data: b64([]byte{1, 2, 3})})
	if err != nil || !ValidID(s.ID) || s.Name != "Star" {
		t.Fatalf("%+v %v", s, err)
	}
	s.Name = "Big star"
	if _, err := m.saveStamp(s); err != nil {
		t.Fatal(err)
	}
	list, _ = m.listStamps()
	if len(list) != 1 || list[0].Name != "Big star" {
		t.Fatalf("%+v", list)
	}
	if !strings.HasSuffix(filepath.ToSlash(m.stampsPath()), "support/flipbook/stamps.json") {
		t.Errorf("path %s", m.stampsPath())
	}
	bad := []UserStamp{{W: 0, H: 4, Data: "AA=="}, {W: 257, H: 4, Data: "AA=="}, {W: 4, H: 4, Data: ""}, {W: 4, H: 4, Data: "%%"}}
	for _, b := range bad {
		if _, err := m.saveStamp(b); !isCode(err, core.CodeValidation) {
			t.Errorf("%+v: %v", b, err)
		}
	}
	if err := m.deleteStamp(s.ID); err != nil {
		t.Fatal(err)
	}
	if list, _ = m.listStamps(); len(list) != 0 {
		t.Errorf("not deleted: %v", list)
	}
	// 200 at most.
	full := make([]UserStamp, MaxUserStamps)
	for i := range full {
		full[i] = UserStamp{ID: NewID(), Name: "s", W: 2, H: 2, Data: "AAAA"}
	}
	if err := m.writeStamps(full); err != nil {
		t.Fatal(err)
	}
	if _, err := m.saveStamp(UserStamp{W: 2, H: 2, Data: "AAAA"}); !isCode(err, core.CodeValidation) {
		t.Errorf("201st: %v", err)
	}
	// A damaged file is set aside, not silently lost.
	_ = os.WriteFile(m.stampsPath(), []byte("{nope"), 0o644)
	if list, err = m.listStamps(); err != nil || len(list) != 0 || !exists(m.stampsPath()+".bad") {
		t.Errorf("damaged: %v %v", list, err)
	}
}

func TestProjectBytesAndService(t *testing.T) {
	m, id, _, dir := testProject(t)
	_ = os.MkdirAll(dir, 0o755)
	_ = os.WriteFile(filepath.Join(dir, "a.bin"), make([]byte, 1000), 0o644)
	n, err := m.projectBytes(bg(), id)
	if err != nil || n < 1000 {
		t.Errorf("%d %v", n, err)
	}
	s := NewService(nil, m)
	if s.LargeProjectBytes() != 1610612736 {
		t.Errorf("large %d", s.LargeProjectBytes())
	}
	if _, err := s.Export(id, DefaultExportOptions()); err == nil {
		t.Error("export without a job manager should fail cleanly")
	}
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	_ = img
}
