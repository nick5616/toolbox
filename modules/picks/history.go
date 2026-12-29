package picks

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

// Thresholds of "this save loses work" (docs/specs/project-history.md §5).
const (
	lossFunnelEvents = 10
	lossElimEntries  = 3
	lossRankChars    = 20
	lossPictures     = 20
	maxVersionsShown = 200
)

// loses reports whether next drops work old had: the funnel, the elimination,
// the ranking or the picked/rejected pictures. It never errors: a document it
// can't decode isn't judged.
func loses(oldData, nextData string) bool {
	var o, n Doc
	if json.Unmarshal([]byte(oldData), &o) != nil || json.Unmarshal([]byte(nextData), &n) != nil {
		return false
	}
	return docLoses(o, n)
}

func docLoses(o, n Doc) bool {
	if of := o.Funnel; of != nil && len(of.Events) > 0 {
		nf := n.Funnel
		if nf == nil || len(of.Events)-len(nf.Events) >= lossFunnelEvents || nf.Started != of.Started {
			return true
		}
	}
	if oe := o.Elim; oe != nil && len(oe.Entries) > 0 {
		ne := n.Elim
		if ne == nil || ne.Started != oe.Started || len(oe.Entries)-len(ne.Entries) >= lossElimEntries {
			return true
		}
	}
	if or := o.Rank; or != nil && len(or.Answers) > 0 {
		if n.Rank == nil || len(or.Answers)-len(n.Rank.Answers) >= lossRankChars {
			return true
		}
	}
	gone := 0
	for i, it := range o.Items {
		if it.State != StatePicked && it.State != StateRejected && it.State != StateNotThis {
			continue
		}
		if i >= len(n.Items) || n.Items[i].State == StateNone || n.Items[i].State == "" {
			gone++
		}
	}
	return gone >= lossPictures
}

// VersionSummary is what a kept version held, in numbers.
type VersionSummary struct {
	Liked1       int  `json:"liked1"`     // Rounds: liked in round 1
	GoodEnough   int  `json:"goodEnough"` // Rounds: good enough
	Survive      int  `json:"survive"`    // Rounds: left after flaws
	Picked       int  `json:"picked"`     // Rounds: picked in the final
	Round        int  `json:"round"`      // the funnel's round on screen (0 = no funnel)
	Votes        int  `json:"votes"`      // funnel events
	ElimHeats    int  `json:"elimHeats"`
	ElimDone     bool `json:"elimDone"`
	Ranked       int  `json:"ranked"` // pictures the ranking has placed
	PickedStates int  `json:"pickedStates"`
	Rejected     int  `json:"rejected"`
}

// VersionInfo is one kept version of a session.
type VersionInfo struct {
	ID      string         `json:"id"`
	Time    int64          `json:"time"`   // Unix ms
	Reason  string         `json:"reason"` // auto, before-loss, before-restore, before-delete, rescue
	Bytes   int64          `json:"bytes"`
	Summary VersionSummary `json:"summary"`
}

func summarizeDoc(d Doc) VersionSummary {
	var s VersionSummary
	if d.Funnel != nil {
		st := ReplayFunnel(&d)
		s.Liked1, s.GoodEnough, s.Survive, s.Picked = st.Count1, st.Count2, st.Count3, st.Count4
		s.Round, s.Votes = d.Funnel.Round, len(d.Funnel.Events)
	}
	if d.Elim != nil {
		for _, e := range d.Elim.Entries {
			if e.Kind == ElimHeatKind {
				s.ElimHeats++
			}
		}
		s.ElimDone = d.Elim.Done > 0
	}
	if d.Rank != nil {
		s.Ranked = len(d.Rank.Ranked)
	}
	for _, it := range d.Items {
		switch it.State {
		case StatePicked:
			s.PickedStates++
		case StateRejected:
			s.Rejected++
		}
	}
	return s
}

// Versions lists a session's kept versions, newest first (at most 200), each
// with what it held. Works for deleted sessions too.
func (s *Service) Versions(id string) ([]VersionInfo, error) {
	vs, err := s.m.docs.Versions(id)
	if err != nil {
		return nil, err
	}
	if len(vs) > maxVersionsShown {
		vs = vs[:maxVersionsShown]
	}
	out := make([]VersionInfo, 0, len(vs))
	for _, v := range vs {
		info := VersionInfo{ID: v.ID, Time: v.Time, Reason: v.Reason, Bytes: v.Bytes}
		if data, err := s.m.docs.ReadVersion(id, v.ID); err == nil {
			var d Doc
			if json.Unmarshal([]byte(data), &d) == nil {
				d.Normalize()
				info.Summary = summarizeDoc(d)
			}
		}
		out = append(out, info)
	}
	return out, nil
}

// RestoreVersion puts a version back as the session's document (the current
// one is kept as a version first) and returns it.
func (s *Service) RestoreVersion(id, versionID string) (Doc, error) {
	s.m.mu.Lock()
	_, err := s.m.docs.Restore(context.Background(), id, versionID)
	s.m.mu.Unlock()
	if err != nil {
		return Doc{}, err
	}
	return s.Load(id)
}

// rescued turns a refused save's error into one that says the work is kept.
func rescued(err error) error {
	out := &core.AppError{Code: core.CodeValidation, Message: err.Error()}
	if ae := core.AsAppError(err); ae != nil {
		cp := *ae
		out = &cp
	}
	out.Hint = "Your work is kept: Versions… in this session's menu has it."
	return out
}
