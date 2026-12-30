package overprint

import (
	"cmp"
	"path/filepath"
	"slices"
	"strings"
	"unicode"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/names"
)

// Multitrack exports. A DAW that exports every mixer track ("Split mixer
// tracks", "Export all individual tracks") writes one file per track, all of
// them exactly as long as the song, named "<project>_<track>.wav" or just
// "<track>.wav". Nothing in those names says "stem", so by name each would be
// a song of its own, and a print of forty one-file songs plays one or two of
// them at a time. Files of one folder that are exactly as long as each other
// are one song.

const (
	// sessionMin files make a multitrack export; fewer are left to their names.
	sessionMin = 3
	// sessionSlack is how far apart, in seconds, the lengths of one export's
	// files may be. A DAW writes them to the sample.
	sessionSlack = 0.05
	// sessionSec: shorter files are loops or hits, not a song's tracks.
	sessionSec = 30
)

// fileLength is a file's length in seconds from its header (0 = unknown).
var fileLength = func(path string) float64 {
	if s, _, ok := wav.Length(path); ok {
		return s
	}
	return 0
}

// session is the files of one multitrack export.
type session struct {
	title string
	paths []string
	roles map[string]arrange.Role
}

// sessions finds the multitrack exports among files being added. Stems
// Toolbox split, and files whose names already say one song, are left out.
func sessions(paths []string, origin Origin) []session {
	type file struct {
		path string
		sec  float64
	}
	byDir := map[string][]file{}
	var dirs []string
	for _, p := range paths {
		if p == "" || origin(p) != "" {
			continue
		}
		sec := fileLength(p)
		if sec < sessionSec {
			continue
		}
		d := filepath.Dir(p)
		if _, ok := byDir[d]; !ok {
			dirs = append(dirs, d)
		}
		byDir[d] = append(byDir[d], file{p, sec})
	}
	var out []session
	for _, d := range dirs {
		files := byDir[d]
		slices.SortStableFunc(files, func(a, b file) int { return cmp.Compare(a.sec, b.sec) })
		for i := 0; i < len(files); {
			j := i + 1
			for j < len(files) && files[j].sec-files[i].sec <= sessionSlack {
				j++
			}
			if j-i >= sessionMin {
				run := make([]string, 0, j-i)
				for _, f := range files[i:j] {
					run = append(run, f.path)
				}
				slices.SortFunc(run, strings.Compare)
				if s, ok := sessionOf(d, run); ok {
					out = append(out, s)
				}
			}
			i = j
		}
	}
	return out
}

// sessionOf names an export's song and its tracks. Files whose names already
// make one song (a splitter's "Song (Drums)", …) are not an export.
func sessionOf(dir string, paths []string) (session, bool) {
	// read by the file names alone: a folder known as one song's says nothing
	// about its tracks
	titles, parts := map[string]bool{}, 0
	for _, p := range paths {
		n := names.Split(filepath.Base(p))
		titles[strings.ToLower(n.Title)] = true
		if n.Part != "" {
			parts++
		}
	}
	if len(titles) == 1 || parts == len(paths) {
		return session{}, false
	}
	stems := make([]string, len(paths))
	for i, p := range paths {
		stems[i] = baseStem(p)
	}
	// a file named as every other one begins is the export's mix
	whole := map[int]bool{}
	var rest []string
	for i, x := range stems {
		all := true
		for j, y := range stems {
			all = all && (i == j || len(y) > len(x) && strings.EqualFold(y[:len(x)], x))
		}
		if all {
			whole[i] = true
		} else {
			rest = append(rest, x)
		}
	}
	prefix := commonPrefix(rest)
	s := session{title: cleanTitle(prefix), paths: paths, roles: map[string]arrange.Role{}}
	if s.title == "" {
		s.title = names.Folder(dir)
	}
	if s.title == "" {
		s.title = "Untitled"
	}
	for i, p := range paths {
		if whole[i] {
			s.roles[p] = arrange.RoleFullMix
			continue
		}
		part := cleanTitle(stems[i][len(prefix):])
		if part == "" {
			part = stems[i]
		}
		s.roles[p] = trackRole(part)
	}
	return s, true
}

// commonPrefix is what every name starts with, cut back to a separator so no
// word is split ("Song_Kick", "Song_Keys" share "Song_", not "Song_K").
func commonPrefix(list []string) string {
	if len(list) == 0 {
		return ""
	}
	p := list[0]
	for _, s := range list[1:] {
		n := 0
		for n < len(p) && n < len(s) && unicode.ToLower(rune(p[n])) == unicode.ToLower(rune(s[n])) {
			n++
		}
		p = p[:n]
	}
	cut := strings.LastIndexAny(p, "_- .")
	if cut < 0 {
		return ""
	}
	return p[:cut+1]
}

// cleanTitle is a name with its separators made spaces.
func cleanTitle(s string) string {
	s = strings.Map(func(r rune) rune {
		if r == '_' {
			return ' '
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	s = strings.Trim(s, " -.")
	if !strings.ContainsFunc(s, unicode.IsLetter) {
		return ""
	}
	return s
}

// trackWords say what a mixer track plays, checked in this order: a vocal FX
// track is a voice, a drum fill is drums. A word counts at the start of a word
// of the name ("Hihatloop" is a hi-hat, "Reverse" isn't a verse).
var trackWords = []struct {
	role  arrange.Role
	words []string
}{
	{arrange.RoleFullMix, []string{"master", "mixdown", "full mix", "bounce"}},
	{arrange.RoleBackingVocal, []string{"backing", "harmon", "adlib", "ad lib", "bvox", "bgv", "choir"}},
	{arrange.RoleLeadVocal, []string{"vocal", "vox", "voice", "acapella", "acappella", "sing", "rap", "verse", "hook"}},
	{arrange.RoleFX, []string{"fx", "sfx", "impact", "sweep", "upsweep", "downsweep", "riser", "uplift", "downlift", "whoosh", "swoosh", "reverse", "noise", "transition"}},
	{arrange.RoleBass, []string{"808", "bass", "sub"}},
	{arrange.RoleDrums, []string{"drum", "kick", "snare", "hihat", "hi hat", "hat", "hats", "clap", "perc", "shaker", "tamb", "cymbal", "ride", "crash", "tom", "toms", "rim", "snap", "amen", "break", "fill", "groove", "top loop", "bongo", "conga"}},
	{arrange.RoleTexture, []string{"pad", "atmos", "ambien", "texture", "drone", "room"}},
	{arrange.RoleLead, []string{"lead", "melody", "arp", "pluck", "bell", "flute", "whistle"}},
	{arrange.RoleMusic, []string{"chord", "keys", "piano", "guitar", "synth", "string", "organ", "rhodes", "sample", "loop"}},
}

// trackRole reads what a mixer track plays from its name ("Insert 3" says
// nothing: it is music).
func trackRole(part string) arrange.Role {
	words := strings.FieldsFunc(strings.ToLower(part), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	joined := " " + strings.Join(words, " ")
	for _, w := range trackWords {
		for _, word := range w.words {
			if strings.Contains(word, " ") {
				if strings.Contains(joined, " "+word) {
					return w.role
				}
				continue
			}
			for _, x := range words {
				if strings.HasPrefix(x, word) {
					return w.role
				}
			}
		}
	}
	return arrange.RoleMusic
}
