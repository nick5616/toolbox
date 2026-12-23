package stems

import "testing"

func TestFilesAlreadyStems(t *testing.T) {
	for name, want := range map[string]bool{
		"drums.wav": true, "Song (Vocals).flac": true, "my song - bass.wav": true, "a_other.mp3": true,
		"Drum and Bass Anthem.mp3": false, "song.wav": false, "bassline groove.wav": false,
	} {
		if got := isStem("/x/" + name); got != want {
			t.Errorf("isStem(%q) = %v", name, got)
		}
	}
}
