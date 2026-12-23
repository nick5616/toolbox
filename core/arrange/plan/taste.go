package plan

// Taste learns what gets chosen. Wave D implements it; here it only needs to
// say how much it likes a version.
type Taste interface {
	// Weight is above 1 for versions to show more of, below 1 for fewer. It
	// gets the vector described by FeatureNames and must not change it.
	Weight(features []float64) float64
}

// Neutral likes everything the same.
type Neutral struct{}

// Weight implements Taste.
func (Neutral) Weight([]float64) float64 { return 1 }

// FeatureNames documents Candidate.Features, in order. Every value is 0..1.
// New features are only ever added at the end, so a stored model stays good.
var FeatureNames = []string{
	"parts",        // mean share of the sounds playing
	"parts-range",  // most minus fewest playing, as a share
	"changes",      // entries and exits per 8 bars, over 4
	"bloom",        // mean dial, over 4
	"bloom-range",  // highest minus lowest dial, over 4
	"energy-trend", // 0.5 level, above it ends bigger than it began
	"moves",        // moves in blocks per 8 bars, over 4
	"off-dial",     // share of playing time pressed, rooted or gone to seed
	"silence",      // share of bars with a deliberate gap
	"speed",        // share of playing time at half or double speed
	"voice",        // share of bars with a voice
	"length",       // bars over 64
	"pin",          // share of bars that sound like the pinned moment
	"kinds",        // different move names used, over 6
}

// NumFeatures is len(FeatureNames).
var NumFeatures = len(FeatureNames)
