package overprint

import (
	"toolbox/core"
)

// Composing by hand and by luck: the engine answers one lane, one song or one
// roll of the dice at a time, and always on the print that is open.

// LaneAsk is what a lane is asked for.
type LaneAsk struct {
	Source string `json:"source"`
	// From and Bars are the print bars asked about; both 0 = the whole print.
	From float64 `json:"from"`
	Bars float64 `json:"bars"`
	// How: "fill" plays something where the lane is empty, "shuffle" plays
	// something else in the places it already has.
	How  string `json:"how"`
	Seed int64  `json:"seed"`
}

// Idea is a change the engine made, and what it was.
type Idea struct {
	Doc  Document `json:"doc"`
	Said string   `json:"said"`
	// Touched are the lanes that changed; From and Bars where to listen.
	Touched []string `json:"touched"`
	From    float64  `json:"from"`
	Bars    float64  `json:"bars"`
}

var errSoon = core.Errorf(core.CodeInternal, "Not built yet")

// Lane fills or shuffles one lane of a print.
func (s *Service) Lane(doc Document, id string, ask LaneAsk) (Idea, error) {
	return Idea{Doc: doc}, errSoon
}

// BringSong makes a song's parts ("voice", "drums", "band") plainly heard on a print.
func (s *Service) BringSong(doc Document, id, group string, parts []string, seed int64) (Idea, error) {
	return Idea{Doc: doc}, errSoon
}

// MessWith changes a few things about a print at once, keeping its shape and
// everything locked. Amount 0..1 is how much.
func (s *Service) MessWith(doc Document, id string, amount float64, seed int64) (Idea, error) {
	return Idea{Doc: doc}, errSoon
}

// ExportLanes writes some of a print's lanes, as they sound on it, to one file.
func (s *Service) ExportLanes(doc Document, id string, sources []string, name string) ([]core.Job, error) {
	return nil, errSoon
}

// RestOfSong is stems of a song on the sheet that lie beside its others and
// were never added.
type RestOfSong struct {
	Group string   `json:"group"`
	Paths []string `json:"paths"`
}

// Rest looks beside the files on the sheet for the rest of their songs.
func (s *Service) Rest(doc Document) []RestOfSong { return []RestOfSong{} }
