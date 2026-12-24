package als

// Writing a Live Set. EXPERIMENTAL: Ableton doesn't document the format, so
// nothing here is invented. A set the person saved from their own Live 12 is
// the template; its own audio track and audio clip are copied, with fresh ids,
// and only the values that must change are changed. The stem folder is the
// export to rely on.

import (
	"math"
	"os"
	"path/filepath"
	"slices"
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
	group *node // nil = the template has no group track to copy
}

// events is the arrangement clip list of an audio track (not the frozen one).
func events(track *node) *node {
	return track.at("DeviceChain", "MainSequencer", "Sample", "ArrangerAutomation", "Events")
}

const noClip = "That set has no sound on an audio track to copy. In Live, drag any sound onto an audio track, save the set, and choose it again"

func parts(root *node) (liveSet *node, p proto, err error) {
	creator := root.get("Creator")
	if !strings.HasPrefix(creator, "Ableton Live 12") && !strings.HasPrefix(creator, "Ableton Live 11") {
		if creator == "" {
			creator = "something else"
		}
		return nil, p, refuse("That set was saved by " + creator + ". It has to come from Live 11 or 12")
	}
	liveSet = root.child("LiveSet")
	tracks := liveSet.child("Tracks")
	if tracks == nil || liveSet.child("NextPointeeId") == nil || mainTrack(liveSet) == nil {
		return nil, p, refuse("That set is laid out in a way the writer doesn't know")
	}
	usable := func(c *node) bool {
		return c != nil && c.find("SampleRef").child("FileRef") != nil && c.child("Loop") != nil
	}
	// An arrangement clip first; one in a session slot is laid out the same.
	for _, session := range []bool{false, true} {
		for _, t := range tracks.kids {
			if t.name != "AudioTrack" || events(t) == nil {
				continue
			}
			var c *node
			if session {
				c = t.at("DeviceChain", "MainSequencer", "ClipSlotList").find("AudioClip")
			} else {
				c = events(t).child("AudioClip")
			}
			if usable(c) {
				p.track, p.clip = t, c
				break
			}
		}
		if p.track != nil {
			break
		}
	}
	if p.track == nil {
		return nil, p, refuse(noClip)
	}
	for _, t := range tracks.kids {
		if t.name == "GroupTrack" && p.group == nil {
			p.group = t
		}
	}
	return liveSet, p, nil
}

func mainTrack(liveSet *node) *node {
	if m := liveSet.child("MainTrack"); m != nil {
		return m
	}
	return liveSet.child("MasterTrack")
}

// Sample is a sound a clip reads.
type Sample struct {
	// File is the sample's path; RelPath the same, from the set's folder, with
	// forward slashes.
	File, RelPath string
	Seconds       float64
	Rate          int
	// BPM is the tempo the file is warped as (0 = the set's: it plays as it is).
	BPM float64
}

// NewClip is a clip to place: it starts at StartBeat and reads its file from
// OffsetSec. Every clip is warped at the set's tempo, so the file plays as it
// is and still follows a tempo change.
type NewClip struct {
	Name      string
	StartBeat float64
	EndBeat   float64
	OffsetSec float64
	// Gain is the clip's own level, linear (0 = unity).
	Gain float64
	// FadeIn and FadeOut are in beats.
	FadeIn, FadeOut float64
	Disabled        bool
	WarpMode        int     // one of the Warp constants
	Sample          *Sample // nil = the track's
}

// Live's warp modes, as sets carry them.
const (
	WarpBeats      = 0
	WarpComplex    = 4
	WarpComplexPro = 6
)

// Point is one step of a track's volume line: V is the fader, linear.
type Point struct{ Beat, V float64 }

// NewTrack is an audio track of clips.
type NewTrack struct {
	Name  string
	Color int
	Sample
	Clips []NewClip
	// Volume is the fader, linear (0 = unity; Live's stops at MaxFader).
	Volume float64
	Muted  bool
	// Group is 1 + the index into Project.Groups (0 = none).
	Group      int
	Automation []Point
}

// MaxFader is the top of Live's volume fader, +6 dB.
const MaxFader = 1.99526238

// NewGroup is a group track. It is only made when the template has one to copy.
type NewGroup struct {
	Name  string
	Color int
}

// Project is what is written into the template.
type Project struct {
	Tempo    float64
	Tracks   []NewTrack
	Groups   []NewGroup
	Locators []Locator
}

// Colors are Live palette slots for tracks, dealt round.
var Colors = []int{14, 2, 26, 9, 18, 5, 22, 11}

func num9(v float64) string { return strconv.FormatFloat(math.Round(v*1e9)/1e9, 'f', -1, 64) }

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
			// nothing is sent to it; its effects would only be missing plug-ins
			if d := k.at("DeviceChain", "DeviceChain", "Devices"); d != nil {
				d.kids = nil
			}
			if e := k.at("AutomationEnvelopes", "Envelopes"); e != nil {
				e.kids = nil
			}
			keep = append(keep, k)
		}
	}
	main := mainTrack(ls)
	out := "Master"
	if main.name == "MainTrack" {
		out = "Main"
	}
	line := tempoEnvelope(main) // the shape of an automation line, to copy
	made := make([]*node, 0, len(p.Tracks)+len(keep))
	groupID := map[int]string{}
	for i, nt := range p.Tracks {
		if nt.Group > 0 && nt.Group <= len(p.Groups) && pr.group != nil && groupID[nt.Group] == "" {
			x := pr.group.clone()
			g.fresh(x)
			track++
			groupID[nt.Group] = strconv.Itoa(track)
			x.put("Id", groupID[nt.Group])
			dress(x, p.Groups[nt.Group-1].Name, p.Groups[nt.Group-1].Color)
			mix(x, 1, false)
			route(x, "AudioOut/"+out, out)
			x.val("TrackGroupId", "-1")
			made = append(made, x)
		}
		x := pr.track.clone()
		g.fresh(x)
		track++
		x.put("Id", strconv.Itoa(track))
		color := nt.Color
		if color < 0 {
			color = Colors[i%len(Colors)]
		}
		dress(x, nt.Name, color)
		volume := nt.Volume
		if volume <= 0 {
			volume = 1
		}
		mix(x, math.Min(volume, MaxFader), nt.Muted)
		if id := groupID[nt.Group]; id != "" {
			x.val("TrackGroupId", id)
			route(x, "AudioOut/GroupTrack", "Group")
		} else {
			x.val("TrackGroupId", "-1")
			route(x, "AudioOut/"+out, out)
		}
		ev := events(x)
		ev.kids = nil
		for k, c := range nt.Clips {
			smp := nt.Sample
			if c.Sample != nil {
				smp = *c.Sample
			}
			ev.kids = append(ev.kids, makeClip(pr.clip, g, k, color, p.Tempo, smp, c))
		}
		automate(x, line, nt.Automation)
		made = append(made, x)
	}
	list.kids = append(made, keep...)

	// the template's master chain and drawn lines aren't this piece's
	if d := main.at("DeviceChain", "DeviceChain", "Devices"); d != nil {
		d.kids = nil
	}
	main.at("DeviceChain", "Mixer", "Volume").val("Manual", "1")
	targets := map[string]bool{}
	for _, name := range []string{"Tempo", "TimeSignature"} {
		targets[main.at("DeviceChain", "Mixer", name, "AutomationTarget").get("Id")] = true
	}
	if env := main.at("AutomationEnvelopes", "Envelopes"); env != nil {
		env.kids = slices.DeleteFunc(env.kids, func(e *node) bool {
			return e.name == "AutomationEnvelope" && !targets[e.at("EnvelopeTarget", "PointeeId").get("Value")]
		})
	}
	setSignature(main)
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

// dress names and colours a copied track and empties it of what it held.
func dress(x *node, title string, color int) {
	name := x.child("Name")
	name.val("EffectiveName", title)
	name.val("UserName", title)
	name.val("Annotation", "")
	name.val("MemorizedFirstClipName", "")
	x.val("Color", strconv.Itoa(color))
	x.val("ColorIndex", strconv.Itoa(color))
	x.val("LinkedTrackGroupId", "-1")
	x.val("Freeze", "false")
	// session clips belong to the template, not to this piece
	x.walk(func(s *node) {
		if s.name == "ClipSlot" {
			if v := s.child("Value"); v != nil {
				v.kids = nil
			}
		}
	})
	for _, path := range [][]string{{"AutomationEnvelopes", "Envelopes"}, {"TakeLanes", "TakeLanes"}, {"DeviceChain", "DeviceChain", "Devices"}} {
		if n := x.at(path...); n != nil {
			n.kids = nil
		}
	}
}

// mix sets a track's fader and mute, with nothing sent anywhere.
func mix(x *node, volume float64, muted bool) {
	m := x.at("DeviceChain", "Mixer")
	if m == nil {
		return
	}
	m.child("Volume").val("Manual", num9(volume))
	m.child("Pan").val("Manual", "0")
	m.child("Speaker").val("Manual", strconv.FormatBool(!muted))
	m.val("SoloSink", "false")
	if sends := m.child("Sends"); sends != nil {
		for _, h := range sends.kids {
			if s := h.child("Send"); s != nil {
				if low := s.at("MidiControllerRange", "Min").get("Value"); low != "" {
					s.val("Manual", low)
				}
			}
		}
	}
}

func route(x *node, target, label string) {
	if r := x.at("DeviceChain", "AudioOutputRouting"); r != nil {
		r.val("Target", target)
		r.val("UpperDisplayString", label)
		r.val("LowerDisplayString", "")
	}
}

// tempoEnvelope is the main track's tempo line, or nil.
func tempoEnvelope(main *node) *node {
	id := main.at("DeviceChain", "Mixer", "Tempo", "AutomationTarget").get("Id")
	if env := main.at("AutomationEnvelopes", "Envelopes"); env != nil && id != "" {
		for _, e := range env.kids {
			if e.name == "AutomationEnvelope" && e.at("EnvelopeTarget", "PointeeId").get("Value") == id && e.at("Automation", "Events") != nil {
				return e.clone()
			}
		}
	}
	return nil
}

// automate draws a track's volume line.
func automate(x, line *node, points []Point) {
	env := x.at("AutomationEnvelopes", "Envelopes")
	target := x.at("DeviceChain", "Mixer", "Volume", "AutomationTarget").get("Id")
	if env == nil || line == nil || target == "" || len(points) == 0 {
		return
	}
	e := line.clone()
	e.put("Id", "0")
	e.at("EnvelopeTarget").val("PointeeId", target)
	ev := e.at("Automation", "Events")
	ev.kids = nil
	// Live keeps a first point before the song starts.
	all := append([]Point{{Beat: -63072000, V: points[0].V}}, points...)
	for i, p := range all {
		ev.kids = append(ev.kids, el("FloatEvent", "Id", strconv.Itoa(i), "Time", num9(p.Beat), "Value", num9(math.Max(minFader, math.Min(MaxFader, p.V)))))
	}
	env.kids = []*node{e}
}

const minFader = 0.0003162277571

// setSignature puts the set in 4/4 (201 is how a set writes it).
func setSignature(main *node) {
	ts := main.at("DeviceChain", "Mixer", "TimeSignature")
	ts.val("Manual", "201")
	target := ts.child("AutomationTarget").get("Id")
	main.walk(func(e *node) {
		if e.name == "AutomationEnvelope" && target != "" && e.at("EnvelopeTarget", "PointeeId").get("Value") == target {
			e.walk(func(f *node) {
				if f.name == "EnumEvent" {
					f.put("Value", "201")
				}
			})
		}
	})
}

func makeClip(proto *node, g *ids, n, color int, bpm float64, s Sample, c NewClip) *node {
	x := proto.clone()
	g.fresh(x)
	beats := c.EndBeat - c.StartBeat
	// warped: the loop is counted in beats of the sample
	if s.BPM > 0 {
		bpm = s.BPM
	}
	from := c.OffsetSec * bpm / 60
	to, whole := from+beats, s.Seconds*bpm/60
	x.put("Id", strconv.Itoa(n))
	x.put("Time", num9(c.StartBeat))
	x.val("CurrentStart", num9(c.StartBeat))
	x.val("CurrentEnd", num9(c.EndBeat))
	x.val("Name", c.Name)
	x.val("Annotation", "")
	x.val("Color", strconv.Itoa(color))
	x.val("ColorIndex", strconv.Itoa(color))
	x.val("Disabled", strconv.FormatBool(c.Disabled))
	x.val("IsWarped", "true")
	x.val("WarpMode", strconv.Itoa(c.WarpMode))
	x.val("TakeId", "0")
	x.val("Legato", "false")
	x.val("PitchCoarse", "0")
	x.val("PitchFine", "0")
	gain := c.Gain
	if gain <= 0 {
		gain = 1
	}
	x.val("SampleVolume", num9(gain))
	x.val("MarkersGenerated", "false")
	x.child("GrooveSettings").val("GrooveId", "-1")
	x.val("Fade", "true")
	if f := x.child("Fades"); f != nil {
		f.val("FadeInLength", num9(c.FadeIn))
		f.val("FadeOutLength", num9(c.FadeOut))
		f.val("ClipFadesAreInitialized", "true")
		f.val("CrossfadeInState", "0")
		for _, k := range []string{"FadeInCurveSkew", "FadeInCurveSlope", "FadeOutCurveSkew", "FadeOutCurveSlope"} {
			f.val(k, "0")
		}
		f.val("IsDefaultFadeIn", strconv.FormatBool(c.FadeIn == 0))
		f.val("IsDefaultFadeOut", strconv.FormatBool(c.FadeOut == 0))
	}
	// what was drawn or found in the template's own sound
	for _, path := range [][]string{{"Envelopes", "Envelopes"}, {"Onsets", "UserOnsets"}, {"SavedWarpMarkersForStretched"}} {
		if n := x.at(path...); n != nil {
			n.kids = nil
		}
	}
	x.child("Onsets").val("HasUserOnsets", "false")
	loop := x.child("Loop")
	for _, f := range [][2]string{
		{"LoopStart", num9(from)}, {"LoopEnd", num9(to)}, {"StartRelative", "0"}, {"LoopOn", "false"},
		{"OutMarker", num9(to)}, {"HiddenLoopStart", "0"}, {"HiddenLoopEnd", num9(math.Max(whole, to))},
	} {
		loop.val(f[0], f[1])
	}
	if ref := x.find("SampleRef"); ref != nil {
		var size, when int64
		if st, err := os.Stat(s.File); err == nil {
			size, when = st.Size(), st.ModTime().Unix()
		}
		if f := ref.child("FileRef"); f != nil {
			f.val("RelativePathType", "3") // from the project folder
			f.val("RelativePath", s.RelPath)
			f.val("Path", filepath.ToSlash(s.File))
			f.val("Name", filepath.Base(s.File))
			f.val("Type", "1")
			f.val("LivePackName", "")
			f.val("LivePackId", "")
			f.val("SourceHint", "")
			f.val("OriginalFileSize", strconv.FormatInt(size, 10))
			f.val("OriginalCrc", "0")
		}
		ref.val("LastModDate", strconv.FormatInt(when, 10))
		if sc := ref.child("SourceContext"); sc != nil {
			sc.kids = nil // where the template's sample came from
		}
		if s.Rate > 0 {
			ref.val("DefaultSampleRate", strconv.Itoa(s.Rate))
			ref.val("DefaultDuration", strconv.FormatInt(int64(math.Round(s.Seconds*float64(s.Rate))), 10))
		}
	}
	if w := x.child("WarpMarkers"); w != nil {
		// two exact markers: the start, and a bar of four beats at the tempo
		w.kids = []*node{
			el("WarpMarker", "Id", "0", "SecTime", "0", "BeatTime", "0"),
			el("WarpMarker", "Id", "1", "SecTime", num9(240/bpm), "BeatTime", "4"),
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
	manual.put("Value", num9(bpm))
	target := tempo.child("AutomationTarget").get("Id")
	if target == "" {
		return nil
	}
	main.walk(func(e *node) {
		if e.name == "AutomationEnvelope" && e.at("EnvelopeTarget", "PointeeId").get("Value") == target {
			e.walk(func(f *node) {
				if f.name == "FloatEvent" {
					f.put("Value", num9(bpm))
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
			el("LomId", "Value", "0"), el("Time", "Value", num9(m.Beat)), el("Name", "Value", m.Name),
			el("Annotation", "Value", ""), el("IsSongStart", "Value", "false"),
		}
		inner.kids = append(inner.kids, l)
	}
}
