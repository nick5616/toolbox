package overprint

import (
	"context"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/ask"
)

// Ask for Overprint (SPEC "AI chat (optional)"): a suggestion arrives as one
// more print beside yours, marked as from Ask. Nothing hangs until it's taken.

// AskState is whether Ask is on and has a model. It never starts one.
func (s *Service) AskState() ask.State { return ask.Read(s.m.cfg.StateDir, s.m.cfg.Text) }

// AskEnable switches Ask on or off (for every music tool).
func (s *Service) AskEnable(on bool) (ask.State, error) {
	if err := ask.SetEnabled(s.m.cfg.StateDir, on); err != nil {
		return s.AskState(), err
	}
	return s.AskState(), nil
}

// AskOffer is a suggested print, not yet on the wall.
type AskOffer struct {
	Print Print         `json:"print"`
	Edits []ask.Edit    `json:"edits"`
	Not   []ask.Skipped `json:"skipped"`
}

// askPiece is a print as Ask reads and writes it: its blocks without the
// tracks' own levels.
func askPiece(doc Document, p Print, look Lookup) ask.Piece {
	built := BuildScore(doc, p, look)
	have := map[string]bool{}
	for _, src := range built.Score.Sources {
		have[src.ID] = true
	}
	score := built.Score
	score.Blocks = slices.DeleteFunc(slices.Clone(p.Blocks), func(b arrange.Block) bool { return !have[b.Source] })
	piece := ask.Piece{Score: score, Tracks: built.Tracks, Locked: slices.Clone(p.Locked)}
	for _, h := range doc.Handshakes {
		piece.Threads = append(piece.Threads, h.Why)
	}
	for _, k := range TwistKinds {
		if !slices.ContainsFunc(p.Twists, func(t Twist) bool { return t.ID == k.ID && !t.Off }) {
			piece.Angles = append(piece.Angles, ask.Angle{ID: k.ID, Name: k.Name, Line: k.Line})
		}
	}
	return piece
}

// AskIdeas asks the local model for edits to a print. Cancelling the call stops
// the model.
func (s *Service) AskIdeas(ctx context.Context, doc Document, printID, wish string) (AskOffer, error) {
	i, err := printIndex(doc, printID)
	if err != nil {
		return AskOffer{}, err
	}
	p := doc.Prints[i]
	got, err := ask.Suggest(ctx, s.m.cfg.StateDir, s.m.cfg.Text, askPiece(doc, p, s.m.look), wish)
	if err != nil {
		return AskOffer{}, err
	}
	out := p
	out.ID, out.Parents, out.State, out.Outside = newID("p"), []string{p.ID}, "hung", false
	out.Blocks, out.Sections, out.Bars = got.Blocks, got.Sections, got.Bars
	out.Shifts, out.Locked = slices.Clone(p.Shifts), slices.Clone(p.Locked)
	out.Twists = slices.Clone(p.Twists)
	if got.Angle != "" {
		out.Twists = slices.DeleteFunc(out.Twists, func(t Twist) bool { return t.ID == got.Angle })
		out.Twists = append(out.Twists, twistsFor(got.Angle, p.Seed+1)...)
	}
	if err := ctx.Err(); err != nil {
		return AskOffer{}, err
	}
	out.FromAsk = true
	out.Name = askName(doc, p, got.AngleName)
	if len(got.Edits) > 0 {
		out.Reason = "Ask: " + got.Edits[0].Reason
	}
	if out.BPM <= 0 {
		return AskOffer{}, core.ValidationError("That suggestion can't be printed", nil)
	}
	out.BestBar = bestBar(doc, out)
	return AskOffer{Print: out, Edits: got.Edits, Not: got.Skipped}, nil
}

func askName(doc Document, p Print, angle string) string {
	switch {
	case angle != "":
		return angle + ", asked"
	case p.Name != "":
		return p.Name + ", asked"
	}
	return "Asked"
}
