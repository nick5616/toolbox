package export

import (
	"fmt"
	"math"
	"path/filepath"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

// Sheet is the session sheet: what the piece is made of.
type Sheet struct {
	Name     string         `json:"name"`
	Date     string         `json:"date"`
	TempoBPM float64        `json:"tempoBpm"`
	Key      string         `json:"key"`
	Bars     float64        `json:"bars"`
	Seconds  float64        `json:"seconds"`
	Finish   string         `json:"finish"`
	Seed     int64          `json:"seed"`
	Ask      bool           `json:"askUsed"`
	LUFS     float64        `json:"lufs"`
	TruePeak float64        `json:"truePeakDb"`
	TrimDB   float64        `json:"stemTrimDb"`
	Sections []SheetSection `json:"sections"`
	Songs    []SheetSong    `json:"songs,omitempty"`
	Sources  []SheetSource  `json:"sources"`
	Files    []string       `json:"files"`
	Notes    []string       `json:"notes"`
}

// SheetSection has bar numbers as a person counts them: the first bar is 1.
type SheetSection struct {
	Name string  `json:"name"`
	From float64 `json:"fromBar"`
	Bars float64 `json:"bars"`
	// Sec is when it starts, BPM the tempo it starts at, Host the song that leads
	// it ("" = none does).
	Sec  float64 `json:"sec"`
	BPM  float64 `json:"bpm"`
	Host string  `json:"host,omitempty"`
}

// SheetSong is one song of a set and the bar it starts at (from 0).
type SheetSong struct {
	Name string  `json:"name"`
	Bar  float64 `json:"bar"`
	Sec  float64 `json:"sec"`
	With string  `json:"with"` // what is in it
}

// SheetSource is one sound used.
type SheetSource struct {
	Name  string  `json:"name"`
	File  string  `json:"file"`
	Role  string  `json:"role"`
	Key   string  `json:"key"`
	Shift float64 `json:"shift"`
	BPM   float64 `json:"ownBpm"`
}

func sheet(s arrange.Score, o Options, res Result, laid render.Result, files []File) Sheet {
	plan, lanes := laid.Plan, laid.Lanes
	finish := s.Finish
	if finish == "" {
		finish = "clean"
	}
	bars := s.Bars
	for _, b := range s.Blocks {
		bars = math.Max(bars, b.Bar+b.Bars)
	}
	out := Sheet{
		Name: o.Name, Date: o.Now.Format("2006-01-02"), TempoBPM: s.TempoBPM, Key: s.Key, Bars: bars, Seconds: math.Round(res.Seconds*100) / 100,
		Finish: finish, Seed: s.Seed, Ask: o.AskUsed, LUFS: math.Round(res.LUFS*10) / 10, TruePeak: math.Round(res.TruePeakDB*10) / 10, TrimDB: math.Round(res.TrimDB*100) / 100,
		Sections: []SheetSection{}, Sources: []SheetSource{}, Files: []string{}, Notes: append([]string{}, res.Notes...),
	}
	for _, b := range res.Breaks {
		out.Notes = append(out.Notes, b.Message)
	}
	for _, sec := range s.Sections {
		out.Sections = append(out.Sections, SheetSection{Name: sec.Name, From: sec.Bar + 1, Bars: sec.Bars, Sec: plan.SecAt(sec.Bar), BPM: tempoAt(plan, plan.SecAt(sec.Bar)), Host: o.Hosts[sec.ID]})
	}
	for _, x := range o.Songs {
		x.Sec = plan.SecAt(x.Bar)
		out.Songs = append(out.Songs, x)
	}
	used := map[string]bool{}
	for _, l := range lanes {
		used[l.Source] = true
	}
	for _, src := range s.Sources {
		if !used[src.ID] {
			continue
		}
		shift := src.Shift
		out.Sources = append(out.Sources, SheetSource{Name: src.Name, File: filepath.Base(src.Path), Role: string(src.Role), Key: src.Key, Shift: shift, BPM: src.Grid.BPM})
	}
	for _, f := range files {
		out.Files = append(out.Files, filepath.Base(f.Path))
	}
	return out
}

func tempoAt(p arrange.SoundPlan, sec float64) float64 {
	bpm := p.TempoBPM
	for _, t := range p.Tempos {
		if t.Sec <= sec+1e-6 {
			bpm = t.BPM
		}
	}
	return bpm
}

func clock(sec float64) string { return fmt.Sprintf("%d:%02d", int(sec)/60, int(sec)%60) }

func (s Sheet) text() string {
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format+"\n", args...) }
	p("%s", s.Name)
	p("%s", s.Date)
	p("")
	moves := false
	low, high := s.TempoBPM, s.TempoBPM
	for i, x := range s.Sections {
		if i == 0 {
			low, high = x.BPM, x.BPM
		}
		low, high = math.Min(low, x.BPM), math.Max(high, x.BPM)
	}
	if moves = high-low > 0.05; moves {
		p("Tempo     %.4g to %.4g BPM", low, high)
	} else {
		p("Tempo     %g BPM", s.TempoBPM)
	}
	if s.Key != "" {
		p("Key       %s", s.Key)
	}
	p("Length    %g bars, %d:%02d", s.Bars, int(s.Seconds)/60, int(s.Seconds)%60)
	p("Finish    %s, %.1f LUFS, peak %.1f dBTP", s.Finish, s.LUFS, s.TruePeak)
	p("Seed      %d", s.Seed)
	ask := "no"
	if s.Ask {
		ask = "yes"
	}
	p("Ask used  %s", ask)
	if s.TrimDB < 0 {
		p("Stems are turned down %.2f dB together so none of them clips.", -s.TrimDB)
	}
	if len(s.Songs) > 0 {
		p("")
		p("Track list")
		for _, x := range s.Songs {
			line := fmt.Sprintf("  %-6s %s", clock(x.Sec), x.Name)
			if x.With != "" && x.With != x.Name {
				line += " (" + x.With + ")"
			}
			p("%s", line)
		}
	}
	if len(s.Sections) > 0 {
		p("")
		p("Sections")
		for _, x := range s.Sections {
			line := fmt.Sprintf("  %-6s bar %-5g %-4g bars  %s", clock(x.Sec), x.From, x.Bars, x.Name)
			if moves {
				line += fmt.Sprintf(", %.4g BPM", x.BPM)
			}
			if x.Host != "" {
				line += ", " + x.Host + " leads"
			}
			p("%s", line)
		}
	}
	p("")
	p("Sounds")
	for _, x := range s.Sources {
		line := fmt.Sprintf("  %s (%s), %s", x.Name, partName(x.Role), x.File)
		if x.BPM > 0 {
			line += fmt.Sprintf(", %g BPM", math.Round(x.BPM*100)/100)
		}
		if x.Key != "" {
			line += ", " + x.Key
		}
		if x.Shift != 0 {
			line += fmt.Sprintf(", shifted %+g", x.Shift)
		}
		p("%s", line)
	}
	p("")
	if moves {
		p("Every file starts at bar 1. The tempo changes along the way, the same in all of them. In Ableton, turn warping off.")
	} else {
		p("Every file starts at bar 1 and runs at the same tempo. In Ableton, turn warping off.")
	}
	if len(s.Notes) > 0 {
		p("")
		for _, n := range s.Notes {
			p("%s", n)
		}
	}
	return b.String()
}
