package midi

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestFileHasTempoNamesAndNotes(t *testing.T) {
	b := File{BPM: 120, Tracks: []Track{{Name: "Chords", Notes: []Note{{Beat: 0, Beats: 4, Pitch: 62}, {Beat: 4, Beats: 4, Pitch: 62}}}}}.Bytes()
	if string(b[:4]) != "MThd" || binary.BigEndian.Uint16(b[10:]) != 2 || binary.BigEndian.Uint16(b[12:]) != PPQ {
		t.Fatalf("header % x", b[:14])
	}
	if !bytes.Contains(b, []byte{0xff, 0x51, 0x03, 0x07, 0xa1, 0x20}) {
		t.Fatal("tempo")
	}
	// The second note starts where the first ends: off before on.
	off := bytes.Index(b, []byte{0x80, 62, 0})
	on := bytes.LastIndex(b, []byte{0x90, 62, 96})
	if off < 0 || on < off || !bytes.Contains(b, []byte("Chords")) {
		t.Fatalf("events % x", b)
	}
	// Every track chunk's length is right.
	for at := 14; at < len(b); {
		if string(b[at:at+4]) != "MTrk" {
			t.Fatalf("no track at %d", at)
		}
		at += 8 + int(binary.BigEndian.Uint32(b[at+4:]))
		if !bytes.Equal(b[at-3:at], []byte{0xff, 0x2f, 0x00}) {
			t.Fatal("no end of track")
		}
	}
}
