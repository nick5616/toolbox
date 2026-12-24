package als

import (
	"compress/gzip"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/export/wav"
)

// liveTemplate is a small set laid out the way Live 12 writes one, with the
// parts the writer touches: global targets, a tempo envelope, one audio clip.
func liveTemplate(creator string, withClip bool) string {
	clip := ""
	if withClip {
		clip = `<AudioClip Id="0" Time="8"><LomId Value="0"/><CurrentStart Value="8"/><CurrentEnd Value="12"/>
<Loop><LoopStart Value="0"/><LoopEnd Value="4"/><StartRelative Value="0"/><LoopOn Value="true"/><OutMarker Value="4"/><HiddenLoopStart Value="0"/><HiddenLoopEnd Value="4"/></Loop>
<Name Value="old"/><Color Value="1"/><Disabled Value="false"/><IsWarped Value="true"/>
<SampleRef><FileRef><RelativePathType Value="1"/><RelativePath Value="../old.wav"/><Path Value="/old/old.wav"/><Type Value="1"/><OriginalFileSize Value="3"/><OriginalCrc Value="7"/></FileRef>
<SourceContext><SourceContext Id="0"><OriginalFileRef/></SourceContext></SourceContext><DefaultDuration Value="1"/><DefaultSampleRate Value="48000"/></SampleRef>
<WarpMarkers><WarpMarker Id="0" SecTime="0" BeatTime="0"/></WarpMarkers></AudioClip>`
	}
	track := func(kind, name string, id, target int, clips string) string {
		t := strconv.Itoa(target)
		return `<` + kind + ` Id="` + strconv.Itoa(id) + `"><LomId Value="0"/><Name><EffectiveName Value="` + name + `"/><UserName Value=""/></Name><Color Value="0"/>
<AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0"><EnvelopeTarget><PointeeId Value="` + t + `"/></EnvelopeTarget></AutomationEnvelope></Envelopes></AutomationEnvelopes><TrackGroupId Value="-1"/>
<DeviceChain><Mixer><Speaker><Manual Value="true"/><AutomationTarget Id="` + t + `"><LockEnvelope Value="0"/></AutomationTarget></Speaker></Mixer>
<MainSequencer><ClipSlotList><ClipSlot Id="0"><ClipSlot><Value/></ClipSlot></ClipSlot></ClipSlotList><Sample><ArrangerAutomation><Events>` + clips + `</Events></ArrangerAutomation></Sample>
<VolumeModulationTarget Id="` + strconv.Itoa(target+1) + `"/><Pointee Id="` + strconv.Itoa(target+2) + `"/></MainSequencer></DeviceChain></` + kind + `>`
	}
	return `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12049" Creator="` + creator + `"><LiveSet><NextPointeeId Value="100"/><Tracks>` +
		track("MidiTrack", "1-MIDI", 12, 20, "") + track("AudioTrack", "2-Audio", 14, 30, clip) + track("ReturnTrack", "A-Reverb", 2, 40, "") +
		`</Tracks><MainTrack><DeviceChain><Mixer><Tempo><Manual Value="120"/><AutomationTarget Id="8"/></Tempo><TimeSignature><Manual Value="201"/></TimeSignature></Mixer></DeviceChain>
<AutomationEnvelopes><Envelopes><AutomationEnvelope Id="1"><EnvelopeTarget><PointeeId Value="8"/></EnvelopeTarget><Automation><Events><FloatEvent Id="0" Time="-63072000" Value="120"/></Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes></MainTrack>
<Locators><Locators><Locator Id="0"><Time Value="4"/><Name Value="old"/></Locator></Locators></Locators></LiveSet></Ableton>`
}

func saved(t *testing.T, xml string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "mine.als")
	if err := os.WriteFile(p, packed(t, xml), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestTemplateRefusals(t *testing.T) {
	for name, c := range map[string]struct{ xml, say string }{
		"10":      {liveTemplate("Ableton Live 10.1.7", true), "Live 11 or 12"},
		"no clip": {liveTemplate("Ableton Live 12.0.5", false), "drag any sound"},
		"not":     {"<html/>", "isn't an Ableton"},
	} {
		if _, err := ReadTemplate(saved(t, c.xml)); err == nil || !strings.Contains(err.Error(), c.say) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, err := ReadTemplate(filepath.Join(t.TempDir(), "gone.als")); err == nil {
		t.Error("missing file")
	}
	if got, err := LoadTemplate(t.TempDir()); got != nil || err != nil {
		t.Error("no template should be nil", got, err)
	}
}

func stem(t *testing.T, path string, seconds float64, from, to float64) {
	t.Helper()
	n := int(seconds * 44100)
	l := make([]float64, n)
	for i := int(from * 44100); i < int(to*44100) && i < n; i++ {
		l[i] = 0.3 * math.Sin(float64(i)/20)
	}
	if err := wav.Write(path, 44100, wav.PCM24, l, l); err != nil {
		t.Fatal(err)
	}
}

func TestWriteRoundTrip(t *testing.T) {
	state := t.TempDir()
	if _, err := SaveTemplate(state, saved(t, liveTemplate("Ableton Live 12.1", true))); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "Stems"), 0o755); err != nil {
		t.Fatal(err)
	}
	// 8 bars at 128 BPM = 15 s; drums play all through, keys bars 3 to 6
	drums, keys := filepath.Join(dir, "Stems", "A & B drums.wav"), filepath.Join(dir, "Stems", "A & B music.wav")
	stem(t, drums, 15, 0, 15)
	stem(t, keys, 15, 3.8, 11)
	res := export.Result{Dir: dir, Seconds: 15, Files: []export.File{
		{Path: filepath.Join(dir, "A & B 128bpm unmastered.wav"), Kind: export.KindUnmastered},
		{Path: drums, Kind: export.KindStem, Name: "drums"}, {Path: keys, Kind: export.KindStem, Name: "music"},
	}}
	score := arrange.Score{TempoBPM: 128, Sections: []arrange.Section{{Name: "Start <here>", Bar: 0, Bars: 4}, {Name: "Then", Bar: 4, Bars: 4}}}
	f, err := AddToExport(state, res, score)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(f.Path) != "A & B 128bpm.als" {
		t.Fatal(f.Path)
	}
	got, err := Open(f.Path)
	if err != nil {
		t.Fatal(err)
	}
	if got.Tempo != 128 || got.Live != 12 || len(got.Marks) != 2 || got.Marks[0].Name != "Start <here>" || got.Marks[1].Beat != 16 {
		t.Fatalf("%+v", got)
	}
	var names []string
	for _, tr := range got.Tracks {
		names = append(names, tr.Kind+":"+tr.Name)
	}
	if strings.Join(names, ",") != "audio:Drums,audio:Music,return:A-Reverb" {
		t.Fatal(names)
	}
	d, k := got.Tracks[0], got.Tracks[1]
	if len(d.Clips) != 2 || d.Clips[0].Start != 0 || d.Clips[0].End != 16 || d.Clips[1].Start != 16 || d.Clips[1].End != 32 {
		t.Fatalf("drums %+v", d.Clips)
	}
	// keys sound from bar 3 (index 2) to bar 6, cut at the section line
	if len(k.Clips) != 2 || k.Clips[0].Start != 8 || k.Clips[0].End != 16 || k.Clips[1].End != 24 {
		t.Fatalf("keys %+v", k.Clips)
	}
	c := k.Clips[0]
	if !c.Warped || c.LoopOn || c.LoopStart != 8 || c.LoopEnd != 16 || c.File != "A & B music.wav" || d.Color == k.Color {
		t.Fatalf("clip %+v", c)
	}

	// every global id is its own, references follow, and the next one is past them all
	raw, err := os.ReadFile(f.Path)
	if err != nil {
		t.Fatal(err)
	}
	root, err := parseTree(raw)
	if err != nil {
		t.Fatal(err)
	}
	seen, trackIDs := map[string]string{}, map[string]bool{}
	top := 0
	root.walk(func(x *node) {
		id := x.get("Id")
		if id != "" && pointee(x.name) {
			if seen[id] != "" {
				t.Error("id used twice:", id, x.name, seen[id])
			}
			seen[id] = x.name
			n, _ := strconv.Atoi(id)
			top = max(top, n)
		}
		if strings.HasSuffix(x.name, "Track") && id != "" {
			if trackIDs[id] {
				t.Error("track id twice", id)
			}
			trackIDs[id] = true
		}
		if x.name == "PointeeId" && x.get("Value") != "8" && x.get("Value") != "40" {
			t.Error("stale reference", x.get("Value"))
		}
		if x.name == "RelativePath" && !strings.HasPrefix(x.get("Value"), "Stems/") {
			t.Error("relative path", x.get("Value"))
		}
		if x.name == "FloatEvent" && x.get("Value") != "128" {
			t.Error("tempo envelope", x.get("Value"))
		}
	})
	next, _ := strconv.Atoi(root.at("LiveSet", "NextPointeeId").get("Value"))
	if next <= top {
		t.Error("next pointee", next, top)
	}
	z, _ := os.Open(f.Path)
	defer z.Close()
	if _, err := gzip.NewReader(z); err != nil {
		t.Error("not gzip", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Ableton Project Info")); err != nil {
		t.Error("no project folder")
	}
}

func TestNeedsStems(t *testing.T) {
	state := t.TempDir()
	if _, err := SaveTemplate(state, saved(t, liveTemplate("Ableton Live 12.0", true))); err != nil {
		t.Fatal(err)
	}
	if _, err := AddToExport(state, export.Result{Files: []export.File{{Path: "x.wav", Kind: export.KindMix}}}, arrange.Score{TempoBPM: 100}); err == nil {
		t.Error("wrote a set with no stems")
	}
	if _, err := AddToExport(t.TempDir(), export.Result{}, arrange.Score{TempoBPM: 100}); err == nil || !strings.Contains(err.Error(), "Live set") {
		t.Error(err)
	}
}
