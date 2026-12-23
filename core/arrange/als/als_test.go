package als

import (
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func packed(t testing.TB, xml string) []byte {
	t.Helper()
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if _, err := z.Write([]byte(xml)); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func clip(kind string, start, end float64, name, file string, live int) string {
	ref := fmt.Sprintf(`<RelativePath Value="Samples/Imported/%s"/><Path Value="/x/Samples/Imported/%s"/>`, file, file)
	if live < 11 {
		ref = fmt.Sprintf(`<Name Value="%s"/>`, file)
	}
	return fmt.Sprintf(`<%s Id="1" Time="%g"><CurrentStart Value="%g"/><CurrentEnd Value="%g"/>
<Loop><LoopStart Value="0"/><LoopEnd Value="8"/><StartRelative Value="0"/><LoopOn Value="true"/></Loop>
<Name Value="%s"/><Color Value="3"/><Disabled Value="false"/><IsWarped Value="true"/>
<SampleRef><FileRef>%s</FileRef></SampleRef>
<WarpMarkers><WarpMarker SecTime="0" BeatTime="0"/><WarpMarker SecTime="3.75" BeatTime="8"/></WarpMarkers></%s>`, kind, start, start, end, name, ref, kind)
}

// set writes a minimal set the way each Live version lays it out.
func set(live int) string {
	color, master := "Color", "MasterTrack"
	if live < 10 {
		color = "ColorIndex"
	}
	if live >= 12 {
		master = "MainTrack"
	}
	track := func(kind, user, eff string, id int, clips, session string) string {
		return fmt.Sprintf(`<%s Id="%d"><LomId Value="0"/><Name><EffectiveName Value="%s"/><UserName Value="%s"/></Name><%s Value="7"/><TrackGroupId Value="-1"/>
<DeviceChain><Mixer><Speaker><Manual Value="true"/></Speaker></Mixer>
<MainSequencer><ClipSlotList><ClipSlot Id="0"><ClipSlot><Value>%s</Value></ClipSlot></ClipSlot></ClipSlotList>
<Sample><ArrangerAutomation><Events>%s</Events></ArrangerAutomation></Sample></MainSequencer>
<FreezeSequencer><Sample><ArrangerAutomation><Events><AudioClip Id="9" Time="0"><CurrentEnd Value="999"/></AudioClip></Events></ArrangerAutomation></Sample></FreezeSequencer>
</DeviceChain></%s>`, kind, id, eff, user, color, session, clips, kind)
	}
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="%d.0_1" Creator="Ableton Live %d.0.2"><LiveSet><Tracks>%s%s%s</Tracks>
<%s><Name><EffectiveName Value="Master"/></Name><DeviceChain><Mixer><Tempo><Manual Value="126.5"/></Tempo><TimeSignature><Manual Value="201"/></TimeSignature></Mixer></DeviceChain></%s>
<Locators><Locators><Locator Id="1"><Time Value="32"/><Name Value="Drop &amp; roll"/></Locator><Locator Id="0"><Time Value="0"/><Name Value="Intro"/></Locator></Locators></Locators>
</LiveSet></Ableton>`, live, live,
		track("AudioTrack", "Drums", "1-Drums", 8, clip("AudioClip", 16, 48, "loop b", "beat.wav", live)+clip("AudioClip", 0, 16, "loop a", "beat.wav", live), clip("AudioClip", 0, 8, "idea", "idea.wav", live)),
		track("MidiTrack", "", "2-Sub Bass", 9, clip("MidiClip", 32, 64, "", "", live), ""),
		track("ReturnTrack", "Verb", "A-Verb", 10, "", ""),
		master, master)
}

func TestRead(t *testing.T) {
	for _, live := range []int{9, 10, 11, 12} {
		t.Run(fmt.Sprint(live), func(t *testing.T) {
			s, err := Read(bytes.NewReader(packed(t, set(live))))
			if err != nil {
				t.Fatal(err)
			}
			if s.Live != live || s.Tempo != 126.5 || s.SigNum != 4 {
				t.Fatalf("live %d tempo %v sig %d", s.Live, s.Tempo, s.SigNum)
			}
			if len(s.Tracks) != 3 {
				t.Fatalf("tracks: %+v", s.Tracks)
			}
			d := s.Tracks[0]
			if d.Name != "Drums" || d.Kind != KindAudio || d.Color != 7 || d.Muted {
				t.Errorf("drums: %+v", d)
			}
			if len(d.Clips) != 2 || d.Clips[0].Name != "loop a" || d.Clips[1].Start != 16 || d.Clips[1].End != 48 {
				t.Fatalf("clips: %+v", d.Clips)
			}
			c := d.Clips[0]
			if c.File != "beat.wav" || !c.LoopOn || c.LoopEnd != 8 || !c.Warped || c.SampleBPM != 128 {
				t.Errorf("clip: %+v", c)
			}
			if len(d.Session) != 1 || d.Session[0].Slot != 0 || d.Session[0].Name != "idea" {
				t.Errorf("session: %+v", d.Session)
			}
			if m := s.Tracks[1]; m.Name != "2-Sub Bass" || m.Kind != KindMIDI || len(m.Clips) != 1 {
				t.Errorf("midi: %+v", m)
			}
			if len(s.Marks) != 2 || s.Marks[1].Name != "Drop & roll" || s.Marks[1].Beat != 32 {
				t.Errorf("locators: %+v", s.Marks)
			}
			if s.End() != 64 {
				t.Errorf("end %v", s.End())
			}
		})
	}
}

func TestRefuses(t *testing.T) {
	deep := `<Ableton>` + strings.Repeat("<a>", 200) + strings.Repeat("</a>", 200) + `</Ableton>`
	cases := map[string]struct {
		data []byte
		want error
	}{
		"not gzip":    {[]byte("<Ableton/>"), ErrNotSet},
		"other xml":   {packed(t, "<Project/>"), ErrNotSet},
		"truncated":   {packed(t, "<Ableton><LiveSet>"), ErrNotSet},
		"doctype":     {packed(t, `<!DOCTYPE x [<!ENTITY a "aaaa">]><Ableton>&a;</Ableton>`), ErrNotSet},
		"deep":        {packed(t, deep), ErrTooBig},
		"mismatched":  {packed(t, "<Ableton></LiveSet></Ableton>"), ErrNotSet},
		"many tracks": {packed(t, "<Ableton><LiveSet><Tracks>"+strings.Repeat(`<AudioTrack Id="1"></AudioTrack>`, MaxTracks+1)+"</Tracks></LiveSet></Ableton>"), ErrTooBig},
	}
	for name, c := range cases {
		if _, err := Read(bytes.NewReader(c.data)); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
}

func TestGuardLimits(t *testing.T) {
	g := &guard{r: strings.NewReader("<a>" + strings.Repeat("x", 100<<10)), total: 1 << 20, maxRun: 4 << 10}
	if _, err := io.ReadAll(g); !errors.Is(err, ErrTooBig) {
		t.Errorf("long run: %v", err)
	}
	g = &guard{r: strings.NewReader(strings.Repeat("<a/>", 1<<15)), total: 8 << 10, maxRun: 4 << 10}
	if _, err := io.ReadAll(g); !errors.Is(err, ErrTooBig) {
		t.Errorf("total: %v", err)
	}
}

func TestMatchAndNearby(t *testing.T) {
	s, err := Read(bytes.NewReader(packed(t, set(12))))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	setPath := filepath.Join(dir, "night bus.als")
	out := filepath.Join(dir, "stems")
	if err := os.MkdirAll(filepath.Join(dir, "Samples"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(out, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"night bus Drums.wav", "night bus 2-Sub Bass.wav", "night bus Master.wav", "notes.txt"} {
		if err := os.WriteFile(filepath.Join(out, n), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	folder, m := Nearby(s, setPath)
	if folder != out || len(m) != 2 || !strings.HasSuffix(m[0], "night bus Drums.wav") || !strings.HasSuffix(m[1], "2-Sub Bass.wav") {
		t.Fatalf("%q %v", folder, m)
	}
	// a shorter name never takes a longer track's file
	two := &Set{Tracks: []Track{{Name: "Bass", Kind: KindAudio, Clips: []Clip{{}}}, {Name: "Sub Bass", Kind: KindAudio, Clips: []Clip{{}}}}}
	got := Match(two, "x.als", []string{"x Sub Bass.wav", "x Bass.wav"})
	if got[0] != "x Bass.wav" || got[1] != "x Sub Bass.wav" {
		t.Errorf("%v", got)
	}
}
