package overprint

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/handshake"
)

// Threads: the places two songs already know each other, and what can be done
// with one.

// Sung is one song's singing and whether its words are known.
type Sung struct {
	Group string `json:"group"`
	Path  string `json:"path"`
	Heard bool   `json:"heard"` // its words are known
}

// Threads are the sheet's handshakes and what's left to listen for.
type Threads struct {
	Doc   Document `json:"doc"` // with Handshakes filled
	Words []Sung   `json:"words"`
	// Cost says what listening for the missing words would take ("" = nothing).
	Cost string `json:"cost"`
}

// voiceOf is the file a song's words are read from: a voice if there is one.
func voiceOf(g SongGroup) (Track, bool) {
	var whole Track
	found := false
	for _, t := range g.Tracks {
		switch t.Role {
		case arrange.RoleLeadVocal:
			return t, true
		case arrange.RoleBackingVocal:
			whole, found = t, true
		case arrange.RoleFullMix:
			if !found {
				whole, found = t, true
			}
		}
	}
	return whole, found
}

// hearing is the sheet's songs as the finder wants them.
func (s *Service) hearing(doc Document, words func(string) []arrange.Word) []handshake.Song {
	var out []handshake.Song
	for _, g := range UsableGroups(doc, s.m.look) {
		song := handshake.Song{ID: g.ID, Name: g.Name}
		for _, t := range g.Tracks {
			tr := s.m.look(t.Path)
			if tr == nil || tr.Silent {
				continue
			}
			song.Parts = append(song.Parts, handshake.Part{Role: t.Role, Track: tr, Grid: trackGrid(g, t)})
		}
		if t, ok := voiceOf(g); ok {
			if w := words(t.Path); len(w) > 0 {
				song.Words, song.WordsGrid = w, trackGrid(g, t)
			}
		}
		if len(song.Parts) > 0 {
			out = append(out, song)
		}
	}
	return out
}

func threadID(f handshake.Found) string {
	sum := sha1.Sum([]byte(f.Key()))
	return "h" + hex.EncodeToString(sum[:5])
}

// Handshakes finds the threads between the sheet's songs.
func (s *Service) Handshakes(doc Document) Threads {
	words := s.m.words(context.Background())
	found := handshake.Find(s.hearing(doc, words))
	s.judge(found)
	doc.Handshakes = []Handshake{}
	for _, f := range found {
		doc.Handshakes = append(doc.Handshakes, Handshake{ID: threadID(f), Kind: f.Kind, A: f.A, B: f.B, ABar: f.ABar, BBar: f.BBar, Bars: f.Bars, Rarity: f.Rarity, Shift: f.Shift, Why: f.Why})
	}
	out := Threads{Doc: doc, Words: []Sung{}}
	missing := 0
	for _, g := range UsableGroups(doc, s.m.look) {
		if t, ok := voiceOf(g); ok {
			heard := s.read(t.Path)
			if !heard {
				missing++
			}
			out.Words = append(out.Words, Sung{Group: g.ID, Path: t.Path, Heard: heard})
		}
	}
	if missing > 0 {
		songs := "one song"
		if missing > 1 {
			songs = fmt.Sprintf("%d songs", missing)
		}
		out.Cost = fmt.Sprintf("Listen to %s for words. It runs on this computer, takes about as long as the singing, and the first time downloads a 464 MB model.", songs)
	}
	return out
}

// judge lets Local Chat, when it is on, re-rank which lines really answer each
// other. It only reorders the answers; it invents nothing.
func (s *Service) judge(found []handshake.Found) {
	text := s.m.cfg.Text
	var at []int
	for i, f := range found {
		if f.Kind == handshake.Answer {
			at = append(at, i)
		}
	}
	if text == nil || len(at) < 2 {
		return
	}
	if _, err := text.Ready(); err != nil {
		return
	}
	var b strings.Builder
	for n, i := range at {
		fmt.Fprintf(&b, "%d. %s\n", n+1, found[i].Why)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	res, err := text.Complete(ctx, core.CompletionRequest{
		System:     "Each numbered item is a line of one song answering a line of another. Order the numbers from the most convincing reply to the least.",
		Prompt:     b.String(),
		JSONSchema: json.RawMessage(`{"type":"object","properties":{"order":{"type":"array","items":{"type":"integer"}}},"required":["order"]}`),
	})
	if err != nil {
		return
	}
	var got struct {
		Order []int `json:"order"`
	}
	if json.Unmarshal([]byte(res), &got) != nil {
		return
	}
	reorder(found, at, got.Order)
}

// reorder hands the answers' rarities out again in the model's order.
func reorder(found []handshake.Found, at []int, order []int) {
	rar := make([]float64, len(at))
	for n, i := range at {
		rar[n] = found[i].Rarity
	}
	slices.SortFunc(rar, func(a, b float64) int {
		if a > b {
			return -1
		}
		if a < b {
			return 1
		}
		return 0
	})
	seen := map[int]bool{}
	next := 0
	for _, n := range order {
		if n >= 1 && n <= len(at) && !seen[n] {
			seen[n] = true
			found[at[n-1]].Rarity = rar[next]
			next++
		}
	}
	for n, i := range at {
		if !seen[n+1] {
			found[i].Rarity = rar[next]
			next++
		}
	}
	handshake.Rank(found)
}

// HearWords queues Transcribe on every voice whose words aren't known.
func (s *Service) HearWords(doc Document) ([]core.Job, error) {
	var inputs []string
	for _, g := range UsableGroups(doc, s.m.look) {
		if t, ok := voiceOf(g); ok && !s.read(t.Path) {
			inputs = append(inputs, t.Path)
		}
	}
	return s.m.cfg.Work.HearWords(inputs)
}

// read says whether a file's words are known, or known to be none.
func (s *Service) read(path string) bool {
	if len(s.m.words(context.Background())(path)) > 0 {
		return true
	}
	_, done := s.m.cfg.Work.Sung(path)
	return done
}

// SungFile is one voice's words, in milliseconds of its file.
type SungFile struct {
	Path  string         `json:"path"`
	Words []arrange.Word `json:"words"`
	Heard bool           `json:"heard"`
}

// Words are the voices of a sheet with what they sing, as far as it is known.
func (s *Service) Words(doc Document) []SungFile {
	words := s.m.words(context.Background())
	out := []SungFile{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if !isVoice(t.Role) {
				continue
			}
			f := SungFile{Path: t.Path, Words: words(t.Path)}
			if f.Words == nil {
				f.Words = []arrange.Word{}
			}
			f.Heard = len(f.Words) > 0 || s.read(t.Path)
			out = append(out, f)
		}
	}
	return out
}

// ReadVoices queues reading the words of voices nobody has read yet, in the
// order they are given.
func (s *Service) ReadVoices(paths []string) ([]core.Job, error) {
	var inputs []string
	for _, p := range paths {
		if !s.read(p) {
			inputs = append(inputs, p)
		}
	}
	return s.m.cfg.Work.HearWords(inputs)
}

// moment is a tiny print of one handshake: both places at once, so it can be
// heard before anything is built round it.
func moment(doc Document, h Handshake, look Lookup) (Print, error) {
	var a, b SongGroup
	for _, g := range UsableGroups(doc, look) {
		if g.ID == h.A {
			a = g
		}
		if g.ID == h.B {
			b = g
		}
	}
	if a.ID == "" || b.ID == "" {
		return Print{}, core.Errorf(core.CodeNotFound, "That thread is gone")
	}
	sung := func(g SongGroup) bool {
		return slices.ContainsFunc(g.Tracks, func(t Track) bool { return isVoice(t.Role) })
	}
	bpm := tempoFor(doc, []SongGroup{a, b}, map[string]bool{a.ID: sung(a), b.ID: sung(b)}, 0)
	p := Print{ID: "moment-" + h.ID, Name: "A thread", BPM: bpm, Finish: doc.Finish, Seed: 1, Handshake: h.ID,
		Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Locked: []string{}, Shifts: []Shift{{Group: b.ID, Semitones: h.Shift}}, Parents: []string{}}
	fa := warp.Factor(a.Grid.BPM, bpm)
	n := math.Max(2, math.Min(8, math.Ceil(h.Bars*fa)))
	// plays adds the parts of a song of the wanted roles, falling back to its
	// whole mix when it has none of them.
	plays := func(g SongGroup, at, gain float64, from float64, roles ...arrange.Role) {
		f := warp.Factor(g.Grid.BPM, bpm)
		var pick []Track
		for _, t := range g.Tracks {
			if slices.Contains(roles, t.Role) {
				pick = append(pick, t)
			}
		}
		if len(pick) == 0 {
			for _, t := range g.Tracks {
				if t.Role == arrange.RoleFullMix || t.Role == arrange.RoleInstrumental {
					pick = append(pick, t)
					break
				}
			}
		}
		for _, t := range pick {
			if slices.ContainsFunc(p.Blocks, func(x arrange.Block) bool { return x.Source == t.ID && x.Bar == at }) {
				continue
			}
			p.Blocks = append(p.Blocks, arrange.Block{
				ID: fmt.Sprintf("m%d", len(p.Blocks)), Source: t.ID, Bar: at, Bars: n, Offset: math.Max(0, from*f), GainDB: gain,
				Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
			})
		}
		p.Bars = math.Max(p.Bars, at+n)
	}
	const (
		lead    = arrange.RoleLeadVocal
		drum    = arrange.RoleDrums
		bass    = arrange.RoleBass
		harmony = arrange.RoleMusic
		tune    = arrange.RoleLead
	)
	switch h.Kind {
	case handshake.Answer: // the question, then the reply
		plays(a, 0, 0, h.ABar, lead)
		plays(b, n, 0, h.BBar, lead)
		plays(b, 0, -5, h.BBar, drum, bass)
		plays(b, n, -5, h.BBar, drum, bass)
	case handshake.SameWord, handshake.SameBreath:
		plays(a, 0, 0, h.ABar, lead)
		plays(b, 0, -1, h.BBar, lead)
		plays(a, 0, -6, h.ABar, drum, bass)
	case handshake.SameTune:
		plays(a, 0, 0, h.ABar, lead, tune, harmony)
		plays(b, 0, -2, h.BBar, lead, tune, harmony)
		plays(a, 0, -6, h.ABar, drum)
	case handshake.SameWalk:
		plays(a, 0, 0, h.ABar, lead)
		plays(b, 0, -2, h.BBar, bass, harmony)
		plays(a, 0, -4, h.ABar, drum)
	default: // same feet, lock and key: one song's drums under the other's notes
		plays(a, 0, 0, h.ABar, drum)
		plays(b, 0, -1, h.BBar, bass, harmony)
	}
	if len(p.Blocks) == 0 {
		return Print{}, core.ValidationError("There's nothing to hear there", nil)
	}
	return p, nil
}

// Moment lays out the audition of one handshake.
func (s *Service) Moment(doc Document, id string) (Press, error) {
	i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == id })
	if i < 0 {
		return Press{}, core.Errorf(core.CodeNotFound, "That thread is gone")
	}
	p, err := moment(doc, doc.Handshakes[i], s.m.look)
	if err != nil {
		return Press{}, err
	}
	return s.press(doc, p)
}

// PullThread makes a print built round a handshake.
func (s *Service) PullThread(doc Document, id string, seed int64) (Pulled, error) {
	if !slices.ContainsFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == id }) {
		return Pulled{}, core.Errorf(core.CodeNotFound, "That thread is gone")
	}
	p, err := Pull(doc, s.m.look, PrintOptions{Seed: seed, Handshake: id, Words: s.m.words(context.Background())})
	if err != nil {
		return Pulled{}, err
	}
	doc.Prints = append(slices.Clone(doc.Prints), p)
	doc.OpenID = p.ID
	return Pulled{Doc: doc, Print: p}, nil
}
