package als

// Writing a Live Set. EXPERIMENTAL: Ableton doesn't document the format, so
// nothing here is invented. A set the person saved from their own Live 12 is
// the template; its own audio track and audio clip are copied, with fresh ids,
// and only the values that must change are changed. The stem folder is the
// export to rely on.

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core"
)

// TemplateName is the file the chosen template is remembered as, in the state folder.
const TemplateName = "ableton-template.als"

// Template is a set that can be filled.
type Template struct {
	Creator string `json:"creator"`
	data    []byte
}

func refuse(msg string) error { return core.ValidationError(msg, nil) }

// ReadTemplate reads a set and says whether it can be filled.
func ReadTemplate(path string) (*Template, error) {
	st, err := os.Stat(path)
	if err != nil {
		return nil, refuse("That file isn't there any more")
	}
	if st.IsDir() || st.Size() > MaxFileBytes {
		return nil, refuse("That isn't an Ableton Live Set")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, refuse("That file couldn't be read")
	}
	root, err := parseTree(data)
	if err != nil {
		return nil, refuse("That isn't an Ableton Live Set")
	}
	if _, _, err := parts(root); err != nil {
		return nil, err
	}
	return &Template{Creator: root.get("Creator"), data: data}, nil
}

// SaveTemplate checks a set and keeps a copy to fill from.
func SaveTemplate(stateDir, path string) (*Template, error) {
	t, err := ReadTemplate(path)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't remember that template").WithCause(err)
	}
	if err := os.WriteFile(filepath.Join(stateDir, TemplateName), t.data, 0o644); err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't remember that template").WithCause(err)
	}
	return t, nil
}

// LoadTemplate is the remembered template (nil, nil when there is none).
func LoadTemplate(stateDir string) (*Template, error) {
	p := filepath.Join(stateDir, TemplateName)
	if _, err := os.Stat(p); err != nil {
		return nil, nil
	}
	return ReadTemplate(p)
}

type proto struct {
	track *node
	clip  *node
}

// events is the arrangement clip list of an audio track (not the frozen one).
func events(track *node) *node {
	return track.at("DeviceChain", "MainSequencer", "Sample", "ArrangerAutomation", "Events")
}

func parts(root *node) (liveSet *node, p proto, err error) {
	creator := root.get("Creator")
	if !strings.HasPrefix(creator, "Ableton Live 12") {
		if creator == "" {
			creator = "something else"
		}
		return nil, p, refuse("That set was saved by " + creator + ". The writer only fills sets saved by Live 12")
	}
	liveSet = root.child("LiveSet")
	tracks := liveSet.child("Tracks")
	if tracks == nil || liveSet.child("NextPointeeId") == nil || (liveSet.child("MainTrack") == nil && liveSet.child("MasterTrack") == nil) {
		return nil, p, refuse("That set is laid out in a way the writer doesn't know")
	}
	for _, t := range tracks.kids {
		if t.name != "AudioTrack" {
			continue
		}
		if c := events(t).child("AudioClip"); c != nil && c.find("SampleRef") != nil {
			return liveSet, proto{track: t, clip: c}, nil
		}
	}
	return nil, p, refuse("That set has no audio clip to copy. In Live 12, drag any sound onto an audio track in the arrangement, save the set, and choose it again")
}

// Clip is a clip to place: it starts at StartBeat and reads its file from OffsetSec.
type NewClip struct {
	Name      string
	StartBeat float64
	EndBeat   float64
	OffsetSec float64
}

// NewTrack is an audio track of clips reading one file.
type NewTrack struct {
	Name  string
	Color int
	// File is the sample's path; RelPath the same, from the set's folder, with
	// forward slashes.
	File, RelPath string
	Seconds       float64
	Rate          int
	Clips         []NewClip
}

// Project is what is written into the template.
type Project struct {
	Tempo    float64
	Tracks   []NewTrack
	Locators []Locator
}

// Colors are Live palette slots for tracks, dealt round.
var Colors = []int{14, 2, 26, 9, 18, 5, 22, 11}

func num4(v float64) string { return strconv.FormatFloat(math.Round(v*1e6)/1e6, 'f', -1, 64) }

// pointee says an element's Id is one of the set's global automation targets.
func pointee(name string) bool {
	return name == "Pointee" || strings.HasSuffix(name, "Target") || strings.HasPrefix(name, "ControllerTargets.")
}

type ids struct{ next int }

// fresh gives every global id under n a new number, and moves the references
// inside n with them.
func (g *ids) fresh(n *node) {
	moved := map[string]string{}
	n.walk(func(x *node) {
		if old := x.get("Id"); old != "" && pointee(x.name) {
			id := strconv.Itoa(g.next)
			g.next++
			moved[old] = id
			x.put("Id", id)
		}
	})
	n.walk(func(x *node) {
		if x.name == "PointeeId" {
			if to, ok := moved[x.get("Value")]; ok {
				x.put("Value", to)
			}
		}
	})
}

// Write fills the template and saves it at path.
func (t *Template) Write(path string, p Project) error {
	root, err := parseTree(t.data)
	if err != nil {
		return refuse("The remembered template can't be read. Choose it again")
	}
	ls, pr, err := parts(root)
	if err != nil {
		return err
	}
	if !(p.Tempo >= 20 && p.Tempo <= 999) || len(p.Tracks) == 0 || len(p.Tracks) > MaxTracks {
		return refuse("There's nothing to write a set from")
	}
	top, track := 0, 0
	root.walk(func(x *node) {
		if n, err := strconv.Atoi(x.get("Id")); err == nil {
			if pointee(x.name) {
				top = max(top, n)
			}
			if x.name == "AudioTrack" || x.name == "MidiTrack" || x.name == "GroupTrack" || x.name == "ReturnTrack" {
				track = max(track, n)
			}
		}
	})
	next, _ := strconv.Atoi(ls.child("NextPointeeId").get("Value"))
	g := &ids{next: max(next, top+1)}

	// Ours replace the template's own tracks; returns stay, after them.
	list := ls.child("Tracks")
	var keep []*node
	for _, k := range list.kids {
		if k.name == "ReturnTrack" {
			keep = append(keep, k)
		}
	}
	made := make([]*node, 0, len(p.Tracks)+len(keep))
	for i, nt := range p.Tracks {
		x := pr.track.clone()
		g.fresh(x)
		track++
		x.put("Id", strconv.Itoa(track))
		name := x.child("Name")
		name.val("EffectiveName", nt.Name)
		name.val("UserName", nt.Name)
		color := nt.Color
		if color < 0 {
			color = Colors[i%len(Colors)]
		}
		x.val("Color", strconv.Itoa(color))
		x.val("ColorIndex", strconv.Itoa(color))
		x.val("TrackGroupId", "-1")
		// session clips belong to the template, not to this piece
		x.walk(func(s *node) {
			if s.name == "ClipSlot" {
				if v := s.child("Value"); v != nil {
					v.kids = nil
				}
			}
		})
		// automation drawn on the template's track isn't this piece's either
		if env := x.at("AutomationEnvelopes", "Envelopes"); env != nil {
			env.kids = nil
		}
		ev := events(x)
		ev.kids = nil
		for k, c := range nt.Clips {
			ev.kids = append(ev.kids, makeClip(pr.clip, g, k, color, p.Tempo, nt, c))
		}
		made = append(made, x)
	}
	list.kids = append(made, keep...)

	main := ls.child("MainTrack")
	if main == nil {
		main = ls.child("MasterTrack")
	}
	if err := setTempo(main, p.Tempo); err != nil {
		return err
	}
	setLocators(ls, p.Locators)
	ls.val("NextPointeeId", strconv.Itoa(g.next))
	if err := writeSet(path, root); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the Live Set").WithCause(err)
	}
	return nil
}

func makeClip(proto *node, g *ids, n, color int, bpm float64, t NewTrack, c NewClip) *node {
	x := proto.clone()
	g.fresh(x)
	beats := c.EndBeat - c.StartBeat
	from, to := c.OffsetSec, c.OffsetSec+beats*60/bpm
	x.put("Id", strconv.Itoa(n))
	x.put("Time", num4(c.StartBeat))
	x.val("CurrentStart", num4(c.StartBeat))
	x.val("CurrentEnd", num4(c.EndBeat))
	x.val("Name", c.Name)
	x.val("Color", strconv.Itoa(color))
	x.val("ColorIndex", strconv.Itoa(color))
	x.val("Disabled", "false")
	x.val("IsWarped", "false") // the stems are already in time
	loop := x.child("Loop")
	// with warp off these are seconds into the sample
	for _, f := range [][2]string{
		{"LoopStart", num4(from)}, {"LoopEnd", num4(to)}, {"StartRelative", "0"}, {"LoopOn", "false"},
		{"OutMarker", num4(to)}, {"HiddenLoopStart", num4(from)}, {"HiddenLoopEnd", num4(to)},
	} {
		loop.val(f[0], f[1])
	}
	if ref := x.find("SampleRef"); ref != nil {
		if f := ref.child("FileRef"); f != nil {
			f.val("RelativePathType", "3")
			f.val("RelativePath", t.RelPath)
			f.val("Path", filepath.ToSlash(t.File))
			f.val("Name", filepath.Base(t.File))
			size := int64(0)
			if st, err := os.Stat(t.File); err == nil {
				size = st.Size()
			}
			f.val("OriginalFileSize", strconv.FormatInt(size, 10))
			f.val("OriginalCrc", "0")
		}
		if sc := ref.child("SourceContext"); sc != nil {
			sc.kids = nil // where the template's sample came from
		}
		if t.Rate > 0 {
			ref.val("DefaultSampleRate", strconv.Itoa(t.Rate))
			ref.val("DefaultDuration", strconv.FormatInt(int64(math.Round(t.Seconds*float64(t.Rate))), 10))
		}
	}
	if w := x.child("WarpMarkers"); w != nil {
		w.kids = []*node{
			el("WarpMarker", "Id", "0", "SecTime", "0", "BeatTime", "0"),
			el("WarpMarker", "Id", "1", "SecTime", num4(t.Seconds), "BeatTime", num4(t.Seconds*bpm/60)),
		}
	}
	return x
}

// setTempo sets the master tempo, and the tempo's own automation line, which
// Live keeps even when nothing was drawn.
func setTempo(main *node, bpm float64) error {
	tempo := main.at("DeviceChain", "Mixer", "Tempo")
	manual := tempo.child("Manual")
	if manual == nil {
		return refuse("That set is laid out in a way the writer doesn't know")
	}
	manual.put("Value", num4(bpm))
	target := tempo.child("AutomationTarget").get("Id")
	if target == "" {
		return nil
	}
	main.walk(func(e *node) {
		if e.name == "AutomationEnvelope" && e.at("EnvelopeTarget", "PointeeId").get("Value") == target {
			e.walk(func(f *node) {
				if f.name == "FloatEvent" {
					f.put("Value", num4(bpm))
				}
			})
		}
	})
	return nil
}

func setLocators(ls *node, marks []Locator) {
	outer := ls.child("Locators")
	if outer == nil {
		outer = el("Locators")
		ls.kids = append(ls.kids, outer)
	}
	inner := outer.child("Locators")
	if inner == nil {
		inner = el("Locators")
		outer.kids = append(outer.kids, inner)
	}
	inner.kids = nil
	for i, m := range marks {
		if i >= MaxLocators {
			break
		}
		l := el("Locator", "Id", strconv.Itoa(i))
		l.kids = []*node{
			el("LomId", "Value", "0"), el("Time", "Value", num4(m.Beat)), el("Name", "Value", m.Name),
			el("Annotation", "Value", ""), el("IsSongStart", "Value", "false"),
		}
		inner.kids = append(inner.kids, l)
	}
}

func setName(base string) string { return fmt.Sprintf("%s.als", base) }
