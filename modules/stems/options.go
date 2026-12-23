package stems

// Preset selects a separation model.
type Preset string

const (
	PresetVocalsFast Preset = "vocals-fast"
	PresetVocalsBest Preset = "vocals-best"
	PresetFourFast   Preset = "four-fast"
	PresetFourBest   Preset = "four-best"
	PresetSix        Preset = "six"      // htdemucs_6s: adds guitar and piano
	PresetKaraoke    Preset = "karaoke"  // lead vocals apart from the backing vocals + music
	PresetDeReverb   Preset = "dereverb" // UVR DeEcho-DeReverb: dry vocal + the echo/reverb
	PresetDenoise    Preset = "denoise"  // UVR DeNoise: clean audio + the noise
)

// Format is the output audio format.
type Format string

const (
	FormatWAV  Format = "wav"
	FormatFLAC Format = "flac"
	FormatMP3  Format = "mp3"
)

// Options are the Stem Splitter's per-submission options.
type Options struct {
	Preset Preset `json:"preset"`
	Format Format `json:"format"`
	// SkipReady (pipeline step) passes files that are already stems, by their
	// names ("song (Vocals).wav", "drums.wav"), through unsplit.
	SkipReady bool `json:"skipReady,omitempty"`
}

// DefaultOptions: 4 stems, fast, FLAC (lossless and about half the size of WAV).
func DefaultOptions() Options { return Options{Preset: PresetFourFast, Format: FormatFLAC} }
