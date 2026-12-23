package jam

// Moves as MIDI control changes, one track per control, for Ableton and other
// music programs. Controller numbers count up from 20.

import (
	"bytes"
	"encoding/binary"
	"math"
	"sort"
)

const ppq = 480

type ccPoint struct {
	beat  float64
	value int // 0..127
}

type ccLane struct {
	name   string
	number int
	points []ccPoint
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

func midiFile(bpm float64, lanes []ccLane) []byte {
	if bpm <= 0 {
		bpm = 120
	}
	var out bytes.Buffer
	out.WriteString("MThd")
	for _, v := range []any{uint32(6), uint16(1), uint16(len(lanes) + 1), uint16(ppq)} {
		_ = binary.Write(&out, binary.BigEndian, v)
	}
	chunk := func(body *bytes.Buffer) {
		varLen(body, 0)
		body.Write([]byte{0xff, 0x2f, 0})
		out.WriteString("MTrk")
		_ = binary.Write(&out, binary.BigEndian, uint32(body.Len()))
		out.Write(body.Bytes())
	}
	var head bytes.Buffer
	us := uint32(math.Round(60e6 / bpm))
	head.Write([]byte{0, 0xff, 0x51, 3, byte(us >> 16), byte(us >> 8), byte(us)})
	head.Write([]byte{0, 0xff, 0x58, 4, 4, 2, 24, 8})
	chunk(&head)
	for _, l := range lanes {
		var t bytes.Buffer
		varLen(&t, 0)
		t.Write([]byte{0xff, 0x03})
		varLen(&t, len(l.name))
		t.WriteString(l.name)
		sort.SliceStable(l.points, func(i, j int) bool { return l.points[i].beat < l.points[j].beat })
		last, value := 0, -1
		for _, p := range l.points {
			if p.value == value {
				continue
			}
			tick := max(last, int(math.Round(math.Max(0, p.beat)*ppq)))
			varLen(&t, tick-last)
			t.Write([]byte{0xb0, byte(l.number), byte(p.value)})
			last, value = tick, p.value
		}
		chunk(&t)
	}
	return out.Bytes()
}

// beatAt is the performance's own beat count at a session time.
func beatAt(tempo []TempoPoint, ms float64) float64 {
	p := TempoPoint{BPM: 120}
	for _, q := range tempo {
		if q.Ms > ms {
			break
		}
		p = q
	}
	return p.Beat + (ms-p.Ms)/60000*p.BPM
}

// controlLanes turns a version's playing moves into controller lanes.
func controlLanes(events []timed, controls []Control, tempo []TempoPoint, name func(Control) string) []ccLane {
	byEng := byEngine(controls)
	lanes := map[controlKey]*ccLane{}
	var order []controlKey
	for _, e := range events {
		c, ok := byEng[controlKey{e.target, e.control}]
		if !ok || c.Hidden || c.Kind == KindJump || c.ID == "play" {
			continue
		}
		k := controlKey{c.Target, c.ID}
		l := lanes[k]
		if l == nil {
			if len(order) >= 100 {
				continue
			}
			l = &ccLane{name: name(c), number: 20 + len(order)}
			l.points = append(l.points, ccPoint{value: int(math.Round(c.norm(c.Initial) * 127))})
			lanes[k] = l
			order = append(order, k)
		}
		l.points = append(l.points, ccPoint{beat: beatAt(tempo, e.ms), value: int(math.Round(c.norm(e.value) * 127))})
	}
	out := []ccLane{}
	for _, k := range order {
		out = append(out, *lanes[k])
	}
	return out
}
