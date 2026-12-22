// Package midi writes Standard MIDI Files for exports: the chord track and the
// drum patterns.
package midi

import (
	"bytes"
	"encoding/binary"
	"math"
	"sort"
)

// PPQ is the ticks per quarter note.
const PPQ = 480

// DrumChannel is General MIDI's percussion channel (10, counted from 0).
const DrumChannel = 9

// General MIDI drum notes.
const (
	Kick  = 36
	Snare = 38
	Clap  = 39
	Hat   = 42
	Perc  = 37
)

// Note is one note, in beats from the start.
type Note struct {
	Beat, Beats float64
	Pitch       int
	Velocity    int // 1..127, 0 = 96
}

// Track is one named track.
type Track struct {
	Name    string
	Channel int
	Notes   []Note
}

// Marker names a place.
type Marker struct {
	Beat float64
	Text string
}

// File is a format 1 file at one tempo, in 4/4.
type File struct {
	BPM     float64
	Markers []Marker
	Tracks  []Track
}

type event struct {
	tick  int
	order int // note-offs before note-ons at one tick
	data  []byte
}

func varLen(b *bytes.Buffer, v int) {
	var s [5]byte
	i := len(s) - 1
	s[i] = byte(v & 0x7f)
	for v >>= 7; v > 0; v >>= 7 {
		i--
		s[i] = byte(v&0x7f) | 0x80
	}
	b.Write(s[i:])
}

func meta(kind byte, data []byte) []byte {
	var b bytes.Buffer
	b.Write([]byte{0xff, kind})
	varLen(&b, len(data))
	b.Write(data)
	return b.Bytes()
}

func chunk(out *bytes.Buffer, events []event) {
	sort.SliceStable(events, func(i, j int) bool {
		if events[i].tick != events[j].tick {
			return events[i].tick < events[j].tick
		}
		return events[i].order < events[j].order
	})
	var t bytes.Buffer
	last := 0
	for _, e := range events {
		varLen(&t, e.tick-last)
		t.Write(e.data)
		last = e.tick
	}
	varLen(&t, 0)
	t.Write(meta(0x2f, nil))
	out.WriteString("MTrk")
	_ = binary.Write(out, binary.BigEndian, uint32(t.Len()))
	out.Write(t.Bytes())
}

func tick(beat float64) int { return int(math.Round(math.Max(0, beat) * PPQ)) }

// Bytes encodes the file.
func (f File) Bytes() []byte {
	var out bytes.Buffer
	out.WriteString("MThd")
	for _, v := range []any{uint32(6), uint16(1), uint16(len(f.Tracks) + 1), uint16(PPQ)} {
		_ = binary.Write(&out, binary.BigEndian, v)
	}
	bpm := f.BPM
	if bpm <= 0 {
		bpm = 120
	}
	us := uint32(math.Round(60e6 / bpm))
	first := []event{
		{data: meta(0x51, []byte{byte(us >> 16), byte(us >> 8), byte(us)})},
		{data: meta(0x58, []byte{4, 2, 24, 8})},
	}
	for _, m := range f.Markers {
		first = append(first, event{tick: tick(m.Beat), order: 1, data: meta(0x06, []byte(m.Text))})
	}
	chunk(&out, first)
	for _, tr := range f.Tracks {
		ev := []event{{data: meta(0x03, []byte(tr.Name))}}
		ch := byte(tr.Channel & 0x0f)
		for _, n := range tr.Notes {
			if n.Pitch < 0 || n.Pitch > 127 || n.Beats <= 0 {
				continue
			}
			vel := n.Velocity
			if vel <= 0 {
				vel = 96
			}
			on, off := tick(n.Beat), tick(n.Beat+n.Beats)
			ev = append(ev,
				event{tick: on, order: 2, data: []byte{0x90 | ch, byte(n.Pitch), byte(min(vel, 127))}},
				event{tick: max(off, on+1), order: 0, data: []byte{0x80 | ch, byte(n.Pitch), 0}})
		}
		chunk(&out, ev)
	}
	return out.Bytes()
}
