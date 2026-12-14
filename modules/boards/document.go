// Package boards is Boards (Phase 28 Part B §B2.4): mood and reference boards.
// A board is a projectdocs document (kind "board") of tiles on an infinite
// canvas: pictures and video stills that reference Library paths (never copied),
// colour swatches, text cards, links, audio clips and note embeds, plus titled
// groups and arrows. The canvas lives in the webview; exports are rendered
// there too (frontend/src/tools/boards/render.ts) and saved here. The one job,
// "Add to board", is a pipeline step that appends tiles.
package boards

// Document limits.
const (
	MaxTiles     = 500
	MaxArrows    = 1000
	MaxTextChars = 5000
	MaxTitle     = 200
	MaxURL       = 2000
	MaxColors    = 12
	MinTileSize  = 16
	MaxTileSize  = 8000
	MaxCoord     = 1_000_000
	MinZoom      = 0.02
	MaxZoom      = 8
)

// Tile kinds.
const (
	KindImage  = "image"  // a picture (Path)
	KindVideo  = "video"  // a still from a video (Path, StillMs)
	KindSwatch = "swatch" // colours (Colors)
	KindText   = "text"   // a text card (Text, Fill)
	KindLink   = "link"   // a web address (URL, Title, Preview)
	KindAudio  = "audio"  // an audio clip (Path)
	KindNote   = "note"   // a Notebook note (Path under <library>/Notes)
	KindGroup  = "group"  // a titled frame (Title, Fill)
)

// Tile is one thing on the board. X, Y, W, H are canvas units (pixels at zoom 1);
// the tile order is the stacking order (groups always draw behind the rest).
type Tile struct {
	ID   string  `json:"id"`
	Kind string  `json:"kind"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	W    float64 `json:"w"`
	H    float64 `json:"h"`
	// Path is the Library file of an image, video, audio or note tile.
	Path string `json:"path"`
	// URL is a link tile's address (http or https).
	URL string `json:"url"`
	// Title is a link's or group's heading (a link's page title).
	Title string `json:"title"`
	// Text is a text card's words.
	Text string `json:"text"`
	// Colors is a swatch's palette (#rrggbb), most common first.
	Colors []string `json:"colors"`
	// Fill is a text card's or group's tint: "" (none) or #rrggbb.
	Fill string `json:"fill"`
	// StillMs is the moment of a video tile's still.
	StillMs int64 `json:"stillMs"`
	// Preview is a link's archived copy (a Web Archiver file in the Library); "" = none.
	Preview string `json:"preview"`
	// Source is a swatch's picture (the file its colours came from); "" = none.
	Source string `json:"source"`
}

// Arrow joins two tiles; it follows them when they move.
type Arrow struct {
	ID    string `json:"id"`
	From  string `json:"from"` // tile ID
	To    string `json:"to"`   // tile ID
	Label string `json:"label"`
}

// View is where the canvas was left: the canvas point at the window's top-left
// corner and the zoom.
type View struct {
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Zoom float64 `json:"zoom"`
}

// Board is the stored document.
type Board struct {
	Version int     `json:"version"`
	Tiles   []Tile  `json:"tiles"`
	Arrows  []Arrow `json:"arrows"`
	View    View    `json:"view"`
	// Grid is the backdrop: "dots" (default), "lines" or "none".
	Grid string `json:"grid"`
}

// NewBoard is an empty board.
func NewBoard() Board {
	return Board{Version: 1, Tiles: []Tile{}, Arrows: []Arrow{}, View: View{Zoom: 1}, Grid: "dots"}
}

// normalize makes every slice non-nil (the bindings' T[] | null).
func (b *Board) normalize() {
	if b.Tiles == nil {
		b.Tiles = []Tile{}
	}
	if b.Arrows == nil {
		b.Arrows = []Arrow{}
	}
	for i := range b.Tiles {
		if b.Tiles[i].Colors == nil {
			b.Tiles[i].Colors = []string{}
		}
	}
	if b.View.Zoom == 0 {
		b.View.Zoom = 1
	}
	if b.Grid == "" {
		b.Grid = "dots"
	}
}
