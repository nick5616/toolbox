package overprint

// Twists are things done to a print as it stands: they stack, each has an
// amount, and any can be taken off again because no block is changed.

// TwistKind is one twist on offer.
type TwistKind struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Line says what you will hear, in plain words.
	Line string `json:"line"`
	// Low and High name the two ends of its amount ("" = it is on or off).
	Low  string `json:"low"`
	High string `json:"high"`
}

// Mark is a stretch of a lane where something laid over the blocks is heard.
type Mark struct {
	Source string  `json:"source"`
	Bar    float64 `json:"bar"`
	Bars   float64 `json:"bars"`
	Twist  string  `json:"twist"` // a TwistKind's ID, or "swing"
}

// TwistKinds are the twists on offer.
var TwistKinds = []TwistKind{}

// twist lays a print's twists over its built score and says where.
func twist(doc Document, p Print, b *Built) []Mark {
	marks := []Mark{}
	for _, s := range b.Score.Sources {
		if late, _ := swingOn(p, s.ID, s.Role); late > 0 {
			for _, x := range b.Score.Blocks {
				if x.Source == s.ID && !x.Muted {
					marks = append(marks, Mark{Source: s.ID, Bar: x.Bar, Bars: x.Bars, Twist: "swing"})
				}
			}
		}
	}
	return marks
}
