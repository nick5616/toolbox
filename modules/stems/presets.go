package stems

import "toolbox/core"

// presetSpec maps a preset to its audio-separator model (SPEC.md §6.1).
type presetSpec struct {
	Label         string
	Model         string
	DownloadBytes int64 // every file of the model, measured (GitHub release / FB CDN Content-Length)
	Stems         []string
	Speed         string // "fast" | "best" for presets that come as a pair, "" otherwise
	Short         string // the step summary's first part
	Group         string // the tool's card group
}

// Card groups.
const (
	groupSplit   = "Split a song"
	groupCleanUp = "Clean up a recording"
)

var presets = map[Preset]presetSpec{
	PresetVocalsFast: {"Vocals + instrumental · fast", "UVR-MDX-NET-Inst_HQ_3.onnx", 67_000_000, []string{"Vocals", "Instrumental"}, "fast", "Vocals + instrumental", groupSplit},
	PresetVocalsBest: {"Vocals + instrumental · best", "vocals_mel_band_roformer.ckpt", 913_000_000, []string{"Vocals", "Instrumental"}, "best", "Vocals + instrumental", groupSplit},
	PresetFourFast:   {"4 stems · fast", "htdemucs.yaml", 84_000_000, []string{"Vocals", "Drums", "Bass", "Other"}, "fast", "4 stems", groupSplit},
	PresetFourBest:   {"4 stems · best", "htdemucs_ft.yaml", 337_000_000, []string{"Vocals", "Drums", "Bass", "Other"}, "best", "4 stems", groupSplit},
	// UVR's catalogue (2026-12-01): Demucs 6-stem, the Mel-Band RoFormer karaoke
	// model (aufr33 & viperx) and FoxJoy's VR-arch clean-up models.
	PresetSix: {"6 stems (+ guitar, piano)", "htdemucs_6s.yaml", 55_000_000, []string{"Vocals", "Drums", "Bass", "Guitar", "Piano", "Other"}, "", "6 stems", groupSplit},
	// Karaoke: "Vocals" is the lead vocal; "Instrumental" keeps the backing vocals.
	// "best" because it is slow on the CPU engine (about 6× the clip's length).
	PresetKaraoke:  {"Lead vocal (karaoke)", "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt", 913_000_000, []string{"Vocals", "Instrumental"}, "best", "Lead vocal (karaoke)", groupSplit},
	PresetDeReverb: {"Remove echo + reverb", "UVR-DeEcho-DeReverb.pth", 224_000_000, []string{"No Reverb", "Reverb"}, "", "Echo + reverb removed", groupCleanUp},
	PresetDenoise:  {"Remove noise", "UVR-DeNoise.pth", 127_000_000, []string{"No Noise", "Noise"}, "", "Noise removed", groupCleanUp},
}

// presetOrder is the UI order.
var presetOrder = []Preset{PresetFourFast, PresetFourBest, PresetVocalsFast, PresetVocalsBest, PresetSix, PresetKaraoke, PresetDeReverb, PresetDenoise}

// PresetInfos lists presets for the UI.
func PresetInfos() []core.PresetInfo {
	out := make([]core.PresetInfo, 0, len(presetOrder))
	for _, id := range presetOrder {
		p := presets[id]
		out = append(out, core.PresetInfo{
			ID: string(id), Label: p.Label, Group: p.Group, Kind: core.KindAudio,
			AcceptsKinds:  []core.OutputKind{core.KindAudio, core.KindVideo},
			DownloadBytes: p.DownloadBytes, Stems: append([]string(nil), p.Stems...), Speed: p.Speed,
		})
	}
	return out
}
