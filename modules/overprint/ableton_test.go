package overprint

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"encoding/xml"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/als"
	"toolbox/core/arrange/export/mixfake"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/labels"
	"toolbox/core/arrange/render"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/arrangework"
)

// testSet is a small set with the parts the writer touches.
func testSet() string {
	id := 100
	target := func(name string) string {
		id++
		return `<` + name + ` Id="` + strconv.Itoa(id) + `"/>`
	}
	mixer := func() string {
		return `<Mixer><Speaker><Manual Value="true"/>` + target("AutomationTarget") + `</Speaker><SoloSink Value="false"/><Pan><Manual Value="0.3"/></Pan><Volume><Manual Value="0.5"/>` + target("AutomationTarget") + `</Volume></Mixer>`
	}
	track := func(kind string, n int, events string) string {
		return `<` + kind + ` Id="` + strconv.Itoa(n) + `"><Name><EffectiveName Value="x"/><UserName Value=""/></Name><Color Value="0"/><AutomationEnvelopes><Envelopes/></AutomationEnvelopes><TrackGroupId Value="-1"/>
<DeviceChain><AudioOutputRouting><Target Value="AudioOut/Main"/><UpperDisplayString Value="Main"/><LowerDisplayString Value=""/></AudioOutputRouting>` + mixer() + `<MainSequencer><ClipSlotList/><Sample><ArrangerAutomation><Events>` + events + `</Events></ArrangerAutomation></Sample>` + target("Pointee") + `</MainSequencer><DeviceChain><Devices><Reverb Id="0"/></Devices></DeviceChain></DeviceChain></` + kind + `>`
	}
	clip := `<AudioClip Id="0" Time="0"><CurrentStart Value="0"/><CurrentEnd Value="4"/><Loop><LoopStart Value="0"/><LoopEnd Value="4"/><StartRelative Value="0"/><LoopOn Value="true"/><OutMarker Value="4"/><HiddenLoopStart Value="0"/><HiddenLoopEnd Value="4"/></Loop><Name Value="old"/><Color Value="1"/><GrooveSettings><GrooveId Value="-1"/></GrooveSettings><Disabled Value="false"/><IsWarped Value="false"/><SampleRef><FileRef><RelativePathType Value="1"/><RelativePath Value="../old.wav"/><Path Value="/old/old.wav"/></FileRef><LastModDate Value="1"/><SourceContext/><DefaultDuration Value="1"/><DefaultSampleRate Value="48000"/></SampleRef><Onsets><UserOnsets/><HasUserOnsets Value="false"/></Onsets><WarpMode Value="0"/><Fade Value="true"/><Fades><FadeInLength Value="0"/><FadeOutLength Value="0"/></Fades><SampleVolume Value="1"/><WarpMarkers><WarpMarker Id="0" SecTime="0" BeatTime="0"/></WarpMarkers></AudioClip>`
	group := track("GroupTrack", 9, "")
	audio := track("AudioTrack", 8, clip)
	main := `<MainTrack><DeviceChain><Mixer><Tempo><Manual Value="90"/><AutomationTarget Id="8"/></Tempo><TimeSignature><Manual Value="201"/><AutomationTarget Id="10"/></TimeSignature><Volume><Manual Value="0.7"/></Volume></Mixer></DeviceChain><AutomationEnvelopes><Envelopes><AutomationEnvelope Id="0"><EnvelopeTarget><PointeeId Value="8"/></EnvelopeTarget><Automation><Events><FloatEvent Id="0" Time="-63072000" Value="90"/></Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes></MainTrack>`
	return `<?xml version="1.0" encoding="UTF-8"?><Ableton MajorVersion="5" MinorVersion="12.0_1" Creator="Ableton Live 12.0.5"><LiveSet><NextPointeeId Value="500"/><Tracks>` + group + audio + `</Tracks>` + main + `<Locators><Locators/></Locators></LiveSet></Ableton>`
}

type value struct {
	V string `xml:"Value,attr"`
}

type readClip struct {
	Time     float64 `xml:"Time,attr"`
	End      value   `xml:"CurrentEnd"`
	From     value   `xml:"Loop>LoopStart"`
	Gain     value   `xml:"SampleVolume"`
	FadeIn   value   `xml:"Fades>FadeInLength"`
	FadeOut  value   `xml:"Fades>FadeOutLength"`
	Disabled value   `xml:"Disabled"`
	Rel      value   `xml:"SampleRef>FileRef>RelativePath"`
}

type readTrack struct {
	Name    value      `xml:"Name>EffectiveName"`
	Group   value      `xml:"TrackGroupId"`
	Volume  value      `xml:"DeviceChain>Mixer>Volume>Manual"`
	Speaker value      `xml:"DeviceChain>Mixer>Speaker>Manual"`
	Clips   []readClip `xml:"DeviceChain>MainSequencer>Sample>ArrangerAutomation>Events>AudioClip"`
}

func readSet(t *testing.T, path string) []readTrack {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	z, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Audio []readTrack `xml:"LiveSet>Tracks>AudioTrack"`
	}
	if err := xml.NewDecoder(z).Decode(&doc); err != nil {
		t.Fatal(err)
	}
	return doc.Audio
}

func f64(v value) float64 { x, _ := strconv.ParseFloat(v.V, 64); return x }

func TestAnAbletonProjectPlaysLikeThePrint(t *testing.T) {
	const rate, bpm = 44100, 120.0
	dir := t.TempDir()
	cache := filepath.Join(dir, "cache")
	store := tracks.NewStore(cache)
	// noise that is different everywhere, so a wrong offset shows
	sound := func(name string, seconds float64, seed uint32) string {
		x := make([]float64, int(rate*seconds))
		for i := range x {
			seed = seed*1664525 + 1013904223
			x[i] = (float64(seed>>16)/65536 - 0.5) * 0.4
		}
		p := filepath.Join(dir, name)
		if err := wav.Write(p, rate, wav.Float32, x, x); err != nil {
			t.Fatal(err)
		}
		key, err := store.Key(p)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(arrange.Track{DurationMs: seconds * 1000})
		if err := os.MkdirAll(store.KeyDir(key), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(store.TrackPath(key), raw, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	grid := arrange.Grid{BPM: bpm, Steady: true}
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "g", Name: "Tune", Grid: grid, Tracks: []Track{
		{ID: "b", Path: sound("Tune - Bass.wav", 32, 1), Role: arrange.RoleBass, GainDB: -3},
		{ID: "d", Path: sound("Tune - Drums.wav", 32, 2), Role: arrange.RoleDrums},
	}}}
	doc.Sounds = []Sound{{ID: "k", Path: sound("kick.wav", 0.5, 3), Kind: "one-shot"}}
	p := Print{ID: "p", Name: "Night Drive", BPM: bpm, Bars: 8, Sections: []arrange.Section{{Name: "In", Bars: 4}, {Name: "Out", Bar: 4, Bars: 4}},
		Mix: []LaneMix{{Source: "d", GainDB: 4}},
		Blocks: []arrange.Block{
			{ID: "1", Source: "b", Bars: 4, Offset: 2},
			{ID: "2", Source: "b", Bar: 4, Bars: 4, Offset: 8, GainDB: -6, FadeOut: 1},
			{ID: "3", Source: "d", Bars: 2, Offset: 1},
			{ID: "4", Source: "d", Bar: 2, Bars: 2, Offset: 4, Muted: true},
			{ID: "5", Source: "d", Bar: 4, Bars: 4, Offset: 6, Loop: true, LoopBars: 1, GainDB: 6},
			{ID: "6", Source: "k", Bar: 1, Bars: 1},
			{ID: "7", Source: "k", Bar: 3.5, Bars: 0.25},
		}}
	state := filepath.Join(dir, "state")
	tmpl := filepath.Join(dir, "mine.als")
	f, _ := os.Create(tmpl)
	z := gzip.NewWriter(f)
	_, _ = z.Write([]byte(testSet()))
	_ = z.Close()
	_ = f.Close()
	if _, err := als.SaveTemplate(state, tmpl); err != nil {
		t.Fatal(err)
	}
	if err := labels.Shared(state).Set(doc.Groups[0].Tracks[0].Path, "low end"); err != nil {
		t.Fatal(err)
	}
	host := &mixfake.Host{}
	m := &Module{cfg: Config{Host: host, StateDir: state, Work: arrangework.New(arrangework.Config{CacheDir: cache})}}
	job := core.NewJobContext(core.JobContext{OutputDir: filepath.Join(dir, "lib"), TempDir: dir}, core.JobHooks{})
	got, err := m.ableton(context.Background(), job, doc, p, p.Name, job.OutputDir, nil)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(got.Dir) != "Night Drive Project" {
		t.Fatal(got.Dir)
	}
	set, err := als.Open(got.Set)
	if err != nil {
		t.Fatal(err)
	}
	if set.Tempo != bpm || len(set.Marks) != 2 || set.Marks[1].Beat != 16 {
		t.Fatalf("tempo and locators %+v", set)
	}
	// the print's own render, without the automatic carving that a set leaves out
	built := BuildScore(doc, p, m.look)
	in := m.cfg.Work.RenderInput(built.Score)
	in.Tracks, in.Mix = built.Tracks, true
	plan, err := render.Build(in)
	if err != nil {
		t.Fatal(err)
	}
	mine, err := host.RenderSound(context.Background(), job, plan.Plan)
	if err != nil {
		t.Fatal(err)
	}
	want, _, _, err := wav.ReadAll(mine.Mix)
	if err != nil {
		t.Fatal(err)
	}

	// moved to another place, every sound is still found from the set's folder
	moved := filepath.Join(t.TempDir(), "elsewhere")
	if err := os.Rename(got.Dir, moved); err != nil {
		t.Fatal(err)
	}
	trks := readSet(t, filepath.Join(moved, filepath.Base(got.Set)))
	mix := make([]float64, len(want))
	sounds := map[string][]float64{}
	names := []string{}
	off := 0
	for _, tr := range trks {
		names = append(names, tr.Name.V)
		if tr.Group.V == "-1" && tr.Name.V != "kick" {
			t.Errorf("%s isn't grouped with its song", tr.Name.V)
		}
		for _, c := range tr.Clips {
			x := sounds[c.Rel.V]
			if x == nil {
				if !strings.HasPrefix(c.Rel.V, "Samples/Imported/") {
					t.Fatal("path", c.Rel.V)
				}
				if x, _, _, err = wav.ReadAll(filepath.Join(moved, filepath.FromSlash(c.Rel.V))); err != nil {
					t.Fatal(err)
				}
				sounds[c.Rel.V] = x
			}
			if c.Disabled.V == "true" {
				off++
				continue
			}
			if tr.Speaker.V != "true" {
				continue
			}
			sec := func(beat float64) float64 { return beat * 60 / bpm }
			start, n := int(math.Round(sec(c.Time)*rate)), int(math.Round(sec(f64(c.End)-c.Time)*rate))
			from := int(math.Round(sec(f64(c.From)) * rate))
			in, out := sec(f64(c.FadeIn))*rate, sec(f64(c.FadeOut))*rate
			for i := 0; i < n && start+i < len(mix) && from+i < len(x); i++ {
				g := f64(tr.Volume) * f64(c.Gain)
				if float64(i) < in {
					g *= math.Sin(float64(i) / in * math.Pi / 2)
				}
				if rem := float64(n - i); rem < out {
					g *= math.Sin(rem / out * math.Pi / 2)
				}
				mix[start+i] += g * x[from+i]
			}
		}
	}
	if off != 1 {
		t.Errorf("%d clips switched off, want the muted block", off)
	}
	if !strings.Contains(strings.Join(names, ","), "low end") || !strings.Contains(strings.Join(names, ","), "Tune · Drums") {
		t.Error("names", names)
	}
	bar := int(rate * 240 / bpm)
	for b := 0; b < 8; b++ {
		var a, z, az float64
		for i := b * bar; i < (b+1)*bar && i < len(want); i++ {
			a += want[i] * want[i]
			z += mix[i] * mix[i]
			az += want[i] * mix[i]
		}
		if a == 0 {
			t.Fatal("silent bar in the print", b)
		}
		level, corr := 10*math.Log10(z/a), az/math.Sqrt(a*z)
		t.Logf("bar %d: level %+.3f dB, correlation %.5f", b+1, level, corr)
		if math.Abs(level) > 0.2 || corr < 0.99 {
			t.Errorf("bar %d: %+.2f dB, correlation %.4f", b+1, level, corr)
		}
	}
}
