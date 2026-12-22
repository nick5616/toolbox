package cabinet

// What the Cabinet window calls, beyond running jobs.

import (
	"context"

	"toolbox/core"
)

// LoadState is the window's JSON from last time ("" the first time).
func (s *Service) LoadState() (string, error) { return s.m.loadState() }

// SaveState remembers the window's JSON.
func (s *Service) SaveState(state string) error { return s.m.saveState(state) }

// Racks are the saved racks, newest first.
func (s *Service) Racks() ([]Rack, error) { return s.m.listRacks() }

// SaveRack adds or replaces a rack.
func (s *Service) SaveRack(r Rack) (Rack, error) { return s.m.saveRack(r) }

// DeleteRack forgets one.
func (s *Service) DeleteRack(id string) error { return s.m.deleteRack(id) }

// RecordStart opens a take at this sample rate and returns its ID.
func (s *Service) RecordStart(sampleRate int) (string, error) { return s.m.recordStart(sampleRate) }

// RecordChunk appends base64 of interleaved stereo float32 frames.
func (s *Service) RecordChunk(id, frames string) error { return s.m.recordChunk(id, frames) }

// RecordStop files the take in <library>/Cabinet/.
func (s *Service) RecordStop(id, name string) (core.Output, error) {
	return s.m.recordStop(context.Background(), id, name)
}

// RecordCancel throws a take away.
func (s *Service) RecordCancel(id string) { s.m.recordCancel(id) }
