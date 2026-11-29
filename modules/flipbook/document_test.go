package flipbook

import (
	"errors"
	"strings"
	"testing"

	"toolbox/core"
)

func validDoc(t *testing.T) FlipDoc {
	t.Helper()
	d, err := NewDoc("pocket", 8, "")
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestNewDocPresets(t *testing.T) {
	for _, p := range Presets {
		d, err := NewDoc(p.ID, 0, "")
		if err != nil {
			t.Fatalf("%s: %v", p.ID, err)
		}
		if d.Width != p.Width || d.Height != p.Height || d.FPS != 8 || d.Paper != DefaultPaper {
			t.Errorf("%s: %+v", p.ID, d)
		}
		if len(d.Frames) != 1 || d.Frames[0].Hold != 1 || !ValidID(d.Frames[0].ID) {
			t.Errorf("%s frames: %+v", p.ID, d.Frames)
		}
		if d.Inks != PencilBox || d.Shown != 8 || d.Layers[0].Name != "Bottom" || d.Layers[2].ID != "a" {
			t.Errorf("%s defaults: %+v", p.ID, d)
		}
	}
	if d, err := NewDoc("", 12, "#FFFFFF"); err != nil || d.Width != 320 || d.FPS != 12 || d.Paper != "#ffffff" {
		t.Errorf("empty preset: %+v %v", d, err)
	}
	if _, err := NewDoc("nope", 8, ""); err == nil {
		t.Error("unknown preset accepted")
	}
	if _, err := NewDocSized(100, 99, 8, ""); err == nil {
		t.Error("odd size accepted")
	}
}

func TestPencilBoxIsValid(t *testing.T) {
	seen := map[string]bool{}
	for i, c := range PencilBox {
		if !ValidHex(c) {
			t.Errorf("ink %d %q", i, c)
		}
		seen[c] = true
	}
	if len(seen) != 16 {
		t.Errorf("pencil box has %d distinct inks", len(seen))
	}
}

func TestValidate(t *testing.T) {
	two := func(d *FlipDoc) {
		d.Frames = append(d.Frames, FlipFrame{ID: "bbbbbbbb", Hold: 1, Inked: []string{}})
	}
	sound := func(d *FlipDoc) {
		d.Sounds = []FlipSound{{ID: "ssssssss", Name: "pop", Kind: SoundKit, KitID: "pop", DurationMs: 200}}
	}
	cases := []struct {
		name  string
		edit  func(*FlipDoc)
		field string // "" = valid
	}{
		{"valid", func(*FlipDoc) {}, ""},
		{"version", func(d *FlipDoc) { d.Version = 2 }, "version"},
		{"width odd", func(d *FlipDoc) { d.Width = 321 }, "width"},
		{"width small", func(d *FlipDoc) { d.Width = 62 }, "width"},
		{"width big", func(d *FlipDoc) { d.Width = 1922 }, "width"},
		{"too many pixels", func(d *FlipDoc) { d.Width, d.Height = 1920, 1082 }, "width"},
		{"max size ok", func(d *FlipDoc) { d.Width, d.Height = 1920, 1080 }, ""},
		{"fps", func(d *FlipDoc) { d.FPS = 7 }, "fps"},
		{"paper", func(d *FlipDoc) { d.Paper = "cream" }, "paper"},
		{"ink colour", func(d *FlipDoc) { d.Inks[3] = "#12345" }, "inks[3]"},
		{"shown", func(d *FlipDoc) { d.Shown = 10 }, "shown"},
		{"shown 16", func(d *FlipDoc) { d.Shown = 16 }, ""},
		{"layer order", func(d *FlipDoc) { d.Layers[0].ID, d.Layers[2].ID = "a", "c" }, "layers[0].id"},
		{"layer name", func(d *FlipDoc) { d.Layers[1].Name = strings.Repeat("x", 41) }, "layers[1].name"},
		{"no frames", func(d *FlipDoc) { d.Frames = nil }, "frames"},
		{"too many frames", func(d *FlipDoc) {
			d.Frames = make([]FlipFrame, 1000)
			for i := range d.Frames {
				d.Frames[i] = FlipFrame{ID: strings.Repeat("a", 4) + string(rune('a'+i/260)) + string(rune('a'+(i/10)%26)) + string(rune('a'+i%10)) + "0", Hold: 1}
			}
		}, "frames"},
		{"frame id", func(d *FlipDoc) { d.Frames[0].ID = "short" }, "frames[0].id"},
		{"frame id upper", func(d *FlipDoc) { d.Frames[0].ID = "ABCDEFGH" }, "frames[0].id"},
		{"duplicate frame id", func(d *FlipDoc) { two(d); d.Frames[1].ID = d.Frames[0].ID }, "frames[1].id"},
		{"hold 0", func(d *FlipDoc) { d.Frames[0].Hold = 0 }, "frames[0].hold"},
		{"hold 61", func(d *FlipDoc) { d.Frames[0].Hold = 61 }, "frames[0].hold"},
		{"hold 60", func(d *FlipDoc) { d.Frames[0].Hold = 60 }, ""},
		{"frame paper", func(d *FlipDoc) { d.Frames[0].Paper = "red" }, "frames[0].paper"},
		{"photo id", func(d *FlipDoc) { d.Frames[0].Photo = "../x" }, "frames[0].photo"},
		{"guide id", func(d *FlipDoc) { d.Frames[0].Guide = "x" }, "frames[0].guide"},
		{"inked layer", func(d *FlipDoc) { d.Frames[0].Inked = []string{"d"} }, "frames[0].inked[0]"},
		{"inked twice", func(d *FlipDoc) { d.Frames[0].Inked = []string{"a", "a"} }, "frames[0].inked[1]"},
		{"inked ok", func(d *FlipDoc) { d.Frames[0].Inked = []string{"a", "c"} }, ""},
		{"rev", func(d *FlipDoc) { d.Frames[0].Rev = -1 }, "frames[0].rev"},
		{"sound kind", func(d *FlipDoc) { sound(d); d.Sounds[0].Kind = "x" }, "sounds[0].kind"},
		{"sound long", func(d *FlipDoc) { sound(d); d.Sounds[0].DurationMs = 60001 }, "sounds[0].durationMs"},
		{"sound name", func(d *FlipDoc) { sound(d); d.Sounds[0].Name = strings.Repeat("n", 61) }, "sounds[0].name"},
		{"sound dup", func(d *FlipDoc) { sound(d); d.Sounds = append(d.Sounds, d.Sounds[0]) }, "sounds[1].id"},
		{"too many sounds", func(d *FlipDoc) { d.Sounds = make([]FlipSound, 33) }, "sounds"},
		{"cue ok", func(d *FlipDoc) {
			sound(d)
			d.Cues = []FlipCue{{ID: "cccccccc", Lane: 3, Frame: d.Frames[0].ID, Sound: "ssssssss", Gain: 12}}
		}, ""},
		{"cue lane", func(d *FlipDoc) {
			sound(d)
			d.Cues = []FlipCue{{ID: "cccccccc", Lane: 4, Frame: d.Frames[0].ID, Sound: "ssssssss"}}
		}, "cues[0].lane"},
		{"cue frame", func(d *FlipDoc) {
			sound(d)
			d.Cues = []FlipCue{{ID: "cccccccc", Frame: "zzzzzzzz", Sound: "ssssssss"}}
		}, "cues[0].frame"},
		{"cue sound", func(d *FlipDoc) {
			d.Cues = []FlipCue{{ID: "cccccccc", Frame: d.Frames[0].ID, Sound: "ssssssss"}}
		}, "cues[0].sound"},
		{"cue gain", func(d *FlipDoc) {
			sound(d)
			d.Cues = []FlipCue{{ID: "cccccccc", Frame: d.Frames[0].ID, Sound: "ssssssss", Gain: -24.5}}
		}, "cues[0].gain"},
		{"too many cues", func(d *FlipDoc) { d.Cues = make([]FlipCue, 2001) }, "cues"},
		{"music ok", func(d *FlipDoc) {
			d.Music = &FlipMusic{File: "music/song.mp3", Name: "song", OffsetMs: 12000, DurationMs: 180000, Gain: -6}
		}, ""},
		{"music path", func(d *FlipDoc) { d.Music = &FlipMusic{File: "music/../x.mp3", DurationMs: 1} }, "music.file"},
		{"music prefix", func(d *FlipDoc) { d.Music = &FlipMusic{File: "sounds/x.wav", DurationMs: 1} }, "music.file"},
		{"music backslash", func(d *FlipDoc) { d.Music = &FlipMusic{File: `music\x.mp3`, DurationMs: 1} }, "music.file"},
		{"music long", func(d *FlipDoc) { d.Music = &FlipMusic{File: "music/a.mp3", DurationMs: 600001} }, "music.durationMs"},
		{"music offset", func(d *FlipDoc) { d.Music = &FlipMusic{File: "music/a.mp3", DurationMs: 10, OffsetMs: 11} }, "music.offsetMs"},
		{"music gain", func(d *FlipDoc) { d.Music = &FlipMusic{File: "music/a.mp3", DurationMs: 10, Gain: 13} }, "music.gain"},
		{"cover", func(d *FlipDoc) { d.Cover = "zzzzzzzz" }, "cover"},
		{"cover ok", func(d *FlipDoc) { d.Cover = d.Frames[0].ID }, ""},
		{"view too big", func(d *FlipDoc) { d.View = strings.Repeat("x", MaxViewBytes+1) }, "view"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			d := validDoc(t)
			c.edit(&d)
			err := d.Validate()
			if c.field == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var ae *core.AppError
			if !errors.As(err, &ae) || ae.Code != core.CodeValidation {
				t.Fatalf("want a validation error, got %v", err)
			}
			if _, ok := ae.Fields[c.field]; !ok {
				t.Fatalf("error names %v, want field %q (%s)", ae.Fields, c.field, ae.Message)
			}
		})
	}
}

func TestNewIDShape(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		id := NewID()
		if !ValidID(id) || seen[id] {
			t.Fatalf("bad or repeated id %q", id)
		}
		seen[id] = true
	}
}

func TestSizeRuleExhaustiveEdges(t *testing.T) {
	for _, c := range []struct {
		w, h int
		ok   bool
	}{{64, 64, true}, {62, 64, false}, {1920, 1080, true}, {1920, 1081, false}, {1920, 1082, false}, {1078, 1920, true}, {1920, 1920, false}} {
		if got := ValidSize(c.w, c.h); got != c.ok {
			t.Errorf("ValidSize(%d,%d) = %v", c.w, c.h, got)
		}
	}
}
