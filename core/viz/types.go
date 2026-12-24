// Package viz is the Go side of the Visualizer (SPEC.md §4.3): song analysis
// (engine features, words, mood), the render broker that streams video from
// the webview renderer over raw messages, and the FFmpeg mux/composite steps.
// Lyric Video and Subtitles use it for their visual backgrounds (§9).
//
// CONTRACT (foundation): the exported types and signatures here are frozen.
// AN2 implements analyze.go/meaning.go/cache.go/visuals.go; RB1 implements
// broker.go/mux.go/plan.go.
package viz

import "toolbox/core/lyrics"

// WordsSource is where the words of an analysis come from.
type WordsSource string

const (
	WordsNone   WordsSource = "none"
	WordsDetect WordsSource = "detect" // transcribe the vocals (or the mix)
	WordsAlign  WordsSource = "align"  // align pasted lyrics to the transcription
	WordsFile   WordsSource = "file"   // .lrc/.srt/.vtt (.txt = align)
	WordsGiven  WordsSource = "given"  // lines handed in by a tool (Lyric Video, Subtitles)
)

// Limits shared by Validate and the analysis.
const (
	MaxLyricsChars = 20_000
	MaxGivenLines  = 20_000
	MaxShowBytes   = 512 << 10
	MaxInputMs     = 60 * 60 * 1000 // inputs longer than 60 minutes are refused
)

// AnalyzeOptions say what an analysis computes (SPEC.md §4.3, §5.1).
type AnalyzeOptions struct {
	Stems      bool          `json:"stems"`      // separate instruments (Demucs 4-stem)
	SaveStems  bool          `json:"saveStems"`  // also write the 4 stems to the Library (§9.7)
	Words      WordsSource   `json:"words"`      // default none
	Language   string        `json:"language"`   // "" auto or a Transcribe code
	LyricsText string        `json:"lyricsText"` // align: ≤ 20,000 chars
	LyricsPath string        `json:"lyricsPath"` // file
	Lines      []lyrics.Line `json:"lines"`      // given: ≤ 20,000 lines
	Mood       bool          `json:"mood"`       // mood reader (default on with words)
	DeepRead   bool          `json:"deepRead"`   // also ask the Local Chat model
}

// AnalysisRef points at a finished analysis in the cache.
type AnalysisRef struct {
	Key          string          `json:"key"`          // "<file key>-s<0|1>-<text key>-m<0|1|2>"
	AudioJSON    string          `json:"audioJson"`    // absolute paths
	FeaturesPath string          `json:"featuresPath"` //
	TextJSON     string          `json:"textJson"`     // "" when Words = none
	Instrumental string          `json:"instrumental"` // "" without stems
	Summary      AnalysisSummary `json:"summary"`
}

// AnalysisSummary is what the UI shows about an analysis.
type AnalysisSummary struct {
	DurationMs int64    `json:"durationMs"`
	Tempo      float64  `json:"tempo"`
	Key        string   `json:"key"`      // "A minor"
	Sections   []string `json:"sections"` // labels in order
	HasStems   bool     `json:"hasStems"`
	HasWords   bool     `json:"hasWords"`
	HasMeaning bool     `json:"hasMeaning"`
	MoodSource string   `json:"moodSource"` // "music" | "reader" | "reader+chat" | "chat"
	Language   string   `json:"language"`
	Lines      int      `json:"lines"`
	Warnings   []string `json:"warnings"`
}

// RenderMode is how the renderer outputs frames.
type RenderMode string

const (
	ModeOpaque  RenderMode = "opaque"  // full frames
	ModeOverlay RenderMode = "overlay" // double-height colour-over-alpha frames
)

// RenderPlan is everything the webview renderer needs (paths become /media
// URLs when the plan is written for the worker).
type RenderPlan struct {
	Analysis  AnalysisRef `json:"analysis"`
	ShowJSON  string      `json:"showJson"` // ≤ 512 KiB; validated by the renderer
	Width     int         `json:"width"`    // even, 320..3840
	Height    int         `json:"height"`   // even, 320..3840 (opaque) / ≤ 1440 (overlay)
	FPS       int         `json:"fps"`      // 24 | 25 | 30 | 50 | 60
	StartMs   int64       `json:"startMs"`
	EndMs     int64       `json:"endMs"`
	Mode      RenderMode  `json:"mode"`
	CoverPath string      `json:"coverPath"` // optional texture
	ImagePath string      `json:"imagePath"` // optional still background texture
	Seed      int64       `json:"seed"`
	Edit      *EditPlan   `json:"edit"` // non-nil: an Edit Studio render (ShowJSON is "") (Phase 9 §12.2)

	// Headless requests for pipeline steps (Phase 14 A2). At most one of Edit,
	// Composition and Recipe is set. The main window's RenderHost answers
	// Composition and Recipe itself with a single file, not a video stream.
	Composition *CompositionPlan `json:"composition"` // render a Photo Composer document to a still
	Recipe      *RecipePlan      `json:"recipe"`      // build an edit from an auto-fill recipe (JSON result)

	// Phase 21 (SPEC §E3.5). Still, with Edit, renders one frame of the edit
	// to a single file (up to 8192 px on the long side) instead of a stream.
	// Grade, with Edit, asks the host to compile a Color Grader recipe into the
	// first clip's effects (frontend/src/grade compileRecipe: one compiler).
	Still *StillPlan `json:"still"`
	Grade *GradePlan `json:"grade"`

	// Phase 25 (Glam, SPEC §8.4). Glam, with Edit (and Still for a picture),
	// asks the host to compile a Glam look onto the first picture clip
	// (frontend/src/glam/plan.ts applyGlamPlan: the preview's compiler).
	// GlamFaces and GlamMix are headless requests answered with one JSON file.
	Glam      *GlamPlan      `json:"glam"`
	GlamFaces *GlamFacesPlan `json:"glamFaces"`
	GlamMix   *GlamMixPlan   `json:"glamMix"`

	// Clip is a video stream painted by Overprint's clip worker
	// (frontend/src/blocks/press-clip) rather than the visualizer.
	Clip *ClipPlan `json:"clip"`
}

// ClipPlan points at what the clip worker draws from.
type ClipPlan struct {
	SpecPath string `json:"specPath"` // JSON (frontend/src/blocks/press-clip ClipSpec)
	SpecURL  string `json:"specUrl"`  // filled in when the plan is written
}

// GlamPlan is a Glam look to compile onto the edit's first picture clip.
// FaceData and Parts are paths (URLs once the plan is written); "" = no face
// found / no parts map.
type GlamPlan struct {
	LookJSON string  `json:"lookJson"` // frontend/src/glam/types.ts GlamLook (stack merged)
	Amount   float64 `json:"amount"`   // 0..1.5
	Seed     uint32  `json:"seed"`
	Faces    string  `json:"faces"`    // "all" | "largest" | "picked:0,2"
	FaceData string  `json:"faceData"` // faces.json
	Parts    string  `json:"parts"`    // parts.png
	Date     string  `json:"date"`     // the photo's date for a frame's {date} ("2026-12-07")
}

// GlamFacesPlan asks the host to find the faces in a staged photo. The reply
// is {"faces": <faces.json object>, "partsPng": "<base64>"}.
type GlamFacesPlan struct {
	Image    string `json:"image"`    // path (URL once written)
	MaxFaces int    `json:"maxFaces"` // 1..6
}

// GlamMixPlan asks the host for a mixed look; the reply is the look's JSON.
type GlamMixPlan struct {
	Seed        uint32   `json:"seed"`
	Collections []string `json:"collections"`
	Wildness    float64  `json:"wildness"` // 0..1
}

// StillPlan renders one frame of the plan's Edit.
type StillPlan struct {
	AtMs    int64  `json:"atMs"`    // timeline ms
	Format  string `json:"format"`  // "png" | "jpg" | "webp"
	Quality int    `json:"quality"` // jpg/webp 1..100; 0 = 92
}

// GradePlan is a Color Grader look to compile into the edit's first clip.
type GradePlan struct {
	RecipeJSON string  `json:"recipeJson"` // frontend/src/grade/types.ts GradeRecipe
	Wild       float64 `json:"wild"`       // 0..1
	// SpotsJSON is Selective Color's selections (frontend/src/grade/spots.ts
	// SpotSet; "" = none). Their map is the plan's image "s:<clip id>".
	SpotsJSON string `json:"spotsJson,omitempty"`
}

// CompositionPlan asks the host to render a Photo Composer document
// (frontend/src/composer/render.ts on an OffscreenCanvas). The RenderPlan's
// Width and Height are the output size in pixels.
type CompositionPlan struct {
	DocumentJSON string  `json:"documentJson"` // composer.Composition
	Format       string  `json:"format"`       // "png" | "jpg"
	Scale        float64 `json:"scale"`        // output pixels per document pixel
}

// RecipePlan asks the host to run an auto-fill recipe on an edit and return
// the filled project as JSON. The plan's Analysis points at the song's
// analysis.
type RecipePlan struct {
	ProjectJSON string         `json:"projectJson"` // editstudio.EditProject with the song, analysis key and an empty video track
	RecipeID    string         `json:"recipeId"`
	Seed        int64          `json:"seed"`
	Order       string         `json:"order"` // "recipe" | "sequential" | "shuffleNoRepeat" | "byTag"
	Sources     []RecipeSource `json:"sources"`
}

// RecipeSource is one clip or photo the recipe may use.
type RecipeSource struct {
	Path       string   `json:"path"`
	Kind       string   `json:"kind"` // "video" | "image"
	DurationMs int64    `json:"durationMs"`
	Tags       []string `json:"tags"`
	Shots      []int64  `json:"shots"` // null = not made
}

// EditPlan is everything an Edit Studio render needs besides the analysis
// (Phase 9 SPEC §12.2). core/viz treats the project as opaque JSON; the keys
// of Streams and Images are the frontend's EditFiles keys ("v:<path>",
// "m:<matteId>", "i:<path>|<from>-<to>", "p:<path>").
type EditPlan struct {
	ProjectJSON string                    `json:"projectJson"`
	Streams     map[string]EditPlanStream `json:"streams"`
	Images      map[string]string         `json:"images"`
}

// EditPlanStream is an edit stream and its frame index.
type EditPlanStream struct {
	Stream string `json:"stream"`
	Index  string `json:"index"`
}

// RenderOutput is the elementary stream the renderer produced in TempDir.
type RenderOutput struct {
	Path    string `json:"path"`
	Codec   string `json:"codec"` // "h264" | "mjpeg"; single files: "png" | "jpeg" | "json"
	Frames  int    `json:"frames"`
	Encoder string `json:"encoder"` // "h264-hw" | "h264-sw" | "jpeg"
}

// VisualsSpec is a design chosen for another tool's background (§9).
type VisualsSpec struct {
	ShowJSON string `json:"showJson"` // a preset or saved design (≤ 512 KiB)
	Stems    bool   `json:"stems"`    // separate instruments for the analysis
	UseWords bool   `json:"useWords"` // feed the tool's own timed text into the analysis
}

// RenderStart is the payload of the viz:render event.
type RenderStart struct {
	Token   string `json:"token"`
	PlanURL string `json:"planUrl"`
	JobID   string `json:"jobId"`
	Kind    string `json:"kind"` // "" (a video stream), "composition", "recipe" or "still": the host answers those itself
}

// RenderAck is the payload of the viz:render-ack event.
type RenderAck struct {
	Token string `json:"token"`
	Bytes int64  `json:"bytes"`
}

// RenderCancel is the payload of the viz:render-cancel event.
type RenderCancel struct {
	Token string `json:"token"`
}

// Event names (registered in api/events.go).
const (
	EventRender       = "viz:render"
	EventRenderAck    = "viz:render-ack"
	EventRenderCancel = "viz:render-cancel"
)

// RawPrefix starts every render message from the webview; LabPrefix starts
// VizLab messages (accepted only with TOOLBOX_VIZLAB=1).
const (
	RawPrefix = "vz1|"
	LabPrefix = "vzlab|"
)
