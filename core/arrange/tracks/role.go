package tracks

import (
	"path/filepath"
	"regexp"
	"strings"

	"toolbox/core/arrange"
)

// Words that name a role, checked in this order.
var roleWords = []struct {
	role  arrange.Role
	words string
}{
	{arrange.RoleBackingVocal, "backing|harmony|harmonies|adlib|adlibs|bvox|bgv"},
	{arrange.RoleLeadVocal, "vocal|vocals|vox|voice|acapella|singer"},
	{arrange.RoleDrums, "drum|drums|beat|kick|snare|hat|hats|clap|perc|percussion|break"},
	{arrange.RoleBass, "bass|sub|808"},
	{arrange.RoleLead, "lead|melody|arp"},
	{arrange.RoleTexture, "pad|pads|texture|noise|atmos|ambient|room|drone"},
	{arrange.RoleFX, "fx|sfx|riser|impact|sweep|hit"},
	{arrange.RoleInstrumental, "instrumental|inst|karaoke"},
	{arrange.RoleMusic, "other|chords|chord|keys|piano|guitar|synth|music|strings|pluck"},
}

var roleRes = func() []*regexp.Regexp {
	out := make([]*regexp.Regexp, len(roleWords))
	for i, r := range roleWords {
		out[i] = regexp.MustCompile(`(^|[^a-z0-9])(` + r.words + `)($|[^a-z])`)
	}
	return out
}()

var suffixRe = regexp.MustCompile(`\(([^)]*)\)[^()]*$`)

// GuessRole reads a role from a file name ("" when the name says nothing).
// A stem splitter's "(Vocals)" suffix counts before the song's title.
func GuessRole(path string) arrange.Role {
	name := strings.ToLower(strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
	parts := []string{name}
	if m := suffixRe.FindStringSubmatch(name); m != nil {
		parts = []string{m[1], name}
	}
	for _, p := range parts {
		for i, re := range roleRes {
			if re.MatchString(p) {
				return roleWords[i].role
			}
		}
	}
	return ""
}
