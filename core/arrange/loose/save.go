package loose

import (
	"fmt"
	"os"
	"path/filepath"
)

// Save writes the chosen cuts as files under root/<song>/<kind>/ and returns
// them. A name that is taken gets the next number.
func Save(root, song string, a Audio, cuts []Cut) ([]Sound, error) {
	out := []Sound{}
	song = Clean(song)
	for _, c := range cuts {
		var folder, word string
		for _, k := range Kinds {
			if k.ID == c.Kind {
				folder, word = k.Folder, k.Name
			}
		}
		dir := filepath.Join(root, song, folder)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return out, err
		}
		stem := song + " " + word
		if c.Note != "" {
			stem += " " + c.Note
		}
		stem = Clean(stem)
		path := ""
		for n := 1; ; n++ {
			path = filepath.Join(dir, fmt.Sprintf("%s %d.wav", stem, n))
			if _, err := os.Stat(path); os.IsNotExist(err) {
				break
			}
		}
		data := Render(a, c)
		if err := Write(path, data, a.Rate, a.Channels); err != nil {
			return out, err
		}
		out = append(out, Sound{Path: path, Kind: c.Kind, Note: c.Note, Sec: c.Sec(a.Rate), Ms: float64(len(data)/a.Channels) * 1000 / float64(a.Rate), Print: c.Print})
	}
	return out, nil
}
