package horizon

import (
	"context"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/ask"
)

// Ask (SPEC "AI chat (optional)"): off until enabled; suggests edits that
// arrive as one more path beside yours. Nothing changes until it's walked into.

// AskState is whether Ask is on and has a model. It never starts one.
func (s *Service) AskState() ask.State { return ask.Read(s.m.cfg.StateDir, s.m.cfg.Text) }

// AskEnable switches Ask on or off (for every music tool).
func (s *Service) AskEnable(on bool) (ask.State, error) {
	if err := ask.SetEnabled(s.m.cfg.StateDir, on); err != nil {
		return s.AskState(), err
	}
	return s.AskState(), nil
}

// AskOffer is a suggested version of the piece, not yet part of it.
type AskOffer struct {
	Path  Path          `json:"path"`
	Edits []ask.Edit    `json:"edits"`
	Not   []ask.Skipped `json:"skipped"`
	From  float64       `json:"from"` // where to start listening
}

// askPiece is the active path as Ask reads and writes it: blocks without the
// parts' own levels.
func (s *Service) askPiece(d *Document) ask.Piece {
	score := ScoreOf(d)
	score.Blocks = pathBlocks(d)
	with := s.planning(d)
	p := ask.Piece{Score: score, Tracks: with.Tracks}
	if path := PathByID(d, d.ActiveID); path != nil {
		p.Locked = slices.Clone(path.Locked)
	}
	return p
}

// AskIdeas asks the local model for edits to the active path. Cancelling the
// call stops the model.
func (s *Service) AskIdeas(ctx context.Context, d Document, wish string) (AskOffer, error) {
	if err := needSounds(d); err != nil {
		return AskOffer{}, err
	}
	got, err := ask.Suggest(ctx, s.m.cfg.StateDir, s.m.cfg.Text, s.askPiece(&d), wish)
	if err != nil {
		return AskOffer{}, err
	}
	return askOffer(&d, got), nil
}

func askOffer(d *Document, got ask.Suggestion) AskOffer {
	p := Path{
		ID: "path-" + core.NewID(), ParentID: d.ActiveID, AtBar: 0, Kind: "ask", Seed: d.Seed,
		Bars: got.Bars, Blocks: got.Blocks, Sections: got.Sections, Locked: []string{}, Reason: "",
	}
	if parent := PathByID(d, d.ActiveID); parent != nil {
		p.Locked = append(p.Locked, parent.Locked...)
		if len(parent.Sections) == 0 { // the plain stretches Ask counted in aren't yours
			p.Sections = []arrange.Section{}
		}
	}
	if len(got.Edits) > 0 {
		p.Reason = got.Edits[0].Reason
	}
	return AskOffer{Path: p, Edits: got.Edits, Not: got.Skipped, From: max(0, got.From-4)}
}

// AskStroke turns a sentence ("starts lonely, gets angry, ends calm") into a
// first horizon. It works without any model.
func (s *Service) AskStroke(ctx context.Context, sentence string, bars float64) (ask.Drawn, error) {
	return ask.Stroke(ctx, s.m.cfg.StateDir, s.m.cfg.Text, sentence, bars)
}
