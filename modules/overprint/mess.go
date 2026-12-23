package overprint

import "toolbox/core"

func messWith(doc Document, id string, amount float64, seed int64, look Lookup) (Idea, error) {
	return Idea{Doc: doc, Touched: []string{}}, core.Errorf(core.CodeInternal, "Not built yet")
}
