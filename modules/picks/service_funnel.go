package picks

import "errors"

// The Rounds service methods (SPEC Phase 27 §5). W1 builds the bodies.

var errFunnelNotBuilt = errors.New("not built yet (Phase 27 W1)")

// FillSizes reads the pixel size of every item whose size is unknown
// (header only, EXIF orientation applied), saves and returns the doc.
func (s *Service) FillSizes(id string) (Doc, error) { return Doc{}, errFunnelNotBuilt }

// WarmThumbs builds the disk-cached thumbnails of the session's pictures at
// maxDim, in the given order (item indexes), in the background. It returns at
// once; a newer call for the same session replaces the older one.
func (s *Service) WarmThumbs(id string, maxDim int, order []int) error { return errFunnelNotBuilt }

// FinishRounds makes the funnel's Round 3 likes the session's picks
// (SPEC §4.5) and returns the doc.
func (s *Service) FinishRounds(id string) (Doc, error) { return Doc{}, errFunnelNotBuilt }

// RoundsReport is the Rounds report of a session.
func (s *Service) RoundsReport(id string) (FunnelReport, error) {
	return FunnelReport{}, errFunnelNotBuilt
}

// ReportMarkdown is the Rounds report as Markdown (Copy).
func (s *Service) ReportMarkdown(id string) (string, error) { return "", errFunnelNotBuilt }
